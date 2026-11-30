// Dev tool: log in with the owner account from .env and capture dashboard pages
// at desktop and phone sizes into output/screenshots/. Credentials never leave this machine.
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';

const env = Object.fromEntries(
  readFileSync('.env', 'utf8').split(/\r?\n/).filter((l) => l.includes('=') && !l.startsWith('#')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
);
const base = process.env.DASHBOARD_URL ?? 'http://127.0.0.1:3410';
const pages = (process.argv[2] ?? '/,/trends,/pipeline,/bots').split(',');
const browser = await chromium.launch();
const errors = [];
for (const [name, viewport, mobile] of [['desktop', { width: 1366, height: 900 }, false], ['phone', { width: 390, height: 844 }, true]]) {
  const ctx = await browser.newContext({ viewport, isMobile: mobile, deviceScaleFactor: mobile ? 2 : 1 });
  const page = await ctx.newPage();
  page.on('console', (m) => m.type() === 'error' && errors.push(`${name}: ${m.text()}`));
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  await page.goto(`${base}/login`);
  await page.fill('input[type=email]', env.ADMIN_EMAIL);
  await page.fill('input[type=password]', env.ADMIN_PASSWORD);
  await page.click('button[type=submit]');
  await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 15000 });
  for (const p of pages) {
    await page.goto(base + p);
    await page.waitForLoadState('networkidle').catch(() => undefined);
    await page.waitForTimeout(1500);
    const file = `output/screenshots/${name}${p === '/' ? '-dashboard' : p.replace(/\//g, '-')}.png`;
    await page.screenshot({ path: file, fullPage: !mobile });
    const overflow = await page.evaluate(() => {
      // Widest element edge vs the visible width (catches content clipped by the layout too).
      const vw = window.visualViewport?.width ?? window.innerWidth;
      let right = document.documentElement.scrollWidth;
      for (const el of document.querySelectorAll('.main *')) {
        if (el.closest('.table-wrap')) continue; // tables scroll inside their own container
        right = Math.max(right, el.getBoundingClientRect().right);
      }
      return Math.round(right - vw);
    });
    console.log(file, overflow > 1 ? `HORIZONTAL OVERFLOW ${overflow}px` : 'ok');
  }
  await ctx.close();
}
await browser.close();
console.log(errors.length ? `console errors:\n${errors.join('\n')}` : 'no console errors');
