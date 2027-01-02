import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { authenticator } from 'otplib';
import { authService } from '../src/modules/auth/services/auth.service';
import { tokenService } from '../src/modules/auth/services/token.service';
import { mfaService } from '../src/modules/auth/services/mfa.service';
import { propertyAccessGuard } from '../src/middleware/propertyAccessGuard';
import { paymentGatewayService } from '../src/modules/banking/paymentGateway.service';
import { receiptsService } from '../src/modules/ar/receipts.service';
import { prisma } from '../src/common/database';
import { config } from '../src/common/config';

describe('Auth, RBAC, MFA & Payment Safety', () => {
  it('immediately blacklists access token jti and session family on single-device logout', async () => {
    const origAudit = prisma.authAuditLog.create;
    const origRefresh = prisma.refreshToken.updateMany;
    try {
      (prisma.authAuditLog as any).create = async () => ({ id: 'a-1' });
      (prisma.refreshToken as any).updateMany = async () => ({ count: 1 });

      const jti = `ut-jti-${Date.now()}`;
      const sessionId = `ut-sess-${Date.now()}`;
      await authService.logout(
        'ut-user-1',
        undefined,
        false,
        { ipAddress: '127.0.0.1', userAgent: 'node-test' },
        { jti, exp: Math.floor(Date.now() / 1000) + 300, sessionId },
      );

      assert.equal(await tokenService.isAccessTokenBlacklisted(jti), true);
      assert.equal(await tokenService.isSessionRevoked(sessionId), true);
    } finally {
      prisma.authAuditLog.create = origAudit;
      prisma.refreshToken.updateMany = origRefresh;
    }
  });

  it('enforces server-side MFA setup binding, AES-256-GCM encryption, legacy CBC fallback, and TOTP replay defense', async () => {
    const origUpdate = prisma.user.update;
    try {
      let saved: any = null;
      (prisma.user as any).update = async (args: any) => {
        saved = args.data;
        return { id: args.where.id, ...args.data };
      };

      const forged = authenticator.generateSecret();
      await assert.rejects(
        () => mfaService.enableMfa('ut-no-setup', forged, authenticator.generate(forged)),
        { code: 'MFA_SETUP_EXPIRED' },
      );

      const userId = `ut-mfa-${Date.now()}`;
      const setup = await mfaService.generateMfaSetup({ id: userId, email: 'test@example.com' });
      const code = authenticator.generate(setup.secret);
      await mfaService.enableMfa(userId, setup.secret, code);

      assert.ok(saved.mfaSecret.startsWith('gcm:'));
      assert.equal(mfaService.decryptSecret(saved.mfaSecret), setup.secret);

      // Replay must be rejected
      const replay = await mfaService.verifyCode(
        { id: userId, mfaSecret: saved.mfaSecret, mfaBackupCodes: [] },
        code,
      );
      assert.equal(replay, false);

      // Legacy CBC secret still decrypts
      const key = /^[0-9a-fA-F]{64}$/.test(config.encryption.key)
        ? Buffer.from(config.encryption.key, 'hex')
        : crypto.createHash('sha256').update(config.encryption.key, 'utf8').digest();
      const iv = crypto.randomBytes(16);
      const cipher = crypto.createCipheriv('aes-256-cbc', key, iv);
      const legacy = `${iv.toString('hex')}:${cipher.update('JBSWY3DPEHPK3PXP', 'utf8', 'hex')}${cipher.final('hex')}`;
      assert.equal(mfaService.decryptSecret(legacy), 'JBSWY3DPEHPK3PXP');
    } finally {
      prisma.user.update = origUpdate;
    }
  });

  it('fails closed in propertyAccessGuard when user has zero active roles', async () => {
    const origProp = prisma.property.findFirst;
    const origRole = prisma.userRole.findMany;
    try {
      (prisma.property as any).findFirst = async () => ({ id: '11111111-1111-4111-8111-111111111111' });
      (prisma.userRole as any).findMany = async () => [];

      await assert.rejects(
        () =>
          propertyAccessGuard(
            {
              user: { sub: 'u-empty', companyId: 'c-1', roles: [] },
              params: { propertyId: '11111111-1111-4111-8111-111111111111' },
            } as any,
            {} as any,
            () => {},
          ),
        { code: 'PROPERTY_ACCESS_DENIED' },
      );

      (prisma.userRole as any).findMany = async () => [{ propertyId: null, role: { isActive: true, roleProperties: [] } }];
      let allowed = false;
      await propertyAccessGuard(
        {
          user: { sub: 'u-admin', companyId: 'c-1', roles: ['company_admin'] },
          params: { propertyId: '11111111-1111-4111-8111-111111111111' },
        } as any,
        {} as any,
        () => { allowed = true; },
      );
      assert.equal(allowed, true);
    } finally {
      prisma.property.findFirst = origProp;
      prisma.userRole.findMany = origRole;
    }
  });

  it('rejects non-positive payment amounts and untrusted returnUrl origins', async () => {
    await assert.rejects(
      () => paymentGatewayService.initiate('c-1', {
        gateway: 'stripe', invoiceId: 'i-1', tenantId: 't-1', amount: 0, currency: 'USD', returnUrl: `${config.frontendUrl}/pay`,
      }),
      { code: 'VALIDATION_ERROR' },
    );
    assert.throws(() => paymentGatewayService.validateReturnUrl('javascript:alert(1)'));
    assert.throws(() => paymentGatewayService.validateReturnUrl('https://evil.example.com/steal'));
    assert.ok(paymentGatewayService.validateReturnUrl(`${config.frontendUrl}/portal/invoices`));
  });

  it('HTML-escapes tenant names and descriptions in printable AR statement HTML', async () => {
    const origGet = receiptsService.getStatement.bind(receiptsService);
    const origComp = prisma.company.findUnique;
    try {
      (receiptsService as any).getStatement = async () => ({
        tenant: { id: 't-1', displayName: '<script>alert(1)</script>' },
        period: { from: '2026-01-01', to: '2026-01-31' },
        openingBalance: 0,
        closingBalance: 50,
        transactions: [{ date: '2026-01-10', type: 'invoice', reference: 'INV-1', description: '<img src=x onerror=alert(2)>', debit: 50, credit: 0, balance: 50 }],
      });
      (prisma.company as any).findUnique = async () => ({ name: 'Test Co' });

      const html = await receiptsService.generateStatementHtml('c-1', 't-1', '2026-01-01', '2026-01-31');
      assert.equal(html.includes('<script>alert(1)</script>'), false);
      assert.equal(html.includes('<img src=x onerror=alert(2)>'), false);
    } finally {
      (receiptsService as any).getStatement = origGet;
      prisma.company.findUnique = origComp;
    }
  });
});
