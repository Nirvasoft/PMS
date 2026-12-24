import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import webpush from 'web-push';
import { prisma } from '../../../common/database';
import { logger } from '../../../common/logger';

interface VapidKeys {
  publicKey: string;
  privateKey: string;
  subject: string;
}

export interface PortalPushPayload {
  title: string;
  body: string;
  url?: string;
  tag?: string;
}

const VAPID_FILE = path.resolve(process.cwd(), '.vapid-keys.json');

class WebPushService {
  private vapid: VapidKeys | null = null;
  private initialized = false;
  private tableReadyPromise: Promise<void> | null = null;

  private async ensureTable(): Promise<void> {
    if (!this.tableReadyPromise) {
      this.tableReadyPromise = (async () => {
        await prisma.$executeRawUnsafe(`
          CREATE TABLE IF NOT EXISTS "push_subscriptions" (
            "id" UUID NOT NULL,
            "company_id" UUID NOT NULL,
            "user_id" UUID NOT NULL,
            "endpoint" TEXT NOT NULL,
            "p256dh" TEXT NOT NULL,
            "auth" TEXT NOT NULL,
            "user_agent" VARCHAR(500),
            "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),
            "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),
            CONSTRAINT "push_subscriptions_pkey" PRIMARY KEY ("id"),
            CONSTRAINT "push_subscriptions_endpoint_key" UNIQUE ("endpoint")
          )
        `);
        await prisma.$executeRawUnsafe(`
          CREATE INDEX IF NOT EXISTS "push_subscriptions_user_id_idx"
          ON "push_subscriptions" ("user_id")
        `);
      })().catch((err) => {
        this.tableReadyPromise = null;
        throw err;
      });
    }
    return this.tableReadyPromise;
  }

  private ensureInit(): VapidKeys | null {
    if (this.initialized) return this.vapid;
    this.initialized = true;

    try {
      const envPub = process.env.VAPID_PUBLIC_KEY?.trim();
      const envPriv = process.env.VAPID_PRIVATE_KEY?.trim();
      const subject = process.env.VAPID_SUBJECT?.trim() || 'mailto:notifications@pms-portal.app';

      if (envPub && envPriv) {
        this.vapid = { publicKey: envPub, privateKey: envPriv, subject };
      } else if (fs.existsSync(VAPID_FILE)) {
        const stored = JSON.parse(fs.readFileSync(VAPID_FILE, 'utf8')) as Partial<VapidKeys>;
        if (stored.publicKey && stored.privateKey) {
          this.vapid = {
            publicKey: stored.publicKey,
            privateKey: stored.privateKey,
            subject: stored.subject || subject,
          };
        }
      }

      if (!this.vapid) {
        const generated = webpush.generateVAPIDKeys();
        this.vapid = {
          publicKey: generated.publicKey,
          privateKey: generated.privateKey,
          subject,
        };
        try {
          fs.writeFileSync(VAPID_FILE, JSON.stringify(this.vapid, null, 2), { mode: 0o600 });
          logger.info('Generated and persisted Web Push VAPID keys for Tenant Portal');
        } catch (writeErr) {
          logger.warn('Could not persist .vapid-keys.json — using in-memory VAPID keys', { writeErr });
        }
      }

      webpush.setVapidDetails(this.vapid.subject, this.vapid.publicKey, this.vapid.privateKey);
      return this.vapid;
    } catch (err) {
      logger.error('Failed to initialize WebPushService', { err });
      this.vapid = null;
      return null;
    }
  }

  getPublicKey(): { publicKey: string; enabled: boolean } {
    const keys = this.ensureInit();
    return {
      publicKey: keys?.publicKey || '',
      enabled: Boolean(keys?.publicKey),
    };
  }

  async subscribe(
    companyId: string,
    userId: string,
    sub: { endpoint: string; keys: { p256dh: string; auth: string } },
    userAgent?: string,
  ): Promise<void> {
    this.ensureInit();
    await this.ensureTable();
    const id = crypto.randomUUID();
    const ua = (userAgent || '').slice(0, 500) || null;
    await prisma.$executeRaw`
      INSERT INTO "push_subscriptions" ("id", "company_id", "user_id", "endpoint", "p256dh", "auth", "user_agent", "updated_at")
      VALUES (${id}::uuid, ${companyId}::uuid, ${userId}::uuid, ${sub.endpoint}, ${sub.keys.p256dh}, ${sub.keys.auth}, ${ua}, NOW())
      ON CONFLICT ("endpoint")
      DO UPDATE SET
        "company_id" = EXCLUDED."company_id",
        "user_id" = EXCLUDED."user_id",
        "p256dh" = EXCLUDED."p256dh",
        "auth" = EXCLUDED."auth",
        "user_agent" = EXCLUDED."user_agent",
        "updated_at" = NOW()
    `;
  }

  async unsubscribe(userId: string, endpoint?: string): Promise<void> {
    await this.ensureTable();
    if (endpoint) {
      await prisma.$executeRaw`
        DELETE FROM "push_subscriptions"
        WHERE "user_id" = ${userId}::uuid AND "endpoint" = ${endpoint}
      `;
    } else {
      await prisma.$executeRaw`
        DELETE FROM "push_subscriptions"
        WHERE "user_id" = ${userId}::uuid
      `;
    }
  }

  /**
   * Send Web Push notification to all subscribed Tenant Portal devices of this user.
   */
  async sendToPortalUser(userId: string, payload: PortalPushPayload): Promise<number> {
    const keys = this.ensureInit();
    if (!keys) return 0;

    let subs: Array<{ id: string; endpoint: string; p256dh: string; auth: string }> = [];
    try {
      await this.ensureTable();
      subs = await prisma.$queryRaw`
        SELECT "id", "endpoint", "p256dh", "auth"
        FROM "push_subscriptions"
        WHERE "user_id" = ${userId}::uuid
      `;
    } catch (err) {
      logger.warn('Failed to query push_subscriptions', { userId, err });
      return 0;
    }

    if (subs.length === 0) return 0;

    const jsonPayload = JSON.stringify({
      title: payload.title || 'Tenant Portal',
      body: payload.body || '',
      url: payload.url || '/portal',
      tag: payload.tag || 'pms-portal-noti',
    });

    let sent = 0;
    await Promise.all(
      subs.map(async (s) => {
        try {
          await webpush.sendNotification(
            {
              endpoint: s.endpoint,
              keys: { p256dh: s.p256dh, auth: s.auth },
            },
            jsonPayload,
            { TTL: 86400, urgency: 'high' },
          );
          sent++;
        } catch (err: any) {
          const status = err?.statusCode;
          if (status === 404 || status === 410) {
            // Subscription expired or revoked — remove cleanly
            await prisma.$executeRaw`
              DELETE FROM "push_subscriptions" WHERE "id" = ${s.id}::uuid
            `.catch(() => {});
          } else {
            logger.warn('Web Push send failed', { userId, status, message: err?.message });
          }
        }
      }),
    );

    return sent;
  }
}

export const webPushService = new WebPushService();
