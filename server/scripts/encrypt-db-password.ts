/**
 * Encrypt a PostgreSQL password for `databases.json` using AES-256-GCM + ENCRYPTION_KEY.
 *
 * Usage:
 *   cd server
 *   npm run db:encrypt-password -- "your-postgres-password"
 */
import 'dotenv/config';
import { encryptDbPassword } from '../src/common/tenantConfig';

const rawPassword = process.argv[2];

if (!rawPassword) {
  console.error('Usage: npm run db:encrypt-password -- "<password>"');
  process.exit(1);
}

const encrypted = encryptDbPassword(rawPassword);
console.log('\nEncrypted password (paste into server/config/databases.json):\n');
console.log(`  "password": "${encrypted}"\n`);
