import multer from 'multer';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import sharp from 'sharp';
import { isSpacesEnabled, uploadToSpaces, getSpacesCdnUrl } from './spaces';

const UPLOAD_DIR = path.join(process.cwd(), 'uploads');

// Ensure upload subdirs exist (for local storage)
['avatars', 'logos', 'workflow-attachments'].forEach(dir => {
  const p = path.join(UPLOAD_DIR, dir);
  if (!fs.existsSync(p)) fs.mkdirSync(p, { recursive: true });
});

const MIME_TO_IMAGE_EXT: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/gif': '.gif',
  'image/webp': '.webp',
};

const ALLOWED_IMAGE_EXT_RE = /\.(jpe?g|png|gif|webp)$/i;

/**
 * Inspects file magic bytes to verify an image upload is truly JPEG, PNG, GIF, or WEBP
 * (prevents disguised HTML/SVG/script Stored XSS in public static upload dirs).
 */
export function detectSafeImageMagic(buf: Buffer): { mime: string; ext: string } | null {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { mime: 'image/jpeg', ext: '.jpg' };
  }
  if (
    buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
    buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a
  ) {
    return { mime: 'image/png', ext: '.png' };
  }
  const head6 = buf.subarray(0, 6).toString('ascii');
  if (head6 === 'GIF87a' || head6 === 'GIF89a') {
    return { mime: 'image/gif', ext: '.gif' };
  }
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { mime: 'image/webp', ext: '.webp' };
  }
  return null;
}

function buildStorage(subdir: string) {
  return multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, path.join(UPLOAD_DIR, subdir)),
    filename: (_req, file, cb) => {
      // Derive extension strictly from allowlisted MIME (never preserve arbitrary user extension like .html/.svg)
      const ext = MIME_TO_IMAGE_EXT[file.mimetype.toLowerCase()] || '.bin';
      const name = `${crypto.randomBytes(16).toString('hex')}${ext}`;
      cb(null, name);
    },
  });
}

function imageFilter(_req: Express.Request, file: Express.Multer.File, cb: multer.FileFilterCallback) {
  const mimeOk = /^image\/(jpeg|jpg|png|gif|webp)$/i.test(file.mimetype);
  const extOk = !path.extname(file.originalname) || ALLOWED_IMAGE_EXT_RE.test(file.originalname);
  if (mimeOk && extOk) {
    cb(null, true);
  } else {
    cb(new Error('Only JPEG, PNG, GIF, WEBP images are allowed'));
  }
}

function csvFilter(_req: Express.Request, file: Express.Multer.File, cb: multer.FileFilterCallback) {
  const okMime = /^(text\/csv|text\/plain|application\/csv|application\/vnd\.ms-excel|application\/octet-stream)$/i;
  const okExt = /\.csv$/i.test(file.originalname);
  if (okMime.test(file.mimetype) || okExt) {
    cb(null, true);
  } else {
    cb(new Error('Only .csv files are allowed'));
  }
}

// In production with Spaces, use memory storage so we can upload the buffer to S3.
// In local dev, use disk storage as before.
export const avatarUpload = multer({
  storage: isSpacesEnabled() ? multer.memoryStorage() : buildStorage('avatars'),
  fileFilter: imageFilter,
  limits: { fileSize: 5 * 1024 * 1024 }, // 5MB
});

export const logoUpload = multer({
  storage: isSpacesEnabled() ? multer.memoryStorage() : buildStorage('logos'),
  fileFilter: imageFilter,
  limits: { fileSize: 2 * 1024 * 1024 }, // 2MB
});

/**
 * Get the URL for a file in a subdirectory.
 * In Spaces mode, constructs the CDN URL.
 * In local mode, returns the relative /uploads/ path.
 */
export function getFileUrl(subdir: string, filename: string): string {
  if (isSpacesEnabled()) {
    return getSpacesCdnUrl(`${subdir}/${filename}`);
  }
  return `/uploads/${subdir}/${filename}`;
}

export const memoryUpload = multer({
  storage: multer.memoryStorage(),
  fileFilter: imageFilter,
  limits: { fileSize: 5 * 1024 * 1024 },
});

export const csvUpload = multer({
  storage: multer.memoryStorage(),
  fileFilter: csvFilter,
  limits: { fileSize: 5 * 1024 * 1024 }, // 5MB
});

const BLOCKED_ATTACHMENT_EXT = /\.(html?|xhtml|svg|js|mjs|cjs|exe|bat|cmd|sh|php|phtml|jsp|asp|aspx|dll|msi|scr|vbs|ps1)$/i;
const BLOCKED_ATTACHMENT_MIME = /^(text\/html|application\/xhtml\+xml|image\/svg\+xml|application\/javascript|text\/javascript|application\/x-msdownload|application\/x-sh)$/i;

