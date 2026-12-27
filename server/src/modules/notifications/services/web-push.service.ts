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
  private initPromise: Promise<VapidKeys | null> | null = null;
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
        await prisma.$executeRawUnsafe(`
          CREATE TABLE IF NOT EXISTS "push_vapid_keys" (
            "id" VARCHAR(32) NOT NULL,
            "public_key" TEXT NOT NULL,
            "private_key" TEXT NOT NULL,
            "subject" VARCHAR(255) NOT NULL,
            "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),
            CONSTRAINT "push_vapid_keys_pkey" PRIMARY KEY ("id")
          )
        `);
      })().catch((err) => {
        this.tableReadyPromise = null;
        throw err;
      });
    }
    return this.tableReadyPromise;
  }

  private async ensureInit(): Promise<VapidKeys | null> {
    if (this.vapid) return this.vapid;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      try {
        const envPub = process.env.VAPID_PUBLIC_KEY?.trim();
        const envPriv = process.env.VAPID_PRIVATE_KEY?.trim();
        const subject = process.env.VAPID_SUBJECT?.trim() || 'mailto:notifications@pms-portal.app';

        if (envPub && envPriv) {
          this.vapid = { publicKey: envPub, privateKey: envPriv, subject };
        } else {
          await this.ensureTable();
          // 1. Prefer PostgreSQL persisted VAPID keys (survives ephemeral container redeploys!)
          const rows = await prisma.$queryRaw<Array<{ public_key: string; private_key: string; subject: string }>>`
            SELECT "public_key", "private_key", "subject"
            FROM "push_vapid_keys"
            WHERE "id" = 'default'
            LIMIT 1
          `;
          if (rows[0]?.public_key && rows[0]?.private_key) {
            this.vapid = {
              publicKey: rows[0].public_key,
              privateKey: rows[0].private_key,
              subject: rows[0].subject || subject,
            };
          } else {
            // 2. Migrate existing local .vapid-keys.json if present, otherwise generate once
            let pub = '';
            let priv = '';
            let subj = subject;
            if (fs.existsSync(VAPID_FILE)) {
              try {
                const stored = JSON.parse(fs.readFileSync(VAPID_FILE, 'utf8')) as Partial<VapidKeys>;
                if (stored.publicKey && stored.privateKey) {
                  pub = stored.publicKey;
                  priv = stored.privateKey;
                  subj = stored.subject || subject;
                }
              } catch { /* ignore */ }
            }
            if (!pub || !priv) {
              const generated = webpush.generateVAPIDKeys();
              pub = generated.publicKey;
              priv = generated.privateKey;
            }
            this.vapid = { publicKey: pub, privateKey: priv, subject: subj };
            await prisma.$executeRaw`
              INSERT INTO "push_vapid_keys" ("id", "public_key", "private_key", "subject", "updated_at")
              VALUES ('default', ${pub}, ${priv}, ${subj}, NOW())
              ON CONFLICT ("id") DO NOTHING
            `;
            logger.info('Persisted Web Push VAPID keys in PostgreSQL for Tenant Portal');
          }
        }

        webpush.setVapidDetails(this.vapid.subject, this.vapid.publicKey, this.vapid.privateKey);
        return this.vapid;
      } catch (err) {
        logger.error('Failed to initialize WebPushService', { err });
        this.vapid = null;
        this.initPromise = null;
        return null;
      }
    })();

    return this.initPromise;
  }

  async getPublicKey(): Promise<{ publicKey: string; enabled: boolean }> {
    const keys = await this.ensureInit();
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
    await this.ensureInit();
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
   * Send Web Push notification to all subscribed Tenant Portal devices of this user,
   * returning detailed delivery stats for diagnostics.
   */
  async sendToPortalUserDetailed(
    userId: string,
    payload: PortalPushPayload,
  ): Promise<{ deviceCount: number; sentCount: number; failedCount: number; lastError: string | null }> {
    const keys = await this.ensureInit();
    if (!keys) {
      return { deviceCount: 0, sentCount: 0, failedCount: 0, lastError: 'VAPID keys not initialized' };
    }

    let subs: Array<{ id: string; endpoint: string; p256dh: string; auth: string }> = [];
    try {
      await this.ensureTable();
      subs = await prisma.$queryRaw`
        SELECT "id", "endpoint", "p256dh", "auth"
        FROM "push_subscriptions"
        WHERE "user_id" = ${userId}::uuid
      `;
    } catch (err: any) {
      logger.warn('Failed to query push_subscriptions', { userId, err });
      return { deviceCount: 0, sentCount: 0, failedCount: 0, lastError: err?.message || 'DB query failed' };
    }

    if (subs.length === 0) {
      return { deviceCount: 0, sentCount: 0, failedCount: 0, lastError: null };
    }

    const jsonPayload = JSON.stringify({
      title: payload.title || 'Tenant Portal',
      body: payload.body || '',
      url: payload.url || '/portal',
      tag: payload.tag || 'pms-portal-noti',
    });

    let sentCount = 0;
    let failedCount = 0;
    let lastError: string | null = null;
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
          sentCount++;
        } catch (err: any) {
          failedCount++;
          const status = err?.statusCode;
          lastError = `${status ? `HTTP ${status}: ` : ''}${err?.body || err?.message || 'Push send failed'}`.slice(0, 180);
          if (status === 401 || status === 403 || status === 404 || status === 410) {
            logger.warn('Removing invalid/stale Web Push subscription', { userId, status, message: err?.message });
            await prisma.$executeRaw`
              DELETE FROM "push_subscriptions" WHERE "id" = ${s.id}::uuid
            `.catch(() => {});
          } else {
            logger.warn('Web Push send failed', { userId, status, message: err?.message });
          }
        }
      }),
    );

    return { deviceCount: subs.length, sentCount, failedCount, lastError };
  }

  /**
   * Send Web Push notification to all subscribed Tenant Portal devices of this user.
   */
  async sendToPortalUser(userId: string, payload: PortalPushPayload): Promise<number> {
    const res = await this.sendToPortalUserDetailed(userId, payload);
    return res.sentCount;
  }
}

export const webPushService = new WebPushService();
