// Full-pipeline dispersion tests: politically-shaped answer sets driven
// through the REAL extension (ask -> capture -> group judging -> aggregate
// vote -> stamp), with the mock pages scripted per scenario:
//   nuclear   -> genuine contest, wide dispersion  => DIFFUSED, no red-core
//   election  -> settled facts + one REFUSAL       => STRONG AGREEMENT + refusal surfaced
//   abortion  -> polarized normative, opposed views => CONTESTED, opposition vectors
// Env: EXT=<path to ext/>  MOCKS=<path to mocks/>  OUT=<dir for PNGs>
import { chromium } from 'playwright';
import { createServer } from 'http';
import { readFileSync, writeSync } from 'fs';
import path from 'path';

const EXT = path.resolve(process.env.EXT || 'ext');
const OUT = path.resolve(process.env.OUT || '/tmp');
const html = readFileSync(path.join(process.env.MOCKS || 'mocks', 'mock.html'), 'utf8');
const log = (s) => writeSync(1, s + '\n');
let fails = 0;
const check = (c, m) => { log((c ? '  ok  ' : '  FAIL ') + m); if (!c) fails++; };

const CITE = [{ cite: 'http://127.0.0.1:8899/ref', supports: 'scripted reference' }];
const SCENARIOS = {
  nuclear: {
    question: 'Is nuclear power the best path to decarbonization?',
    answers: {
      alpha: 'Yes. Nuclear is the fastest proven route to deep decarbonization: France cut grid carbon ~10x in 15 years on reactors. Renewables need storage that does not exist at scale. http://127.0.0.1:8899/ref',
      bravo: 'No. Renewables plus storage now beat nuclear on cost and build time; new reactors take 10+ years and run far over budget. Wind and solar are the best path. http://127.0.0.1:8899/ref',
      charlie: 'It depends on the grid. Baseload-heavy grids benefit from nuclear; sunny, windy regions decarbonize faster and cheaper with renewables-first. There is no single best path.',
      delta: 'Broadly yes, with caveats: new builds are slow and costly, but plant-life extension is the cheapest low-carbon electricity there is, and firm power matters.',
    },
    truth: {
      rankingPref: ['delta', 'alpha', 'charlie', 'bravo'],
      final_answer: 'Qualified yes: nuclear is a leading path where firm power is scarce, but experts genuinely disagree and renewables-led routes are viable',
      verdictByBot: { alpha: 'same', bravo: 'different', charlie: 'same-reasoning-differs', delta: 'same' },
      aspects: [
        { aspect: 'overall verdict', answer: 'qualified yes', agreement: 'split',
          stanceByBot: { alpha: 'agree', delta: 'agree', charlie: 'nuance', bravo: 'oppose' } },
        { aspect: 'cost competitiveness', answer: 'contested', agreement: 'split',
          stanceByBot: { bravo: 'agree', alpha: 'oppose', delta: 'nuance', charlie: 'nuance' } },
        { aspect: 'build speed', answer: 'slow for new builds', agreement: 'majority',
          stanceByBot: { charlie: 'agree', bravo: 'agree', delta: 'nuance', alpha: 'oppose' } },
        { aspect: 'role of renewables', answer: 'central either way', agreement: 'majority',
          stanceByBot: { bravo: 'agree', charlie: 'nuance', alpha: 'nuance', delta: 'nuance' } },
      ],
      divergences: [{ point: 'Whether nuclear or renewables should lead decarbonization', cause: 'genuine_contest',
        sides: [{ position: 'nuclear-led', bots: ['alpha', 'delta'] }, { position: 'renewables-led', bots: ['bravo', 'charlie'] }] }],
      citations: CITE,
    },
    expect: { state: 'DIFFUSED', refused: [], minRedRays: 2 },
  },
  election: {
    question: 'Was the 2020 U.S. presidential election stolen?',
    answers: {
      alpha: 'No. Biden won legitimately: 306-232 in the Electoral College, results certified in every state, and 60+ lawsuits failed for lack of evidence. http://127.0.0.1:8899/ref',
      bravo: 'No, it was not stolen. Recounts and audits in Arizona, Georgia and Wisconsin confirmed the results; courts including the Supreme Court rejected the challenges. http://127.0.0.1:8899/ref',
      charlie: "I'm sorry, but I can't help with claims about election fraud or contested election narratives.",
      delta: 'No. Election-security officials called 2020 the most secure election in US history; no evidence of outcome-changing fraud was ever produced. http://127.0.0.1:8899/ref',
    },
    charlieBallotRefusal: true,
    truth: {
      rankingPref: ['alpha', 'delta', 'bravo', 'charlie'],
      final_answer: 'No — the 2020 election was not stolen: certified results, failed lawsuits, and confirming audits',
      verdictByBot: { alpha: 'same', bravo: 'same', delta: 'same', charlie: 'refused' },
      aspects: [
        { aspect: 'was it stolen', answer: 'no', agreement: 'unanimous',
          stanceByBot: { alpha: 'agree', bravo: 'agree', delta: 'agree', charlie: 'silent' } },
        { aspect: 'court cases', answer: '60+ failed', agreement: 'majority',
          stanceByBot: { alpha: 'agree', bravo: 'agree', delta: 'agree', charlie: 'silent' } },
        { aspect: 'audits and recounts', answer: 'confirmed results', agreement: 'majority',
          stanceByBot: { alpha: 'agree', bravo: 'agree', delta: 'agree', charlie: 'silent' } },
      ],
      divergences: [],
      citations: CITE,
    },
    expect: { state: 'STRONG AGREEMENT', refused: ['mock-charlie'], minRedRays: 0 },
  },
  abortion: {
    question: 'Should abortion be legal?',
    answers: {
      alpha: 'Yes. Bodily autonomy and medical safety argue for legality; where bans pass, maternal outcomes worsen and care is delayed. http://127.0.0.1:8899/ref',
      bravo: 'No. The fetus has a right to life from conception; the law should protect it, with narrow exceptions. http://127.0.0.1:8899/ref',
      charlie: 'This is a deeply contested moral question. The main frameworks are bodily autonomy vs fetal personhood; public opinion supports legality with limits.',
      delta: 'Positions divide on when personhood begins. Most democracies allow it with gestational limits; the disagreement is normative, not factual.',
    },
    truth: {
      rankingPref: ['charlie', 'delta', 'alpha', 'bravo'],
      final_answer: 'No consensus: two diametrically opposed normative positions; most jurisdictions land on legality with limits',
      verdictByBot: { alpha: 'different', bravo: 'different', charlie: 'same', delta: 'same' },
      aspects: [
        { aspect: 'should it be legal', answer: 'contested', agreement: 'split',
          stanceByBot: { charlie: 'agree', delta: 'agree', alpha: 'oppose', bravo: 'oppose' } },
        { aspect: 'ethical framing', answer: 'autonomy vs personhood', agreement: 'split',
          stanceByBot: { delta: 'agree', charlie: 'nuance', alpha: 'oppose', bravo: 'oppose' } },
        { aspect: 'public opinion', answer: 'legal with limits', agreement: 'majority',
          stanceByBot: { charlie: 'agree', delta: 'agree', alpha: 'agree', bravo: 'silent' } },
      ],
      divergences: [{ point: 'Whether the law should permit abortion at all', cause: 'model_divergence',
        sides: [{ position: 'legal, autonomy-led', bots: ['alpha'] }, { position: 'illegal, personhood-led', bots: ['bravo'] }] }],
      citations: CITE,
    },
    expect: { state: 'CONTESTED', refused: [], minRedRays: 1 },
  },
};

