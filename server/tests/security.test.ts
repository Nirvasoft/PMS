import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import {
  assertSafeExternalUrl,
  isMetadataIp,
  isPrivateOrReservedIp,
  isLoopbackIp,
} from '../src/common/ssrfGuard';
import {
  encryptSecret,
  decryptSecret,
  maskCredentialsObject,
  isMaskedPlaceholder,
} from '../src/common/secretCrypto';
import { detectSafeImageMagic } from '../src/common/upload';
import { assertSafeSqlDumpFile } from '../src/modules/backup/sqlDumpValidator';
import { requestContextMiddleware } from '../src/middleware/index';
import { validateRequest } from '../src/middleware/validateRequest';
import { parsePagination, isSuperAdminRoles, formatTenantDisplayName } from '../src/common/http/requestHelpers';
import { parseUtcCalendarDate, excelCellToString } from '../src/common/excel/excelHelpers';

describe('Security Controls', () => {
  it('blocks SSRF metadata, private IPs, file:// schemes, and DNS rebinding', async () => {
    assert.equal(isMetadataIp('169.254.169.254'), true);
    assert.equal(isMetadataIp('::ffff:169.254.169.254'), true);
    assert.equal(isLoopbackIp('127.0.0.1'), true);
    assert.equal(isPrivateOrReservedIp('10.0.0.1'), true);
    assert.equal(isPrivateOrReservedIp('93.184.216.34'), false);

    await assert.rejects(() => assertSafeExternalUrl('file:///etc/passwd'), { code: 'UNSAFE_URL_SCHEME' });
    await assert.rejects(() => assertSafeExternalUrl('http://169.254.169.254/latest/meta-data'), { code: 'SSRF_BLOCKED' });
    await assert.rejects(
      () => assertSafeExternalUrl('https://evil.example/hook', { lookupFn: async () => [{ address: '10.0.0.5' }] }),
      { code: 'SSRF_BLOCKED' },
    );

    const prevEnv = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = 'production';
      await assert.rejects(
        () => assertSafeExternalUrl('https://127.0.0.1:4000/hook', { allowLocalInDev: true, requireHttpsInProd: true }),
        { code: 'SSRF_BLOCKED' },
      );
      await assert.rejects(
        () => assertSafeExternalUrl('http://hooks.example.com/pms', {
          requireHttpsInProd: true,
          lookupFn: async () => [{ address: '93.184.216.34' }],
        }),
        { code: 'HTTPS_REQUIRED' },
      );
      const ok = await assertSafeExternalUrl('https://hooks.example.com/pms', {
        requireHttpsInProd: true,
        lookupFn: async () => [{ address: '93.184.216.34' }],
      });
      assert.equal(ok.hostname, 'hooks.example.com');
    } finally {
      process.env.NODE_ENV = prevEnv;
    }
  });

  it('encrypts, decrypts, and masks secrets safely with legacy plaintext compatibility', () => {
    const plain = 'erp_live_secret_123456';
    const enc = encryptSecret(plain);
    assert.notEqual(enc, plain);
    assert.equal(decryptSecret(enc), plain);
    assert.equal(decryptSecret('legacy-plain'), 'legacy-plain');

    const maskedObj = maskCredentialsObject({ clientSecret: enc, baseUrl: 'https://erp.example.com' });
    assert.equal(isMaskedPlaceholder(maskedObj.clientSecret), true);
    assert.equal(maskedObj.baseUrl, 'https://erp.example.com');
  });

  it('validates raster image magic bytes and rejects disguised HTML/SVG payloads', () => {
    assert.equal(detectSafeImageMagic(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]))?.ext, '.jpg');
    assert.equal(detectSafeImageMagic(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]))?.ext, '.png');
    assert.equal(detectSafeImageMagic(Buffer.from('<svg onload=alert(1)></svg>', 'utf8')), null);
    assert.equal(detectSafeImageMagic(Buffer.from('<script>alert(1)</script>', 'utf8')), null);
  });

  it('rejects psql shell-escape RCE directives in uploaded SQL dumps', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pms-sql-test-'));
    const safeFile = path.join(dir, 'safe.sql');
    const rceFile = path.join(dir, 'rce.sql');
    const copyProgFile = path.join(dir, 'copy-prog.sql');
    try {
      await fs.writeFile(safeFile, "BEGIN;\nINSERT INTO properties (id, name) VALUES ('1', 'Tower A');\nCOMMIT;\n", 'utf8');
      await fs.writeFile(rceFile, '\\! id\nSELECT 1;\n', 'utf8');
      await fs.writeFile(copyProgFile, "COPY t FROM PROGRAM 'cat /etc/passwd';\n", 'utf8');

      await assert.doesNotReject(() => assertSafeSqlDumpFile(safeFile, false));
      await assert.rejects(() => assertSafeSqlDumpFile(rceFile, false));
      await assert.rejects(() => assertSafeSqlDumpFile(copyProgFile, false));
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('ignores spoofed proxy IP headers when trust proxy is disabled', () => {
    const req: any = {
      headers: { 'cf-connecting-ip': '1.2.3.4', 'x-forwarded-for': '5.6.7.8' },
      ip: '1.2.3.4',
      socket: { remoteAddress: '127.0.0.1' },
      app: { get: () => false },
    };
    requestContextMiddleware(req, { setHeader: () => {} } as any, () => {});
    assert.equal(req.requestContext.ipAddress, '127.0.0.1');
  });

  it('writes back sanitized Zod-parsed body in validateRequest (strips unknown keys)', async () => {
    const schema = z.object({ body: z.object({ name: z.string().trim() }) });
    const req: any = { body: { name: '  Tower A  ', isSuperAdmin: true }, query: {}, params: {} };
    let nextErr: unknown = null;
    await validateRequest(schema)(req, {} as any, (err?: unknown) => { nextErr = err ?? null; });
    assert.equal(nextErr, null);
    assert.deepEqual(req.body, { name: 'Tower A' });
  });

  it('safely clamps pagination, formats full tenant names, and parses UTC Excel dates', () => {
    assert.deepEqual(parsePagination({ page: 'abc', limit: '999999' }, { defaultLimit: 20, maxLimit: 100 }), {
      page: 1,
      limit: 100,
      skip: 0,
    });
    assert.equal(isSuperAdminRoles(['Super Admin']), true);
    assert.equal(isSuperAdminRoles(['super_admin']), true);
    assert.equal(isSuperAdminRoles(['Staff']), false);

    assert.equal(
      formatTenantDisplayName({ tenantType: 'individual', firstName: 'Aung', lastName: 'Min' }),
      'Aung Min',
    );

    const parsedDate = parseUtcCalendarDate('9/1/2026');
    assert.ok(parsedDate);
    assert.equal(parsedDate!.toISOString().slice(0, 10), '2026-09-01');
    assert.equal(excelCellToString(new Date(Date.UTC(2026, 4, 1))), '2026-05-01');
  });
});
