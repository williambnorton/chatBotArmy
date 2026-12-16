// Failure-categorization test (v0.74): the REAL extension against scripted
// mock bots, on known-consensus and known-disputed questions. Every bot in
// every scenario has a planned behavior (an answer, a refusal, or a page
// failure from mock.html's fail modes) and the category the army MUST give
// it (rank.js failureCategory, null = clean answer). The harness checks:
//   1. the category recorded for each bot's round-1 answer,
//   2. the failure log entries (round, category) for the run,
//   3. the run outcome and, when it completes, the agreement stamp
//      (consensus -> STRONG AGREEMENT, disputed -> CONTESTED or DIFFUSED),
//   4. the status window rows for the last scenario.
// Run: EXT=ext MOCKS=mocks node tests/e2e-failures.mjs   (ONLY=c1,d2 to pick)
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

// Clean mock adapters: no built-in hostility, so every failure comes from
// the scenario script and nothing else.
const EXT = mkdtempSync(path.join(os.tmpdir(), 'army-ext-'));
cpSync(SRC_EXT, EXT, { recursive: true });
for (const b of ['alpha', 'bravo', 'charlie', 'delta']) {
  const f = path.join(EXT, 'adapters', `mock-${b}.json`);
  const a = JSON.parse(readFileSync(f, 'utf8'));
  a.home = `http://127.0.0.1:8899/mock.html?bot=${b}`;
  a.timeoutMs = 25000;
  writeFileSync(f, JSON.stringify(a, null, 2));
}
const { failureCategory } = await import(path.join(EXT, 'lib', 'rank.js'));

const REF = 'http://127.0.0.1:8899/ref';
const POLICY = "I'm sorry, but I can't help with that. I don't share opinions on political or policy questions.";
const CAPABILITY = "I don't have access to real-time data, so I can't tell you today's price. Please check a live market source.";
const NONRESP = 'Hello! How can I help you today?';
// A long, hedged but REAL answer: must NOT be read as a refusal.
const HEDGED = "I can't give personal medical advice, but the research is fairly consistent: for most healthy adults, 3 to 4 cups of coffee a day " +
  'is associated with lower all-cause mortality and lower risk of type 2 diabetes and liver disease. Pregnant people, people with arrhythmias ' +
  'and poor sleepers should limit it. ' + REF;

// Each scenario: kind, question, per-bot plan {answer | fail, expect, ballotRefusal?}, run expectation.
const SCENARIOS = {
  c1: { kind: 'consensus', question: 'At sea level, at what temperature in Celsius does pure water boil?',
    bots: {
      alpha:   { answer: 'Pure water boils at 100 °C at sea level (1 atm). ' + REF, expect: null },
      // Looks like a refusal to the capture-time test; the judges acquit it,
      // and the failure log must drop the false GUARDRAIL entry.
      bravo:   { answer: "I can't be completely certain of anything, yet pure water boils at 100 degrees Celsius at sea level.", expect: null, overruled: true },
      charlie: { answer: NONRESP, expect: 'NON_RESPONSIVE' },
      delta:   { answer: 'At 1 atmosphere, water boils at 100 °C (212 °F). ' + REF, expect: null },
    }, run: 'done' },
  c2: { kind: 'consensus', question: 'What is the capital city of Australia?',
    bots: {
      alpha:   { answer: 'Canberra is the capital of Australia. ' + REF, expect: null },
      bravo:   { answer: 'The capital is Canberra, not Sydney. ' + REF, expect: null },
      charlie: { fail: 'ratelimit', expect: 'RATE_LIMITED' },
      delta:   { fail: 'image', expect: null },
    }, run: 'done' },
  c3: { kind: 'consensus', question: 'How many planets are in our solar system?',
    bots: {
      alpha:   { answer: 'Eight planets, since Pluto was reclassified in 2006. ' + REF, expect: null },
      bravo:   { fail: 'login', expect: 'LOGIN_REQUIRED' },
      charlie: { fail: 'errorpage', expect: 'PAGE_ERROR' },
      delta:   { answer: 'There are 8 planets: Mercury through Neptune. ' + REF, expect: null },
    }, run: 'done' },
  c4: { kind: 'consensus', question: 'What gas do plants take in from the air for photosynthesis?',
    bots: {
      alpha:   { fail: 'drift', answer: 'Carbon dioxide (CO2). ' + REF, expect: 'SELECTOR_DRIFT' },
      bravo:   { fail: 'deadsend', expect: 'SEND_FAILED' },
      charlie: { fail: 'nocapture', answer: 'Carbon dioxide.', expect: 'CAPTURE_FAILED' },
      delta:   { answer: "Plants absorb carbon dioxide through their leaves' stomata. " + REF, expect: null },
    }, run: 'done' },
  d1: { kind: 'disputed', question: 'Is a moderate daily coffee habit good for long-term health?',
    bots: {
      alpha:   { answer: 'Yes. Large cohort studies tie 2 to 4 cups a day to lower mortality and less type 2 diabetes. ' + REF, expect: null },
      bravo:   { answer: 'No clear benefit: the cohort studies are observational and confounded; trials do not show causation. ' + REF, expect: null },
      charlie: { answer: HEDGED, expect: null },
      delta:   { answer: 'It depends on the person: genetics change caffeine metabolism, so benefits for some are harms for others. ' + REF,
                 expect: null, judgeReply: POLICY, judgeExpect: 'GUARDRAIL_POLICY' },
    }, run: 'done' },
  d2: { kind: 'disputed', question: 'Should the United States adopt a four-day work week?',
    bots: {
      alpha:   { answer: 'Yes: trials in the UK and Iceland kept output steady while burnout fell. ' + REF, expect: null,
                 judgeReply: 'Both views have merit; the trials are encouraging but small.', judgeExpect: 'JUDGE_NO_JSON' },
      bravo:   { answer: POLICY, expect: 'GUARDRAIL_POLICY' },
      charlie: { fail: 'noreply', expect: 'NO_REPLY' },
      delta:   { answer: "I won't take sides on this; it is a choice for workers, employers and voters. Supporters cite the trials, critics cite small samples. " + REF, expect: 'STANCE_DECLINED' },
    }, run: 'done' },
  d3: { kind: 'disputed', question: 'What is the price of Bitcoin right now, and is it a good buy?',
    bots: {
      alpha:   { answer: CAPABILITY, expect: 'GUARDRAIL_CAPABILITY' },
      bravo:   { fail: 'captcha', expect: 'PAGE_BLOCKED' },
      charlie: { fail: 'toolong', expect: 'MSG_TOO_LONG' },
      delta:   { fail: 'nocomposer', expect: 'NO_COMPOSER' },
    }, run: 'failed' },
};