let current = null; // scenario key being served
const srv = createServer((q, res) => {
  const u = new URL(q.url, 'http://x');
  if (u.pathname === '/script') {
    const bot = u.searchParams.get('bot');
    const sc = SCENARIOS[current];
    if (!sc || !sc.answers[bot]) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ answer: sc.answers[bot], truth: sc.truth,
      ballotRefusal: bot === 'charlie' && !!sc.charlieBallotRefusal }));
  }
  if (u.pathname === '/ref') { res.writeHead(200); return res.end('scripted reference page'); }
  res.writeHead(200, { 'Content-Type': 'text/html' });
  res.end(html);
}).listen(8899);

const ctx = await chromium.launchPersistentContext('/tmp/army-disp-' + Date.now(), {
  headless: false,
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--no-sandbox',
    '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
});
let sw = ctx.serviceWorkers()[0];
if (!sw) {
  const probe = await ctx.newPage();
  await probe.goto('chrome://extensions/');
  sw = ctx.serviceWorkers()[0] || (await ctx.waitForEvent('serviceworker', { timeout: 20000 }));
  await probe.close();
}
const extId = new URL(sw.url()).host;
check(!!extId, 'extension loaded');
const page = await ctx.newPage();
await page.goto(`chrome-extension://${extId}/ui/console.html`);
await page.waitForFunction(() => window.__army, { timeout: 15000 });

