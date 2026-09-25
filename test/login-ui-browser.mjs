import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const baseUrl = process.env.TEST_BASE_URL || 'http://localhost:3004';
const profileDir = path.resolve('temp', `login-ui-${process.pid}`);
fs.mkdirSync(profileDir, { recursive: true });

const context = await chromium.launchPersistentContext(profileDir, {
  channel: process.env.PLAYWRIGHT_CHANNEL || 'msedge',
  headless: true,
  viewport: { width: 1280, height: 800 },
});

try {
  const page = context.pages()[0] || await context.newPage();
  await page.route('**/api/login', async (route) => {
    await route.fulfill({
      status: 401,
      contentType: 'application/json',
      body: JSON.stringify({ success: false, message: 'Two-factor authentication code required', code: 'TOTP_REQUIRED' }),
    });
  });
  await page.goto(`${baseUrl}/app`, { waitUntil: 'networkidle' });
  await page.locator('#loginSubmit').click();
  if (await page.locator('#loginUser').getAttribute('aria-invalid') !== 'true') throw new Error('empty login did not focus/mark the identifier');
  await page.locator('#loginUser').fill('person@example.com');
  await page.locator('#loginPass').fill('correct-horse-battery-staple');
  await page.locator('#loginSubmit').click();
  await page.locator('#loginTotpField:not([hidden])').waitFor();
  if (await page.evaluate(() => document.activeElement?.id) !== 'loginTotp') throw new Error('TOTP challenge did not move focus to the code field');
  if (await page.locator('#settingsBtn').count()) throw new Error('duplicate settings menu trigger still exists');

  const mobile = await context.newPage();
  await mobile.setViewportSize({ width: 390, height: 844 });
  await mobile.goto(`${baseUrl}/app`, { waitUntil: 'networkidle' });
  if (await mobile.evaluate(() => document.activeElement?.id) === 'loginUser') throw new Error('mobile login unexpectedly steals focus and opens the keyboard');
  console.log('Browser login UX checks passed');
} finally {
  await context.close();
  fs.rmSync(profileDir, { recursive: true, force: true });
}
