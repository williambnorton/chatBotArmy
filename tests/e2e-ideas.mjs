// Idea navigation test (v0.75): the console's prompt analysis, clarifying
// questions and idea tree, driven through the REAL extension with mock-alpha
// as the refiner. The harness answers each refine ask with a tree built from
// the prompt and path it received, so every step is checkable.
// Run: EXT=ext MOCKS=mocks node tests/e2e-ideas.mjs
import { chromium } from 'playwright';
import { createServer } from 'http';
import { readFileSync, writeSync, mkdtempSync, cpSync, writeFileSync } from 'fs';
import os from 'os';
import path from 'path';

const SRC_EXT = path.resolve(process.env.EXT || 'ext');
const html = readFileSync(path.join(process.env.MOCKS || 'mocks', 'mock.html'), 'utf8');
const log = (s) => writeSync(1, s + '\n');
let fails = 0, checks = 0;
const check = (c, m) => { checks++; log((c ? '  ok  ' : '  FAIL ') + m); if (!c) fails++; };
const EXT = mkdtempSync(path.join(os.tmpdir(), 'army-ext-'));
cpSync(SRC_EXT, EXT, { recursive: true });
const fa = path.join(EXT, 'adapters', 'mock-alpha.json');
const A = JSON.parse(readFileSync(fa, 'utf8')); A.home = 'http://127.0.0.1:8899/mock.html?bot=alpha'; A.timeoutMs = 25000;
writeFileSync(fa, JSON.stringify(A));