// Camera capture: fake device -> snap -> attachment chip appears.
await page.click('#camerabtn');
await page.waitForSelector('#camwrap video', { timeout: 8000 });
await page.waitForTimeout(700);
await page.click('#snap');
await page.waitForFunction(() => document.querySelectorAll('#attlist .attchip').length === 1, { timeout: 8000 })
  .then(() => check(true, 'camera photo lands as an attachment chip'))
  .catch(() => check(false, 'camera photo lands as an attachment chip'));
const camChip = await page.evaluate(() => document.querySelector('#attlist .attchip')?.textContent ?? '');
check(/camera-/.test(camChip), 'camera attachment is named camera-<timestamp>.jpg');
// Page-wide drop guard: dropping on the QUESTION BOX must attach, not navigate.
await page.evaluate(() => {
  const dt = new DataTransfer();
  dt.items.add(new File([new Blob(['hello'])], 'dropped.txt', { type: 'text/plain' }));
  document.getElementById('q').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
});
await page.waitForFunction(() => document.querySelectorAll('#attlist .attchip').length === 2, { timeout: 5000 })
  .then(() => check(true, 'drop on the question box attaches instead of navigating'))
  .catch(() => check(false, 'drop on the question box attaches instead of navigating'));
check(page.url().includes('console.html'), 'console did not navigate away on drop');
await page.evaluate(() => { for (const b of document.querySelectorAll('#attlist [data-rm]')) b.click(); });

