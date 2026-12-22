/**
 * Lightweight browser automation / AI-browser agent signal detector.
 * Runs once per page load and caches the result (zero runtime overhead).
 */

let cachedSignals: string[] | null = null;

export const AI_BOT_UA_RE =
  /Antigravity|HeadlessChrome|Playwright|Puppeteer|Selenium|PhantomJS|SlimerJS|BrowserUse|Stagehand|Comet\/|Cursor\/|ChatGPTAtlas|OpenAI-Operator|GPTBot|ClaudeBot|Claude-User|PerplexityBot|OAI-SearchBot|ChatGPT-User|Anthropic|Manus|curl\/|python-requests|PostmanRuntime|Insomnia/i;

export function detectAutomationSignals(): string[] {
  if (cachedSignals !== null) return cachedSignals;

  const signals: string[] = [];
  try {
    const nav = navigator as Navigator & { webdriver?: boolean };
    const win = window as unknown as Record<string, unknown>;
    const doc = document as unknown as Record<string, unknown>;

    // 1. Standard WebDriver flag (Playwright, Puppeteer, Selenium, ChromeDriver, AI browser agents)
    if (nav.webdriver === true) {
      signals.push('webdriver');
    }

    // 2. AI Browser / Headless / Automation User-Agent tokens
    if (AI_BOT_UA_RE.test(nav.userAgent || '')) {
      signals.push('headless_ua');
    }

    // 3. Known automation globals injected into window / document
    const hasGlobal =
      '__playwright' in win ||
      '__pw_manual' in win ||
      '__puppeteer' in win ||
      '_phantom' in win ||
      'callPhantom' in win ||
      '__nightmare' in win ||
      'domAutomation' in win ||
      'domAutomationController' in win ||
      Object.keys(doc).some((k) => /^\$cdc_|^\$wdc_/.test(k));
    if (hasGlobal) {
      signals.push('automation_global');
    }

    // 4. Empty languages list (common in stripped headless environments)
    if (Array.isArray(nav.languages) && nav.languages.length === 0) {
      signals.push('empty_languages');
    }
  } catch {
    // Non-fatal fallback
  }

  cachedSignals = signals;
  return signals;
}

export function formatAutomationSignals(signals?: string[] | null): string {
  if (!signals || signals.length === 0) return '';
  const labels: Record<string, string> = {
    webdriver: 'WebDriver / Browser Automation',
    headless_ua: 'Headless / Bot User-Agent',
    automation_global: 'Automation Engine Detected',
    empty_languages: 'Headless Environment',
    untrusted_click: 'Synthetic JS Click',
    burst_speed: 'Inhuman Burst Speed',
    bot_user_agent: 'Script / AI Bot User-Agent',
  };
  return signals.map((s) => labels[s] || s).join(', ');
}
