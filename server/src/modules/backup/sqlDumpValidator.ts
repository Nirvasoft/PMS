import fs from 'fs';
import readline from 'readline';
import { Transform } from 'stream';
import zlib from 'zlib';
import { AppError } from '../../common/errors';

const MAX_DECOMPRESSED_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB ceiling against gzip bombs
const SAFE_PGDUMP_RESTRICT_RE = /^\s*\\(?:un)?restrict\s+[A-Za-z0-9_-]+\s*$/;
const DOLLAR_TAG_RE = /^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/;

/**
 * Streams a `.sql` or `.sql.gz` dump file through a PostgreSQL-aware SQL lexer before
 * passing it to `psql`, rejecting:
 *  - Any `psql` backslash meta-command (`\!`, `\i`, `\ir`, `\o`, `\g |`, `\copy`, `\connect`, `\setenv`, etc.),
 *    whether at line start or mid-line (`SELECT 1; \! id`), except `\.` terminating a
 *    `COPY ... FROM stdin;` data block and `pg_dump`'s standalone `\restrict`/`\unrestrict`.
 *  - Any SQL-level `COPY ... FROM PROGRAM` / `COPY ... TO PROGRAM` command.
 *  - Decompressed payloads exceeding 2 GB (gzip bomb protection).
 */
export async function assertSafeSqlDumpFile(filePath: string, isGzip: boolean): Promise<void> {
  let decompressedBytes = 0;
  const sizeLimiter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      decompressedBytes += chunk.length;
      if (decompressedBytes > MAX_DECOMPRESSED_BYTES) {
        callback(
          AppError.validation('Backup file exceeds the maximum allowed decompressed size (2 GB).'),
        );
        return;
      }
      callback(null, chunk);
    },
  });

  const fileStream = fs.createReadStream(filePath);
  const inputStream = isGzip
    ? fileStream.pipe(zlib.createGunzip()).pipe(sizeLimiter)
    : fileStream.pipe(sizeLimiter);

  const rl = readline.createInterface({
    input: inputStream,
    crlfDelay: Infinity,
  });

  let inCopyData = false;
  let inSingleQuote = false;
  let singleQuoteIsEscape = false;
  let inDoubleQuote = false;
  let dollarTag: string | null = null;
  let blockCommentDepth = 0;
  let stmtHead = '';
  let lineNumber = 0;

  const isTopLevel = () =>
    !inSingleQuote && !inDoubleQuote && !dollarTag && blockCommentDepth === 0;

  const appendStmtChar = (ch: string) => {
    if (stmtHead.length < 4096) {
      stmtHead += ch;
    }
  };

  try {
    for await (const line of rl) {
      lineNumber++;

      // Inside COPY ... FROM stdin; data block — raw tab-separated data until exact "\." line
      if (inCopyData) {
        if (line === '\\.') {
          inCopyData = false;
        }
        continue;
      }

      // Allow PostgreSQL 16.10+/17.6+ pg_dump standalone \restrict / \unrestrict lines
      if (isTopLevel() && stmtHead.trim() === '' && SAFE_PGDUMP_RESTRICT_RE.test(line)) {
        continue;
      }

      let i = 0;
      while (i < line.length) {
        const ch = line[i];
        const next = i + 1 < line.length ? line[i + 1] : '';

        if (blockCommentDepth > 0) {
          if (ch === '/' && next === '*') {
            blockCommentDepth++;
            i += 2;
          } else if (ch === '*' && next === '/') {
            blockCommentDepth--;
            i += 2;
          } else {
            i++;
          }
          continue;
        }

        if (inSingleQuote) {
          if (singleQuoteIsEscape && ch === '\\') {
            i += 2;
            continue;
          }
          if (ch === "'") {
            if (next === "'") {
              i += 2;
              continue;
            }
            inSingleQuote = false;
            singleQuoteIsEscape = false;
          }
          i++;
          continue;
        }

        if (inDoubleQuote) {
          if (ch === '"') {
            if (next === '"') {
              i += 2;
              continue;
            }
            inDoubleQuote = false;
          }
          i++;
          continue;
        }

        if (dollarTag) {
          if (ch === '$' && line.startsWith(dollarTag, i)) {
            i += dollarTag.length;
            dollarTag = null;
            continue;
          }
          i++;
          continue;
        }

        // Top-level SQL outside quotes and comments
        if (ch === '-' && next === '-') {
          // Rest of line is a SQL comment
          break;
        }
        if (ch === '/' && next === '*') {
          blockCommentDepth++;
          i += 2;
          continue;
        }
        if (ch === "'") {
          const prev = i > 0 ? line[i - 1] : '';
          const prev2 = i > 1 ? line[i - 2] : '';
          singleQuoteIsEscape =
            (prev === 'E' || prev === 'e') && !/[A-Za-z0-9_$]/.test(prev2);
          inSingleQuote = true;
          i++;
          continue;
        }
        if (ch === '"') {
          inDoubleQuote = true;
          appendStmtChar(ch);
          i++;
          continue;
        }
        if (ch === '$') {
          const tagMatch = DOLLAR_TAG_RE.exec(line.slice(i));
          if (tagMatch) {
            dollarTag = tagMatch[0];
            i += dollarTag.length;
            continue;
          }
        }
        if (ch === '\\') {
          throw AppError.validation(
            `Restore rejected: unsafe psql command detected at line ${lineNumber}. Only standard PostgreSQL SQL dump files are permitted.`,
          );
        }
        if (ch === ';') {
          const normalizedStmt = stmtHead.replace(/\s+/g, ' ').trim();
          if (/\bCOPY\b.+\b(?:FROM|TO)\s+PROGRAM\b/i.test(normalizedStmt)) {
            throw AppError.validation(
              `Restore rejected: disallowed COPY PROGRAM statement detected at line ${lineNumber}.`,
            );
          }
          if (/^COPY\b.+\bFROM\s+stdin$/i.test(normalizedStmt)) {
            inCopyData = true;
          }
          stmtHead = '';
          i++;
          continue;
        }

        appendStmtChar(ch);
        i++;
      }

      if (isTopLevel() && stmtHead.length > 0 && stmtHead.length < 4096) {
        stmtHead += ' ';
      }
    }
  } finally {
    rl.close();
    fileStream.destroy();
  }
}
