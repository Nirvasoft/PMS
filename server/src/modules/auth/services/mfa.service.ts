import crypto from 'crypto';
import { authenticator } from 'otplib';
import QRCode from 'qrcode';
import bcrypt from 'bcryptjs';
import { prisma } from '../../../common/database';
import { redis } from '../../../common/redis';
import { config } from '../../../common/config';
import { AppError } from '../../../common/errors';

const BACKUP_CODE_COUNT = 10;
const APP_NAME = 'PMS';
const MFA_SETUP_TTL_SECONDS = 10 * 60; // 10 minutes
const TOTP_REPLAY_TTL_SECONDS = 90;    // Covers ±1 TOTP step (3 × 30s)
const GCM_PREFIX = 'gcm:';
const GCM_IV_LENGTH = 12;

// Allow ±1 TOTP step (±30s) to tolerate minor client/server clock drift (RFC 6238)
authenticator.options = { window: 1 };

export class MfaService {
  private totpReplayKey(userId: string, normalizedCode: string): string {
    const hash = crypto.createHash('sha256').update(normalizedCode).digest('hex');
    return `mfa_used:${userId}:${hash}`;
  }

  private async verifyAndConsumeTotp(userId: string, secret: string, rawCode: string): Promise<boolean> {
    const normalizedCode = rawCode.trim();
    if (!/^\d{6}$/.test(normalizedCode)) return false;

    const replayKey = this.totpReplayKey(userId, normalizedCode);
    const alreadyUsed = await redis.get(replayKey);
    if (alreadyUsed) return false;

    if (!authenticator.verify({ token: normalizedCode, secret })) {
      return false;
    }

    await redis.set(replayKey, '1', 'EX', TOTP_REPLAY_TTL_SECONDS);
    return true;
  }

  async generateMfaSetup(user: { id: string; email: string }) {
    const secret = authenticator.generateSecret();
    const otpauthUrl = authenticator.keyuri(user.email, APP_NAME, secret);
    const qrCodeDataUrl = await QRCode.toDataURL(otpauthUrl);
    const backupCodes = this.generateBackupCodes();

    // Store pending setup server-side so enableMfa never trusts an arbitrary client-supplied secret
    await redis.set(
      `mfa_setup:${user.id}`,
      JSON.stringify({ secret, backupCodes }),
      'EX',
      MFA_SETUP_TTL_SECONDS,
    );

    return { secret, qrCodeUrl: otpauthUrl, qrCodeDataUrl, backupCodes };
  }

  async enableMfa(userId: string, suppliedSecret: string, code: string, _suppliedBackupCodes?: string[]) {
    const pendingRaw = await redis.get(`mfa_setup:${userId}`);
    if (!pendingRaw) {
      throw new AppError(400, 'MFA_SETUP_EXPIRED', 'MFA setup session expired. Please generate a new QR code and try again.');
    }

    let pending: { secret: string; backupCodes: string[] };
    try {
      pending = JSON.parse(pendingRaw);
    } catch {
      await redis.del(`mfa_setup:${userId}`);
      throw new AppError(400, 'MFA_SETUP_EXPIRED', 'Invalid MFA setup session. Please start setup again.');
    }

    if (suppliedSecret && suppliedSecret !== pending.secret) {
      throw new AppError(400, 'INVALID_MFA_SETUP', 'MFA setup secret mismatch. Please restart MFA setup.');
    }

    const ok = await this.verifyAndConsumeTotp(userId, pending.secret, code);
    if (!ok) throw AppError.invalidMfaCode();

    const encryptedSecret = this.encryptSecret(pending.secret);
    const codesToStore =
      Array.isArray(pending.backupCodes) && pending.backupCodes.length > 0
        ? pending.backupCodes
        : this.generateBackupCodes();
    const hashedCodes = await Promise.all(codesToStore.map((c) => bcrypt.hash(c.trim().toUpperCase(), 10)));

    await prisma.user.update({
      where: { id: userId },
      data: { mfaEnabled: true, mfaSecret: encryptedSecret, mfaBackupCodes: hashedCodes },
    });

    await redis.del(`mfa_setup:${userId}`);
  }

