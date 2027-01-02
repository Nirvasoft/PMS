import fs from 'fs';
import puppeteer from 'puppeteer';
import { logger } from '../logger';

/**
 * Shared singleton Puppeteer Chromium browser pool with bounded concurrent page slots.
 * Reused across billing invoice PDFs and lease PDFs so requests never spawn redundant
 * Chromium processes or OOM the server under burst load.
 */

let _browser: import('puppeteer').Browser | null = null;
let _launching = false;
const _launchQueue: Array<{ resolve: (b: import('puppeteer').Browser) => void; reject: (e: unknown) => void }> = [];

const MAX_CONCURRENT_PDF_PAGES = Math.max(1, parseInt(process.env.PDF_MAX_CONCURRENT_PAGES || '4', 10) || 4);
let _activePdfPages = 0;
const _pageWaiters: Array<() => void> = [];

function resolveChromiumExecutable(): string | undefined {
  if (process.env.PUPPETEER_EXECUTABLE_PATH && fs.existsSync(process.env.PUPPETEER_EXECUTABLE_PATH)) {
    return process.env.PUPPETEER_EXECUTABLE_PATH;
  }
  const candidates = process.platform === 'win32'
    ? [
        'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
        'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
        'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
        'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
      ]
    : process.platform === 'darwin'
      ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge']
      : ['/usr/bin/google-chrome', '/usr/bin/chromium-browser', '/usr/bin/chromium'];
  return candidates.find((p) => fs.existsSync(p));
}

export async function getPdfBrowser(): Promise<import('puppeteer').Browser> {
  if (_browser) {
    try { await _browser.version(); return _browser; }
    catch { logger.warn('Puppeteer browser disconnected — reconnecting…'); _browser = null; }
  }
  if (_launching) {
    return new Promise<import('puppeteer').Browser>((resolve, reject) => {
      _launchQueue.push({ resolve, reject });
    });
  }
  _launching = true;
  try {
    const executablePath = resolveChromiumExecutable();
    logger.info(`Launching Puppeteer browser (singleton)${executablePath ? ` using ${executablePath}` : ''}…`);
    _browser = await puppeteer.launch({
      headless: true,
      ...(executablePath ? { executablePath } : {}),
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
    });
    _browser.on('disconnected', () => { logger.warn('Puppeteer browser disconnected'); _browser = null; });
    for (const waiter of _launchQueue.splice(0)) waiter.resolve(_browser);
    return _browser;
  } catch (err) {
    for (const waiter of _launchQueue.splice(0)) waiter.reject(err);
    throw err;
  } finally {
    _launching = false;
  }
}

async function acquirePdfPageSlot(): Promise<void> {
  if (_activePdfPages < MAX_CONCURRENT_PDF_PAGES) {
    _activePdfPages++;
    return;
  }
  // Ownership of the slot is transferred directly by releasePdfPageSlot() so no newcomer
  // can sneak in between decrement and waiter microtask wakeup.
  await new Promise<void>((resolve) => _pageWaiters.push(resolve));
}

function releasePdfPageSlot(): void {
  const next = _pageWaiters.shift();
  if (next) {
    next();
    return;
  }
  _activePdfPages = Math.max(0, _activePdfPages - 1);
}

/**
 * Execute a PDF rendering callback with a managed Puppeteer page under the shared
 * concurrency semaphore and optional outbound host allowlist (SSRF protection).
 */
export async function withPdfPage<T>(
  fn: (page: import('puppeteer').Page) => Promise<T>,
  options?: { allowedHosts?: Set<string>; timeoutMs?: number },
): Promise<T> {
  await acquirePdfPageSlot();
  let page: import('puppeteer').Page | null = null;
  try {
    const browser = await getPdfBrowser();
    page = await browser.newPage();
    page.setDefaultTimeout(options?.timeoutMs ?? 30_000);

    // Block arbitrary outbound requests from Puppeteer (prevents SSRF / cloud metadata access)
    const allowedHosts = options?.allowedHosts ?? new Set<string>();
    await page.setRequestInterception(true);
    page.on('request', (req) => {
      const reqUrl = req.url();
      if (reqUrl.startsWith('data:') || reqUrl.startsWith('about:')) {
        req.continue().catch(() => {});
        return;
      }
      try {
        const parsedReq = new URL(reqUrl);
        const hostKey = parsedReq.host.toLowerCase();
        if (
          (parsedReq.protocol === 'http:' || parsedReq.protocol === 'https:') &&
          allowedHosts.has(hostKey)
        ) {
          req.continue().catch(() => {});
          return;
        }
      } catch { /* ignore */ }
      req.abort('blockedbyclient').catch(() => {});
    });

    return await fn(page);
  } finally {
    if (page) await page.close().catch(() => {});
    releasePdfPageSlot();
  }
}

/** Close the shared singleton Chromium browser cleanly on server shutdown. */
export async function closePdfBrowser(): Promise<void> {
  if (!_browser) return;
  const b = _browser;
  _browser = null;
  try {
    await b.close();
    logger.info('Puppeteer browser closed cleanly');
  } catch (err) {
    logger.warn(`Failed to close Puppeteer browser cleanly: ${(err as Error).message}`);
  }
}
