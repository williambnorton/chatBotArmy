// Quick background-worker probe used while debugging; safe to delete.
import { chromium } from 'playwright';
const EXT = process.env.EXT || '/sessions/great-vibrant-davinci/mnt/chatbot-army/ext';
const ctx = await chromium.launchPersistentContext('/tmp/probe-' + Date.now(), { headless: false,
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--no-sandbox'] });
let sw = ctx.serviceWorkers()[0];
if (!sw) { const p = await ctx.newPage(); await p.goto('chrome://extensions/'); sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker', { timeout: 15000 }); await p.close(); }
sw.on('console', (m) => console.log('SW:', m.text()));
console.log('sw alive:', await sw.evaluate(() => 'yes'));
console.log('prompts:', await sw.evaluate(async () => {
  try {
    const r = await fetch(chrome.runtime.getURL('prompts/query_prompt.md'));
    return r.ok ? 'query ok len ' + (await r.text()).length : 'HTTP ' + r.status;
  } catch (e) { return 'ERR ' + e.message; }
}));
const extId = new URL(sw.url()).host;
const page = await ctx.newPage();
await page.goto(`chrome-extension://${extId}/ui/console.html`);
await page.waitForFunction(() => window.__army, { timeout: 10000 });
const r = await Promise.race([
  page.evaluate(() => window.__army.send({ cmd: 'listAdapters' }).then((x) => 'adapters:' + x.adapters.length)),
  new Promise((res) => setTimeout(() => res('listAdapters TIMEOUT'), 6000)),
]);
console.log(r);
const r2 = await Promise.race([
  page.evaluate(() => window.__army.send({ cmd: 'startRun', question: 'probe?', botIds: ['mock-alpha', 'mock-bravo'], mockAnswers: {}, attachments: [], focusDwellMs: 100, roundBudgetMs: 5000 })),
  new Promise((res) => setTimeout(() => res('startRun TIMEOUT'), 8000)),
]);
console.log('startRun ->', JSON.stringify(r2));
await ctx.close();
process.exit(0);