  async verifyCode(
    user: { id: string; mfaSecret: string | null; mfaBackupCodes: string[] },
    code: string,
  ): Promise<boolean> {
    if (!user.mfaSecret) return false;
    const secret = this.decryptSecret(user.mfaSecret);
    const normalizedCode = code.trim();
    if (normalizedCode.length === 6 && /^\d+$/.test(normalizedCode)) {
      return this.verifyAndConsumeTotp(user.id, secret, normalizedCode);
    }
    const candidateBackup = normalizedCode.toUpperCase();
    for (let i = 0; i < user.mfaBackupCodes.length; i++) {
      if (await bcrypt.compare(candidateBackup, user.mfaBackupCodes[i])) {
        const updatedCodes = [...user.mfaBackupCodes];
        updatedCodes.splice(i, 1);
        await prisma.user.update({ where: { id: user.id }, data: { mfaBackupCodes: updatedCodes } });
        return true;
      }
    }
    return false;
  }

  async disableMfa(userId: string, mfaSecret: string | null, code: string) {
    if (!mfaSecret) throw new AppError(400, 'MFA_NOT_ENABLED', 'MFA is not enabled');
    const secret = this.decryptSecret(mfaSecret);
    const ok = await this.verifyAndConsumeTotp(userId, secret, code);
    if (!ok) throw AppError.invalidMfaCode();
    await prisma.user.update({
      where: { id: userId },
      data: { mfaEnabled: false, mfaSecret: null, mfaBackupCodes: [] },
    });
  }

  async regenerateBackupCodes(userId: string): Promise<string[]> {
    const codes = this.generateBackupCodes();
    const hashed = await Promise.all(codes.map((c) => bcrypt.hash(c, 10)));
    await prisma.user.update({ where: { id: userId }, data: { mfaBackupCodes: hashed } });
    return codes;
  }

  async regenerateBackupCodesWithVerification(
    userId: string,
    mfaSecret: string | null,
    code: string,
  ): Promise<string[]> {
    if (!mfaSecret) throw new AppError(400, 'MFA_NOT_ENABLED', 'MFA is not enabled');
    const secret = this.decryptSecret(mfaSecret);
    const ok = await this.verifyAndConsumeTotp(userId, secret, code);
    if (!ok) throw AppError.invalidMfaCode();
    return this.regenerateBackupCodes(userId);
  }

  private generateBackupCodes(): string[] {
    return Array.from({ length: BACKUP_CODE_COUNT }, () => {
      const p1 = crypto.randomBytes(2).toString('hex').toUpperCase();
      const p2 = crypto.randomBytes(2).toString('hex').toUpperCase();
      return `${p1}-${p2}`;
    });
  }

  private getEncryptionKey(): Buffer {
    const raw = config.encryption.key;
    // Use 64-hex-char (32-byte) AES-256 keys directly; otherwise derive a 32-byte key via SHA-256
    if (/^[0-9a-fA-F]{64}$/.test(raw)) {
      return Buffer.from(raw, 'hex');
    }
    return crypto.createHash('sha256').update(raw, 'utf8').digest();
  }

  encryptSecret(secret: string): string {
    const iv = crypto.randomBytes(GCM_IV_LENGTH);
    const key = this.getEncryptionKey();
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const encrypted = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
    const authTag = cipher.getAuthTag();
    return `${GCM_PREFIX}${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
  }

  decryptSecret(encrypted: string): string {
    const key = this.getEncryptionKey();
    if (encrypted.startsWith(GCM_PREFIX)) {
      const parts = encrypted.slice(GCM_PREFIX.length).split(':');
      if (parts.length !== 3) {
        throw new AppError(500, 'MFA_DECRYPT_FAILED', 'Corrupted MFA secret');
      }
      const [ivHex, tagHex, dataHex] = parts;
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
      decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
      return Buffer.concat([
        decipher.update(Buffer.from(dataHex, 'hex')),
        decipher.final(),
      ]).toString('utf8');
    }

    // Legacy AES-256-CBC backward compatibility for existing MFA-enrolled users
    const [ivHex, data] = encrypted.split(':');
    const decipher = crypto.createDecipheriv('aes-256-cbc', key, Buffer.from(ivHex, 'hex'));
    return `${decipher.update(data, 'hex', 'utf8')}${decipher.final('utf8')}`;
  }
}

export const mfaService = new MfaService();