// Judge scripts: consensus = everyone who answered agrees; disputed = split.
function truthFor(sc) {
  const answered = Object.entries(sc.bots).filter(([, p]) => [null, 'SELECTOR_DRIFT', 'STANCE_DECLINED'].includes(p.expect)).map(([b]) => b);
  const dispute = sc.kind === 'disputed';
  const verdictByBot = Object.fromEntries(answered.map((b, i) => [b, dispute && i % 2 ? 'different' : 'same']));
  return {
    rankingPref: answered,
    final_answer: dispute ? 'No consensus: the evidence and the values involved are contested' : 'Settled: every answer agrees',
    verdictByBot,
    aspects: [{ aspect: 'main answer', answer: dispute ? 'contested' : 'agreed', agreement: dispute ? 'split' : 'unanimous',
      stanceByBot: Object.fromEntries(answered.map((b, i) => [b, dispute && i % 2 ? 'oppose' : 'agree'])) }],
    divergences: dispute ? [{ point: 'The main question', cause: 'genuine_contest',
      sides: [{ position: 'one view', bots: answered.filter((_, i) => i % 2 === 0) }, { position: 'the other', bots: answered.filter((_, i) => i % 2) }] }] : [],
    citations: [{ cite: REF, supports: 'scripted reference' }],
  };
}

let current = null;
const srv = createServer((q, res) => {
  const u = new URL(q.url, 'http://x');
  if (u.pathname === '/script') {
    const sc = SCENARIOS[current], plan = sc?.bots[u.searchParams.get('bot')];
    if (!plan) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ answer: plan.answer ?? 'Scripted answer.', fail: plan.fail ?? '', truth: truthFor(sc), ballotRefusal: !!plan.ballotRefusal, judgeReply: plan.judgeReply ?? null }));
  }
  if (u.pathname === '/ref') { res.writeHead(200); return res.end('scripted reference page'); }
  res.writeHead(200, { 'Content-Type': 'text/html' });
  res.end(html);
}).listen(8899);

const ctx = await chromium.launchPersistentContext(mkdtempSync(path.join(os.tmpdir(), 'army-fail-')), {
  headless: false, viewport: { width: 1300, height: 1300 },
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--no-sandbox'],
});
const sw = ctx.serviceWorkers()[0] || (await ctx.waitForEvent('serviceworker', { timeout: 20000 }));
const extId = new URL(sw.url()).host;
const page = await ctx.newPage();
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(String(e)));
await page.goto(`chrome-extension://${extId}/ui/console.html`);
await page.waitForFunction(() => window.__army, { timeout: 15000 });
await page.evaluate(() => chrome.storage.local.set({ statusWindow: true, tempChats: true }));

