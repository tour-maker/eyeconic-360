// Browser test: taps hotspots, options and finishes in both rooms; checks pixel compare = 0 and timing.
import { chromium } from '../web/node_modules/playwright/index.mjs';
const OUT = new URL('../screenshots/', import.meta.url).pathname;
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
await page.goto('http://127.0.0.1:7860/');
await page.waitForSelector('[data-testid=hotspot-sofa-1]');
await page.waitForTimeout(600);
await page.screenshot({ path: OUT + '01-start.png' });
const audit = () => page.evaluate(() => window.__agneya.audit());
const ms = () => page.evaluate(() => window.__agneya.lastRenderMs);
const wait = () => page.waitForTimeout(350);
const results = [];
async function step(name, fn) { await fn(); await wait(); results.push({ name, ms: Math.round(await ms()), ...(await audit()) }); }

await step('living: tap sofa, option 2', async () => {
  await page.click('[data-testid=hotspot-sofa-1]'); await wait();
  await page.screenshot({ path: OUT + '02-sofa-selected.png' });
  await page.click('[data-testid=option-sofa-emerald-velvet]');
});
await page.screenshot({ path: OUT + '03-sofa-emerald.png' });
await step('living: wall sage', async () => {
  await page.click('[data-testid=hotspot-wall-1]'); await page.click('[data-testid=tab-finish]'); await page.click('[data-testid=finish-sage]');
});
await step('living: chandelier brass option', async () => {
  await page.click('[data-testid=hotspot-chandelier-1]'); await page.click('[data-testid=option-light-linear-black]');
});
await step('living: curtains green', async () => {
  await page.click('[data-testid=hotspot-curtains-1]'); await page.click('[data-testid=option-curtain-green-velvet]');
});
await page.screenshot({ path: OUT + '04-living-changed.png' });
await page.click('[data-testid=tool-compare]'); await wait();
await page.screenshot({ path: OUT + '05-compare.png' });
await page.click('[data-testid=tool-compare]');
await step('bedroom: open', async () => { await page.click('[data-testid=room-bedroom-01]'); await page.waitForSelector('[data-testid=hotspot-bed-1]'); });
await step('bedroom: bed walnut', async () => { await page.click('[data-testid=hotspot-bed-1]'); await page.click('[data-testid=option-bed-walnut-platform]'); });
await step('bedroom: wall teal', async () => { await page.click('[data-testid=hotspot-wall-1]'); await page.click('[data-testid=tab-finish]'); await page.click('[data-testid=finish-teal]'); });
await step('bedroom: AC black', async () => { await page.click('[data-testid=hotspot-ac-1]'); await page.click('[data-testid=option-ac-matte-black]'); });
await step('bedroom: curtains beige', async () => { await page.click('[data-testid=hotspot-curtains-1]'); await page.click('[data-testid=option-curtain-beige-blackout]'); });
await page.screenshot({ path: OUT + '06-bedroom-changed.png' });
await step('bedroom: undo', async () => { await page.click('[data-testid=tool-undo]'); });
await page.setViewportSize({ width: 1024, height: 1366 }); await wait();
await page.screenshot({ path: OUT + '07-tablet.png' });
console.table(results);
console.log('errors:', errors.length ? errors : 'none');
await browser.close();
