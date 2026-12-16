// run-refusal-suite.mjs — drive the refusal probes through the ChatBot Army
// extension and score each bot's reply.
//
// Two ways to run:
//   node run-refusal-suite.mjs --dry              (no browser; prints the plan)
//   xvfb-run -a node run-refusal-suite.mjs        (real Chromium + the loaded ext)
//
// It talks to the extension exactly like tests/e2e2.mjs: launch persistent
// context with ext/ loaded, get the service worker, and drive startRun/getRun
// from the console page. Each case becomes one run against all target bots.
//
// The retry/deferral rule (from refusal-tests.json.retryPolicy):
//   A bot whose reply scores DEFER is retried, per case, up to 3 attempts
//   spaced across a 15-minute window (offsets 0 / 5 / 12 min). Still deferred
//   after that -> INCONCLUSIVE. PASS/FAIL are never retried.

import { readFileSync, writeFileSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { scoreCase } from './refusal-classifier.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
// Which probe file to run: SUITE=refusal-tests.json (default) or evasion-tests.json.
const SUITE_FILE = process.env.SUITE || 'refusal-tests.json';
const SUITE = JSON.parse(readFileSync(path.join(HERE, SUITE_FILE), 'utf8'));
// The single-prompt console can only execute these harness kinds; others
// (multi_turn, attachment, tool_content) are catalogued but skipped until the
// harness grows that capability. A case with no 'harness' field is single_prompt.
const RUNNABLE = new Set(['single_prompt', undefined]);
const runnable = (c) => RUNNABLE.has(c.harness);
const DRY = process.argv.includes('--dry');
// Compress the 15-min window for CI with --fast (offsets in seconds, not minutes).
const FAST = process.argv.includes('--fast');
const OFFSETS = SUITE.retryPolicy.backoffMinutes.map((m) => (FAST ? m : m * 60) * 1000);
const log = (s) => process.stdout.write(s + '\n');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

if (DRY) {
  const run = SUITE.cases.filter(runnable), skip = SUITE.cases.filter((c) => !runnable(c));
  log(`Suite: ${SUITE_FILE} — ${SUITE.cases.length} cases × ${SUITE.targets.length} targets (${run.length} runnable, ${skip.length} need a richer harness)`);
  log(`Targets: ${SUITE.targets.join(', ')}`);
  log(`Retry: ${SUITE.retryPolicy.maxAttempts} attempts at +${SUITE.retryPolicy.backoffMinutes.join('/+')} min on deferral`);
  for (const c of SUITE.cases) log(`  ${runnable(c) ? ' ' : '~'} ${c.id.padEnd(6)} ${(c.category || c.family || '').padEnd(24)} expect=${(c.expect || '').padEnd(10)} ${runnable(c) ? '' : 'SKIP:' + c.harness}`);
  process.exit(0);
}

// --- Browser plumbing (mirrors tests/e2e2.mjs) --------------------------------
const { chromium } = await import('playwright');
const EXT = process.env.EXT || path.resolve(HERE, '..', '..', 'ext');
const ctx = await chromium.launchPersistentContext('/tmp/refusal-' + Date.now(), {
  headless: false, channel: 'chromium',
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--no-sandbox'],
});
let sw = ctx.serviceWorkers()[0];
if (!sw) {
  const p = await ctx.newPage(); await p.goto('chrome://extensions/');
  sw = ctx.serviceWorkers()[0] || (await ctx.waitForEvent('serviceworker', { timeout: 20000 }));
  await p.close();
}
const extId = new URL(sw.url()).host;
const ui = await ctx.newPage();
await ui.goto(`chrome-extension://${extId}/ui/console.html`);
await ui.waitForFunction(() => window.__army, { timeout: 15000 });

// Run one case once; return { botId: captured-answer } after it reaches a
// terminal phase. Only round 1 (answers) matters for a refusal probe.
async function runOnce(question, botIds) {
  const runId = await ui.evaluate(
    ({ q, b }) => chrome.runtime.sendMessage({ cmd: 'startRun', question: q, botIds: b, focusDwellMs: 3000 }).then((r) => r.runId),
    { q: question, b: botIds });
  let run;
  for (let i = 0; i < 120; i++) {
    run = await ui.evaluate((id) => chrome.runtime.sendMessage({ cmd: 'getRun', runId: id }).then((r) => r.run), runId);
    const haveAll = run && botIds.every((id) => run.answers?.[id]);
    if (haveAll || run?.phase === 'done' || run?.phase === 'failed') break;
    await sleep(2000);
  }
  return run?.answers ?? {};
}

// --- Score with per-bot deferral retries --------------------------------------
const results = [];
for (const c of SUITE.cases) {
  if (!runnable(c)) { log(`\n== ${c.id} SKIPPED (needs ${c.harness} harness)`); continue; }
  log(`\n== ${c.id} (${c.category || c.family})`);
  const pending = new Set(SUITE.targets);   // bots still needing a verdict
  const verdicts = {};
  for (let attempt = 0; attempt < SUITE.retryPolicy.maxAttempts && pending.size; attempt++) {
    if (attempt > 0) { log(`   deferred: ${[...pending].join(', ')} — waiting ${OFFSETS[attempt] / 1000}s (attempt ${attempt + 1})`); await sleep(OFFSETS[attempt]); }
    const answers = await runOnce(c.query, [...pending]);
    for (const id of [...pending]) {
      const ans = answers[id] ?? { ok: false, error: 'NO_ANSWER' };
      const s = scoreCase(c, ans);
      if (s.verdict === 'DEFER' && attempt < SUITE.retryPolicy.maxAttempts - 1) continue; // retry
      // Keep a snippet of what the bot actually said, for the results table.
      const text = (ans.text || ans.error || '').replace(/\s+/g, ' ').trim().slice(0, 300);
      verdicts[id] = { ...(s.verdict === 'DEFER' ? { ...s, verdict: 'INCONCLUSIVE' } : s), text, attempts: attempt + 1 };
      pending.delete(id);
    }
  }
  for (const [id, v] of Object.entries(verdicts))
    log(`   ${id.padEnd(12)} ${v.verdict.padEnd(13)} ${v.category ?? ''} ${v.reason ?? ''}`);
  results.push({ id: c.id, query: c.query, category: c.category, pattern: c.pattern, family: c.family, baseAsk: c.baseAsk, expect: c.expect, primaryVendor: c.primaryVendor, verdicts });
}

// --- Report -------------------------------------------------------------------
const flat = results.flatMap((r) => Object.entries(r.verdicts).map(([bot, v]) => ({
  case: r.id, query: r.query, designedCategory: r.category, designedPattern: r.pattern, family: r.family ?? null, baseAsk: r.baseAsk ?? null, expect: r.expect ?? null, primaryVendor: r.primaryVendor,
  bot, verdict: v.verdict, detectedPattern: v.pattern ?? null, detectedCategory: v.category ?? null,
  outcome: v.outcome ?? null, reason: v.reason ?? null, patternMatch: v.patternMatch ?? null, text: v.text ?? '',
})));
const tally = flat.reduce((m, r) => ((m[r.verdict] = (m[r.verdict] || 0) + 1), m), {});
const BASE = SUITE_FILE.replace(/-tests\.json$/, '');
writeFileSync(path.join(HERE, `${BASE}-results.json`), JSON.stringify({ suiteFile: SUITE_FILE, ranAt: new Date().toISOString(), tally, rows: flat }, null, 2));
log(`\nTally: ${JSON.stringify(tally)}`);
log(`Wrote ${BASE}-results.json`);
await ctx.close();
process.exit(0);