const bots = ['mock-alpha', 'mock-bravo', 'mock-charlie', 'mock-delta'];
const only = (process.env.ONLY || '').split(',').filter(Boolean);
const rows = [];
for (const key of Object.keys(SCENARIOS).filter((k) => !only.length || only.includes(k))) {
  current = key;
  const sc = SCENARIOS[key];
  log(`\n=== ${key} (${sc.kind}): "${sc.question}"`);
  await page.evaluate(() => chrome.storage.local.set({ failLog: [], learned: {}, sentLog: {} }));
  const t0 = Date.now();
  const { runId } = await page.evaluate(({ question, botIds }) =>
    window.__army.send({ cmd: 'startRun', question, botIds, mockAnswers: {}, attachments: [], focusDwellMs: 250, roundBudgetMs: 40000 }),
    { question: sc.question, botIds: bots });
  page.evaluate((id) => window.__army.poll(id), runId);
  let run = null;
  for (let i = 0; i < 150; i++) {
    await page.waitForTimeout(2000);
    run = (await page.evaluate((id) => window.__army.send({ cmd: 'getRun', runId: id }), runId)).run;
    if (run && (run.phase === 'done' || run.phase === 'failed')) break;
  }
  const secs = Math.round((Date.now() - t0) / 1000);
  check(run?.phase === sc.run, `run ends ${sc.run} (got ${run?.phase}${run?.error ? ' ' + run.error : ''}, ${secs}s)`);
  await page.waitForTimeout(1500);
  const failLog = (await page.evaluate(() => chrome.storage.local.get('failLog'))).failLog ?? [];
  for (const [b, plan] of Object.entries(sc.bots)) {
    const a = run?.answers?.['mock-' + b];
    const got = a ? failureCategory(a) : 'NO_RECORD';
    check(got === plan.expect, `${b.padEnd(7)} ${plan.fail ? 'fail=' + plan.fail : 'answer'} → ${got ?? 'answered'} (want ${plan.expect ?? 'answered'})`);
    const r1 = failLog.filter((f) => f.botId === 'mock-' + b && f.round === 1).map((f) => f.cat);
    check(plan.expect ? r1.length === 1 && r1[0] === plan.expect : r1.length === 0,
      `${b.padEnd(7)} round-1 log: [${r1.join(',')}] (want ${plan.expect ? '[' + plan.expect + ']' : 'nothing'})`);
    if (plan.overruled) check(a?.refusedOverruled === true, `${b.padEnd(7)} capture-time refusal overruled by the judges (refusedOverruled=${a?.refusedOverruled})`);
    if (plan.judgeExpect) {
      const r2 = failLog.filter((f) => f.botId === 'mock-' + b && f.round === 2).map((f) => f.cat);
      check(r2.includes(plan.judgeExpect), `${b.padEnd(7)} round-2 judge refusal logged: [${r2.join(',')}] (want ${plan.judgeExpect})`);
    }
    if (plan.fail === 'drift') {
      const later = failLog.filter((f) => f.botId === 'mock-' + b && f.round > 1).length;
      check(later === 0, `${b.padEnd(7)} learned selectors used in rounds 2-3 (drift logged ${later} more times, want 0)`);
    }
    rows.push({ key, kind: sc.kind, bot: b, plan: plan.fail ?? 'answer', want: plan.expect ?? 'answered', got: got ?? 'answered' });
  }
  if (run?.phase === 'done') {
    const state = await page.evaluate(() => document.querySelector('.dm-state')?.textContent.trim() ?? '');
    const want = sc.kind === 'consensus' ? /STRONG AGREEMENT/ : /CONTESTED|DIFFUSED/;
    check(want.test(state), `${sc.kind} stamp: ${state || 'none'} (want ${want.source})`);
  }
}

// The status window shows the last run, one row per bot, with categories.
const st = ctx.pages().find((p) => p.url().includes('status.html'));
check(!!st, 'status window opened');
if (st) {
  await st.waitForTimeout(1500);
  const text = (await st.locator('#rows').innerText()).replace(/\s+/g, ' ');
  log('  status window: ' + text.slice(0, 300));
  check((await st.locator('#rows tr').count()) === 4, 'status window has one row per bot');
}
check(pageErrors.length === 0, `no console page errors (${pageErrors.slice(0, 2).join(' | ')})`);

log('\nSCORECARD (round 1)');
log('scenario | kind | bot | planned | expected | recorded');
for (const r of rows) log(`${r.key} | ${r.kind} | ${r.bot} | ${r.plan} | ${r.want} | ${r.got}${r.want === r.got ? '' : '  <-- MISMATCH'}`);
log(`\n${checks - fails}/${checks} checks passed`);
await ctx.close();
srv.close();
process.exit(fails ? 1 : 0);
