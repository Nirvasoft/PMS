/**
 * Server-side AI Browser / Automation / Script User-Agent & Client Signal detector.
 * Zero DB/network overhead — pure regex + allowlist sanitization.
 */

const BOT_UA_RE =
  /Antigravity|HeadlessChrome|Playwright|Puppeteer|Selenium|PhantomJS|BrowserUse|Stagehand|Comet\/|Cursor\/|ChatGPTAtlas|OpenAI-Operator|GPTBot|ClaudeBot|Claude-User|PerplexityBot|OAI-SearchBot|ChatGPT-User|Anthropic|Manus|curl\/|python-requests|python-urllib|axios\/|node-fetch|PostmanRuntime|Insomnia|Scrapy|HttpClient|Go-http-client/i;

const ALLOWED_CLIENT_SIGNALS = new Set([
  'webdriver',
  'headless_ua',
  'automation_global',
  'empty_languages',
  'untrusted_click',
  'burst_speed',
]);

export function detectServerAutomationSignals(
  userAgent?: string | null,
  clientSignals?: unknown,
): string[] {
  const found = new Set<string>();

  if (typeof userAgent === 'string' && BOT_UA_RE.test(userAgent)) {
    found.add('bot_user_agent');
  }

  if (Array.isArray(clientSignals)) {
    for (const raw of clientSignals.slice(0, 10)) {
      if (typeof raw === 'string' && ALLOWED_CLIENT_SIGNALS.has(raw)) {
        found.add(raw);
      }
    }
  }

  return Array.from(found);
}
