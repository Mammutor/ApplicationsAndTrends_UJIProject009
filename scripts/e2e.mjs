// End-to-end smoke test (Playwright, not a project dependency):
//   npm i --no-save playwright@1.56 && npx playwright install chromium-headless-shell
//   node scripts/e2e.mjs http://localhost:8080 /tmp
// Writes screenshots e2e-*.png into the output folder and prints a JSON summary.
// End-to-end: submit a place → it is NOT public → manager approves → it IS on the public map.
import { chromium } from 'playwright';
const BASE = process.argv[2] ?? 'http://localhost:5190';
const OUT = process.argv[3];
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)); });
const shot = (n) => page.screenshot({ path: `${OUT}/e2e-${n}.png` });
const step = async (n) => { await page.click('[data-action="next"]'); await page.waitForTimeout(700); if (n) await shot(n); };
const NAME = 'E2E Test Tea House <b>xss</b>';

await page.goto(`${BASE}/submit/`, { waitUntil: 'networkidle' });
await page.click('[data-action="next"]'); await page.waitForTimeout(500); await shot('1-validation');
await page.click('label.sb-tile[data-cat="cafe"]');
await page.fill('#f-name', NAME);
await page.fill('#f-nameAr', 'مقهى الاختبار');
await page.fill('#f-description', 'A test tea house <img src=x onerror=alert(1)> by the Tigris.');
await step('2-where');
await page.waitForTimeout(3000);
const box = await page.locator('.sb-picker__map canvas').boundingBox();
await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
await page.waitForTimeout(800); await shot('3-picked');
await step();
await page.fill('#f-phone', '+964 770 000 0000');
await page.fill('#f-website', 'javascript:alert(1)');
await page.click('[data-action="next"]'); await page.waitForTimeout(500);
const webErr = await page.locator('#f-website-error').isVisible();
await page.fill('#f-website', 'example.com');
await page.click('label.sb-segmented__item:has(input[name="wifi"][value="yes"])');
await step('4-you');
await page.fill('#f-submitterName', 'Test Person');
await page.fill('#f-submitterEmail', 'test@example.com');
await page.click('label.sb-check:has(input[value="owner"])');
await page.click('label.sb-check:has(input[name="consent"])');
await step('5-review');
await page.click('[data-action="submit"]');
await page.waitForTimeout(1500); await shot('6-success');
const ref = await page.locator('.sf__ref').textContent().catch(() => null);

// Not public yet?
await page.goto(`${BASE}/map/?q=E2E`, { waitUntil: 'networkidle' });
await page.waitForTimeout(6000);
const publicBefore = (await page.locator('.mp-result', { hasText: 'E2E Test Tea House' }).count()) > 0;

// Manager approves
await page.goto(`${BASE}/manager/`, { waitUntil: 'networkidle' });
await page.fill('#mg-code', 'baghdad');
await page.click('[data-form="passcode"] button');
await page.waitForTimeout(5000); await shot('7-manager');
const row = page.locator('.sb-list-row', { hasText: 'E2E Test Tea House' }).first();
await row.click(); await page.waitForTimeout(1500); await shot('8-drawer');
const drawerHasEmail = await page.locator('#mg-drawer').innerText().then((t) => t.includes('test@example.com'));
await page.click('[data-action="approve"]'); await page.waitForTimeout(1500); await shot('9-approved');

// Public now
await page.goto(`${BASE}/map/?q=E2E`, { waitUntil: 'networkidle' });
await page.waitForTimeout(6000);
await page.locator('.mp-result').first().click().catch(() => {});
await page.waitForTimeout(3000); await shot('10-public');
const popupText = await page.locator('.sb-popup').innerText().catch(() => '');
const injected = await page.evaluate(() => document.querySelectorAll('.sb-popup b, .sb-popup img[src="x"]').length);
console.log(JSON.stringify({ ref, websiteRejected: webErr, publicBefore, drawerHasEmail, popupShowsPlace: popupText.includes('E2E Test Tea House'), popupLeaksEmail: popupText.includes('test@example.com'), injectedElements: injected, errors: [...new Set(errors)] }, null, 1));
await browser.close();