function attachmentFilter(_req: Express.Request, file: Express.Multer.File, cb: multer.FileFilterCallback) {
  if (BLOCKED_ATTACHMENT_EXT.test(file.originalname) || BLOCKED_ATTACHMENT_MIME.test(file.mimetype)) {
    cb(new Error('Only safe document, image, and archive files are allowed'));
  } else {
    cb(null, true);
  }
}

/** General file upload for attachments etc. (blocks executable & active script files) */
export const fileUpload = multer({
  storage: multer.memoryStorage(),
  fileFilter: attachmentFilter,
  limits: { fileSize: 10 * 1024 * 1024, files: 5 },
});

/**
 * Persist an uploaded file buffer to local disk or Spaces.
 * Returns the public URL.
 */
export async function persistUploadedFile(
  file: Express.Multer.File,
  subdir: string,
): Promise<string> {
  if (BLOCKED_ATTACHMENT_EXT.test(file.originalname) || BLOCKED_ATTACHMENT_MIME.test(file.mimetype)) {
    throw new Error('Disallowed file type');
  }
  let ext = path.extname(file.originalname).toLowerCase().replace(/[^a-z0-9.]/g, '');
  let contentType = file.mimetype;
  if (/^image\//i.test(file.mimetype)) {
    const magic = detectSafeImageMagic(file.buffer);
    if (!magic) {
      throw new Error('Uploaded file is not a valid JPEG, PNG, GIF, or WEBP image');
    }
    ext = magic.ext;
    contentType = magic.mime;
  }
  const filename = `${crypto.randomBytes(16).toString('hex')}${ext || '.bin'}`;

  if (isSpacesEnabled()) {
    await uploadToSpaces(`${subdir}/${filename}`, file.buffer, contentType, { isPublic: true });
    return getSpacesCdnUrl(`${subdir}/${filename}`);
  }

  // Local storage
  const dirPath = path.join(UPLOAD_DIR, subdir);
  await fs.promises.mkdir(dirPath, { recursive: true });
  await fs.promises.writeFile(path.join(dirPath, filename), file.buffer);
  return `/uploads/${subdir}/${filename}`;
}

/**
 * Process an avatar image (resize + convert to webp), save to storage.
 * Supports both local filesystem and DigitalOcean Spaces.
 */
export async function processAvatar(buffer: Buffer): Promise<string> {
  if (!detectSafeImageMagic(buffer)) {
    throw new Error('Avatar must be a valid JPEG, PNG, GIF, or WEBP image');
  }
  const filename = `${crypto.randomBytes(16).toString('hex')}.webp`;
  const processed = await sharp(buffer)
    .resize(300, 300, { fit: 'cover' })
    .webp({ quality: 80 })
    .toBuffer();

  if (isSpacesEnabled()) {
    await uploadToSpaces(`avatars/${filename}`, processed, 'image/webp', { isPublic: true });
    return getSpacesCdnUrl(`avatars/${filename}`);
  }

  // Local filesystem — reuse processed buffer without double sharp() invocation
  const p = path.join(UPLOAD_DIR, 'avatars', filename);
  await fs.promises.writeFile(p, processed);
  return getFileUrl('avatars', filename);
}

/**
 * Save an uploaded file to Spaces (for routes using disk storage that need Spaces support).
 * Also validates raster magic bytes on disk/memory image uploads to block spoofed files.
 */
export async function saveUploadedFileToSpaces(
  file: Express.Multer.File,
  subdir: string,
): Promise<string> {
  if (/^image\//i.test(file.mimetype)) {
    const sampleBuf = file.buffer
      ? file.buffer
      : file.path
        ? await fs.promises.readFile(file.path)
        : null;
    if (!sampleBuf || !detectSafeImageMagic(sampleBuf)) {
      if (file.path) await fs.promises.unlink(file.path).catch(() => {});
      throw new Error('Uploaded file is not a valid JPEG, PNG, GIF, or WEBP image');
    }
  }
  if (!isSpacesEnabled()) {
    // Already saved to disk by multer with safe MIME-derived extension
    return getFileUrl(subdir, file.filename);
  }

  const filename = file.filename || `${crypto.randomBytes(16).toString('hex')}${path.extname(file.originalname)}`;
  const buffer = file.buffer || await fs.promises.readFile(file.path);
  await uploadToSpaces(`${subdir}/${filename}`, buffer, file.mimetype, { isPublic: true });
  return getSpacesCdnUrl(`${subdir}/${filename}`);
}