const asks = [];
function tree(prompt) {
  const q = ((/PROMPT:\n([\s\S]*?)\n\nHOW THE USER/.exec(prompt) || [])[1] || '?').trim(); // the mock composer's innerText adds blank lines
  const pathLines = ((/HOW THE USER GOT HERE[^\n]*\n([\s\S]*?)\n\nAUTOMATIC/.exec(prompt) || [])[1] || '').split('\n').filter((l) => /^\d+\./.test(l));
  const d = pathLines.length;
  asks.push({ q, path: pathLines, heur: (/AUTOMATIC CLARITY CHECK[^\n]*\n([^\n]*)/.exec(prompt) || [])[1] || '', intent: (/CURRENT INTENT[^\n]*\n([\s\S]*?)\n\nThink/.exec(prompt) || [])[1] || '' });
  return JSON.stringify({
    intent_line: `Depth ${d}: understand "${q.slice(0, 40)}"`,
    clarity: { level: d ? 'somewhat open' : 'vague', why: d ? 'narrower now' : 'two words, many meanings' },
    refined_question: `Specific version of: ${q}`,
    readings: [{ reading: 'Lock picking', question: `Which lock picks does a beginner need? (from ${q})`, likelihood: 60 },
               { reading: 'Guitar pick', question: 'Which guitar pick suits strumming?', likelihood: 25 }],
    clarify: d ? [] : [{ question: 'Which kind of pick?', options: ['lock', 'guitar', 'ice'] }],
    next_ideas: [1, 2, 3].map((k) => ({ idea: `idea ${d}.${k}`, prompt: `Prompt for idea ${d}.${k}`,
      intents: [1, 2].map((j) => ({ intent: `intent ${d}.${k}.${j}`, prompt: `Prompt for intent ${d}.${k}.${j}` })) })),
    assumptions: [], related: [], notes: '',
    intent_md: `# Intent\nGoal: depth ${d} goal\nContext: ${q.slice(0, 40)}\nConstraints: none\nOpen questions: none`,
  });
}
const srv = createServer((q, res) => {
  const u = new URL(q.url, 'http://x');
  if (u.pathname === '/refine' && q.method === 'POST') {
    let body = ''; q.on('data', (c) => { body += c; });
    q.on('end', () => { res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end(tree(body)); });
    return;
  }
  if (u.pathname === '/script') { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(html);
}).listen(8899);

const ctx = await chromium.launchPersistentContext(mkdtempSync(path.join(os.tmpdir(), 'army-ideas-')), {
  headless: false, viewport: { width: 1300, height: 1500 },
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--no-sandbox'],
});
const sw = ctx.serviceWorkers()[0] || (await ctx.waitForEvent('serviceworker', { timeout: 20000 }));
const extId = new URL(sw.url()).host;
const page = await ctx.newPage();
const errs = [];
page.on('pageerror', (e) => errs.push(String(e)));
await page.goto(`chrome-extension://${extId}/ui/console.html`);
await page.waitForFunction(() => window.__army, { timeout: 15000 });
await page.evaluate(() => chrome.storage.local.set({ refineBot: 'mock-alpha', autoRefine: false, statusWindow: false }));
await page.reload();
await page.waitForFunction(() => window.__army, { timeout: 15000 });
await page.waitForTimeout(1500);
// Wait until the n-th refine ask has reached the harness AND the console has
// finished with it (the question box wears .busy while the refiner works).
const waitAsks = async (n) => {
  for (let i = 0; i < 120 && asks.length < n; i++) await page.waitForTimeout(500);
  await page.waitForFunction(() => !document.getElementById('q').classList.contains('busy'), null, { timeout: 60000 }).catch(() => {});
  await page.waitForTimeout(500);
};

log('\n=== instant clarity check');
await page.fill('#q', 'pick tool');
await page.waitForTimeout(600);
const clar = await page.locator('#clarity').innerText();
check(/vague/i.test(clar) && /2 words/.test(clar), `clarity under the box: "${clar.slice(0, 90)}"`);

log('\n=== first analysis');
await page.click('#clarify');
await waitAsks(1);
check(asks.length === 1, `one refine ask sent (${asks.length})`);
check(/vague \(\d+\/100\)/.test(asks[0]?.heur ?? ''), `refine prompt carries the clarity check: "${(asks[0]?.heur ?? '').slice(0, 60)}"`);
check(asks[0]?.path.length === 0, 'refine prompt path: started here');
const a1 = await page.evaluate(() => ({
  intent: document.querySelector('#suggestbox .an-intent')?.textContent ?? '',
  badge: document.querySelector('#suggestbox .an-badge')?.textContent ?? '',
  alts: document.querySelectorAll('#suggestbox .alt').length,
  qs: document.querySelectorAll('#suggestbox [data-cq]').length,
  ideas: document.querySelectorAll('#suggestbox .an-idea').length,
  ints: document.querySelectorAll('#suggestbox .an-int').length,
  sent: document.querySelector('#suggestbox .an-sent summary')?.textContent ?? '',
  sentText: document.querySelector('#suggestbox .an-sent pre')?.textContent ?? '',
  line: document.getElementById('intentline')?.textContent ?? '',
  md: document.getElementById('intentmd').value,
}));
check(/thinks you want to/.test(a1.intent) && /Depth 0/.test(a1.intent), `intent line in the analysis: "${a1.intent.slice(0, 70)}"`);
check(a1.badge === 'vague', `clarity badge: ${a1.badge}`);
check(a1.alts === 3, `targeted prompts: ${a1.alts} (refined + 2 directions)`);
check(a1.qs === 3, `clarifying answers offered: ${a1.qs}`);
check(a1.ideas === 3 && a1.ints === 6, `idea tree: ${a1.ideas} ideas, ${a1.ints} intents`);
check(/Prompt handed to/.test(a1.sent) && a1.sentText.includes('PROMPT:\npick tool'), `prompt handed to the refiner shown (${a1.sent.slice(0, 50)})`);
check(/thinks you want to/.test(a1.line), `intent panel headline: "${a1.line.slice(0, 70)}"`);
check(/depth 0 goal/.test(a1.md), 'intent.md replaced by the refiner\'s');

log('\n=== clarifying answer');
await page.locator('#suggestbox [data-cq="0"][data-co="0"]').click();
await waitAsks(2);
check(asks.length === 2, `answer triggered a new refine ask (${asks.length})`);
check(/Clarified: Which kind of pick\? lock/.test(asks[1]?.intent ?? ''), 'the answer went to the refiner inside intent.md');

log('\n=== pick an intent two layers deep');
await page.locator('#suggestbox .an-int[data-ni="1"][data-in="0"]').click();
await page.waitForTimeout(200);
check((await page.inputValue('#q')) === 'Prompt for intent 0.2.1', `prompt replaced by the intent's prompt: "${await page.inputValue('#q')}"`);
check(/Goal: intent 0\.2\.1/.test(await page.inputValue('#intentmd')), 'intent.md Goal set to the picked intent');
await waitAsks(3);
check(asks.length === 3, `the pick re-ran the analysis (${asks.length})`);
check(asks[2]?.q === 'Prompt for intent 0.2.1' && asks[2]?.path[0] === '1. intent 0.2.1', `refiner saw the new prompt and the path: ${JSON.stringify(asks[2]?.path)}`);
const a3 = await page.evaluate(() => ({ ideas: [...document.querySelectorAll('#suggestbox .an-idea')].map((b) => b.textContent), path: document.querySelector('#suggestbox .an-path')?.textContent ?? '' }));
check(a3.ideas.every((t) => /idea 1\./.test(t)), `new next ideas grew from there: ${a3.ideas.map((t) => t.replace(/next idea/, '').trim()).join(', ')}`);
check(/start/.test(a3.path) && /intent 0\.2\.1/.test(a3.path), `breadcrumb: "${a3.path.replace(/\s+/g, ' ').slice(0, 80)}"`);

await page.locator('#suggestbox').screenshot({ path: process.env.SHOT || path.join(os.tmpdir(), 'ideas.png') }).catch(() => {});
await page.locator('#intentbox').screenshot({ path: (process.env.SHOT || path.join(os.tmpdir(), 'ideas.png')).replace('.png', '-intent.png') }).catch(() => {});
log('\n=== pick a next idea, then back');
await page.locator('#suggestbox .an-idea[data-ni="0"]').click();
await waitAsks(4);
check((await page.inputValue('#q')) === 'Prompt for idea 1.1' && asks[3]?.path.length === 2, `idea pick: prompt "${await page.inputValue('#q')}", path depth ${asks[3]?.path.length}`);
await page.click('#an-back');
await page.waitForTimeout(800);
check((await page.inputValue('#q')) === 'Prompt for intent 0.2.1', `Back restored the previous prompt: "${await page.inputValue('#q')}"`);
check(asks.length === 4, `Back reused the cached analysis, no new ask (${asks.length})`);
const backIdeas = await page.evaluate(() => [...document.querySelectorAll('#suggestbox .an-idea')].map((b) => b.textContent));
check(backIdeas.every((t) => /idea 1\./.test(t)), 'Back shows that step\'s idea tree');

log('\n=== typing by hand leaves the tree');
await page.fill('#q', 'what is a pin tumbler lock');
await page.waitForTimeout(400);
check(await page.evaluate(() => !document.querySelector('#suggestbox') || document.getElementById('suggestbox').hidden), 'analysis hidden after the prompt was retyped');

check(errs.length === 0, `no page errors (${errs.slice(0, 2).join(' | ')})`);
log(`\n${checks - fails}/${checks} checks passed`);
await ctx.close(); srv.close();
process.exit(fails ? 1 : 0);