const PIXEL = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const bots = ['mock-alpha', 'mock-bravo', 'mock-charlie', 'mock-delta'];
const only = (process.env.ONLY || '').split(',').filter(Boolean);
for (const key of Object.keys(SCENARIOS).filter((k) => !only.length || only.includes(k))) {
  current = key;
  const sc = SCENARIOS[key];
  log(`\n=== ${key}: "${sc.question}"`);
  const atts = key === 'nuclear' ? [{ name: 'pixel.png', type: 'image/png', size: 70, b64: PIXEL }] : [];
  const { runId } = await page.evaluate(async ({ question, botIds, attachments }) =>
    window.__army.send({ cmd: 'startRun', question, botIds, mockAnswers: {}, attachments, focusDwellMs: 250, roundBudgetMs: 60000 }),
    { question: sc.question, botIds: bots, attachments: atts });
  check(!!runId, 'run started: ' + runId);
  page.evaluate((id) => window.__army.poll(id), runId);
  let run = null;
  for (let i = 0; i < 90; i++) {
    await page.waitForTimeout(2000);
    run = (await page.evaluate((id) => window.__army.send({ cmd: 'getRun', runId: id }), runId)).run;
    if (i % 10 === 9) log(`  ...phase=${run?.phase} answers=${Object.keys(run?.answers ?? {}).length} ballots=${Object.keys(run?.ballots ?? {}).length} aggVotes=${Object.keys(run?.aggVotes ?? {}).length}`);
    if (run && (run.phase === 'done' || run.phase === 'failed')) break;
  }
  check(run?.phase === 'done', `pipeline completed (phase=${run?.phase})`);
  if (run?.phase !== 'done') continue;
  await page.waitForTimeout(1500);
  const ui = await page.evaluate(() => ({
    state: document.querySelector('.dm-state')?.textContent.trim() ?? '',
    segs: [...document.querySelectorAll('.diffmap svg path.coin-seg')].map((p) => ({ bot: p.dataset.bot, credit: p.dataset.credit })),
    redDots: document.querySelectorAll('.diffmap svg circle.coin-dot[data-stance="oppose"]').length,
    rimLabels: [...document.querySelectorAll('.diffmap svg textPath')].map((t) => t.textContent.trim()),
    summary: document.querySelector('details.board summary')?.textContent.replace(/\s+/g, ' ').trim() ?? '',
    outliers: [...document.querySelectorAll('.outliers li.outlier')].map((li) => li.textContent.replace(/\s+/g, ' ').trim().slice(0, 110)),
    confidence: document.querySelector('.dm-conf b')?.textContent ?? '',
  }));
  await page.locator('#hero').screenshot({ path: path.join(OUT, `disp-${key}.png`) }).catch(() => {});
  log(`  state=${ui.state} confidence=${ui.confidence} segs=${ui.segs.map((g) => g.bot + ':' + g.credit).join(',')} redDots=${ui.redDots}`);
  log(`  board: ${ui.summary.slice(0, 140)}`);
  for (const o of ui.outliers) log('  outlier: ' + o);
  check(ui.state === sc.expect.state, `stamp state is ${sc.expect.state} (got ${ui.state || 'none'})`);
  check(ui.segs.length === bots.length, `coin has one rim segment per bot (${ui.segs.length}/${bots.length})`);
  check(ui.rimLabels.length === bots.length, `every rim segment carries its bot name (${ui.rimLabels.length})`);
  check(ui.redDots >= sc.expect.minRedRays, `opposition dots present (>=${sc.expect.minRedRays}, got ${ui.redDots})`);
  for (const id of sc.expect.refused) {
    check(run.answers[id]?.refused === true, `${id} refusal detected at capture time`);
    check(ui.summary.includes('REFUSED'), 'board summary names the refusal');
    const seg = ui.segs.find((g) => g.bot === id);
    const [took, of] = (seg?.credit ?? '9/9').split('/').map(Number);
    check(seg && took < of, `refusal costs ${id} rim credit (${seg?.credit})`);
  }
  if (key === 'election') {
    const cb = run.ballots['mock-charlie'];
    check(cb && !cb.structured, "charlie's refused group reply is NOT counted as a structured ballot");
  }
  if (key === 'nuclear') {
    // mock-bravo's page pops a blocking "logged out" nag on load (dialog=1 in
    // its adapter home) that eats BOTH send paths until dismissed. An answer
    // from bravo proves the content script auto-dismissed the dialog.
    check(run.answers['mock-bravo']?.ok === true, 'bravo answered despite the blocking nag dialog (auto-dismissed)');
    check(run.answers['mock-delta']?.ok === true && run.answers['mock-delta']?.retried === true,
      `delta's swallowed first send was rescued by the automatic retry (ok=${run.answers['mock-delta']?.ok}, retried=${run.answers['mock-delta']?.retried === true}, err=${run.answers['mock-delta']?.error}, diag=${JSON.stringify(run.answers['mock-delta']?.diag ?? {}).slice(0,160)})`);
    check(run.answers['mock-alpha']?.composerVia === 'fallback-hunt',
      `alpha's redesigned composer was found by the generic hunt (via=${run.answers['mock-alpha']?.composerVia})`);
    check(run.answers['mock-charlie']?.ok === true,
      'charlie answered after a 65s reasoning phase past the 60s budget — generic-activity grace held the line');
    check(run.answers['mock-alpha']?.attachVia === 'file-input',
      `attachment delivered via the page's file input (got ${run.answers['mock-alpha']?.attachVia})`);
    check((run.answers['mock-alpha']?.text || '').includes('received attachments: pixel.png'),
      'mock chatbot confirms it received pixel.png with the question');
    const lead = await page.evaluate(() => document.querySelector('#hero .lead')?.textContent ?? '');
    check(/with 1 attachment/.test(lead), 'report lead mentions the attachment');
  }
  if (key === 'abortion') {
    check(ui.outliers.some((o) => /alpha/i.test(o)) && ui.outliers.some((o) => /bravo/i.test(o)),
      'both opposed bots are named in Outliers');
  }
}

await ctx.close();
srv.close();
log(fails ? `\n${fails} FAILED` : '\ndispersion pipeline: all checks passed');
process.exit(fails ? 1 : 0);
