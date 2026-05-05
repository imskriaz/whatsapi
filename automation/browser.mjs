import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { chromium } from 'playwright';

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) {
      args._.push(token);
      continue;
    }
    const eqIndex = token.indexOf('=');
    if (eqIndex !== -1) {
      args[token.slice(2, eqIndex)] = token.slice(eqIndex + 1);
      continue;
    }
    const key = token.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith('--')) {
      args[key] = true;
      continue;
    }
    args[key] = next;
    i += 1;
  }
  return args;
}

function boolArg(value, fallback = false) {
  if (value == null) return fallback;
  if (typeof value === 'boolean') return value;
  const normalized = String(value).trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(normalized)) return true;
  if (['0', 'false', 'no', 'off'].includes(normalized)) return false;
  return fallback;
}

function tempPath(...segments) {
  return path.resolve('temp', ...segments);
}

function buildUrl(args) {
  const baseUrl = args.url || 'http://localhost:3000/';
  const target = new URL(baseUrl);
  const normalizeParam = (value) => {
    if (value == null) return '';
    const raw = String(value);
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  };
  if (args.session) target.searchParams.set('session', normalizeParam(args.session));
  if (args.chat) target.searchParams.set('chat', normalizeParam(args.chat));
  return target.toString();
}

async function launchContext(args, profileDir, { defaultHeadless = false } = {}) {
  const headless = boolArg(args.headless, defaultHeadless);
  const channel = args.channel || process.env.PLAYWRIGHT_CHANNEL || 'msedge';
  const viewport = {
    width: Number(args.width || 1440),
    height: Number(args.height || 960),
  };
  const common = {
    headless,
    viewport,
    ignoreHTTPSErrors: true,
  };
  try {
    return await chromium.launchPersistentContext(profileDir, { ...common, channel });
  } catch (error) {
    console.warn(`[browser] channel launch failed for "${channel}", falling back to bundled Chromium`);
    console.warn(`[browser] ${error.message}`);
    return chromium.launchPersistentContext(profileDir, common);
  }
}

function collectPageSignals(page, signalBag) {
  page.on('pageerror', (error) => {
    signalBag.pageErrors.push(error?.message || String(error));
  });
  page.on('console', (msg) => {
    const entry = `[${msg.type()}] ${msg.text()}`;
    if (msg.type() === 'error') signalBag.consoleErrors.push(entry);
    else if (msg.type() === 'warning') signalBag.consoleWarnings.push(entry);
  });
  page.on('requestfailed', (request) => {
    signalBag.failedRequests.push({
      url: request.url(),
      method: request.method(),
      error: request.failure()?.errorText || 'request failed',
    });
  });
}

async function runAudit(page, args, targetUrl) {
  const waitMs = Number(args.wait || 2500);
  const selector = args.selector || '#app';
  await page.goto(targetUrl, { waitUntil: 'domcontentloaded' });
  if (selector) {
    try {
      await page.waitForSelector(selector, { timeout: Number(args.timeout || 10000) });
    } catch {}
  }
  await page.waitForTimeout(waitMs);
  const screenshotPath = path.resolve(args.screenshot || tempPath('browser', `audit-${Date.now()}.png`));
  fs.mkdirSync(path.dirname(screenshotPath), { recursive: true });
  await page.screenshot({ path: screenshotPath, fullPage: !!args.fullPage });
  const pageState = await page.evaluate(() => {
    const activeTitle = document.getElementById('chatTitle')?.textContent?.trim() || '';
    const activeSubtitle = document.getElementById('chatSubtitle')?.textContent?.trim() || '';
    const visibleModal = document.querySelector('[style*="z-index:9000"]') != null;
    return {
      title: document.title,
      url: window.location.href,
      readyState: document.readyState,
      activeTitle,
      activeSubtitle,
      visibleModal,
      bodyClasses: document.body?.className || '',
    };
  });
  return { screenshotPath, pageState };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const mode = args._[0] || 'open';
  const profileDir = path.resolve(args.profileDir || tempPath('playwright-profile'));
  fs.mkdirSync(profileDir, { recursive: true });
  const targetUrl = buildUrl(args);
  const context = await launchContext(args, profileDir, { defaultHeadless: mode === 'audit' });
  const page = context.pages()[0] || await context.newPage();
  const signals = {
    pageErrors: [],
    consoleErrors: [],
    consoleWarnings: [],
    failedRequests: [],
  };
  collectPageSignals(page, signals);

  if (mode === 'audit') {
    const result = await runAudit(page, args, targetUrl);
    const summary = {
      mode,
      targetUrl,
      screenshotPath: result.screenshotPath,
      pageState: result.pageState,
      pageErrors: signals.pageErrors,
      consoleErrors: signals.consoleErrors,
      consoleWarnings: signals.consoleWarnings,
      failedRequests: signals.failedRequests,
    };
    console.log(JSON.stringify(summary, null, 2));
    await context.close();
    return;
  }

  await page.goto(targetUrl, { waitUntil: 'domcontentloaded' });
  console.log(`[browser] opened ${targetUrl}`);
  console.log(`[browser] profile dir: ${profileDir}`);
  console.log('[browser] close the browser window or press Ctrl+C when done.');
  await new Promise((resolve) => {
    const shutdown = async () => {
      try { await context.close(); } catch {}
      resolve();
    };
    context.on('close', resolve);
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
  });
}

main().catch((error) => {
  console.error('[browser] fatal:', error);
  process.exitCode = 1;
});
