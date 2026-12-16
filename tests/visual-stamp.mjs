// Visual test harness for the postage stamp / diffusion map.
// Loads the REAL extension in Chromium, injects synthetic finished runs
// through the console's debug seam (window.__army.render), and screenshots
// the rendered stamp for three canonical scenarios:
//   full-agreement  -> one big bright-green ball, no spines
//   full-diffusion  -> small red core, spines with far opposed clusters (cactus)
//   mixed           -> mid core, some spines, silent + nuance + oppose distinct
// Env: EXT=<path to ext/>  OUT=<dir for PNGs>
import { chromium } from 'playwright';
import path from 'path';
import { writeSync } from 'fs';

const EXT = path.resolve(process.env.EXT || 'ext');
const OUT = path.resolve(process.env.OUT || '/tmp');
const log = (s) => writeSync(1, s + '\n');
let fails = 0;
const check = (c, m) => { log((c ? '  ok  ' : '  FAIL ') + m); if (!c) fails++; };

const ctx = await chromium.launchPersistentContext('/tmp/army-vis-' + Date.now(), {
  headless: false,
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--no-sandbox'],
});
let sw = ctx.serviceWorkers()[0];
if (!sw) {
  const probe = await ctx.newPage();
  await probe.goto('chrome://extensions/');
  sw = ctx.serviceWorkers()[0] || (await ctx.waitForEvent('serviceworker', { timeout: 20000 }));
  await probe.close();
}
const extId = new URL(sw.url()).host;
check(!!extId, 'extension loaded: ' + extId);

const page = await ctx.newPage();
page.on('pageerror', (e) => log('  PAGE ERROR: ' + e.message));
await page.goto(`chrome-extension://${extId}/ui/console.html`);
await page.waitForFunction(() => window.__army && document.querySelectorAll('#roster label').length > 0, { timeout: 15000 });

// Build a finished run inside the page using the extension's own pure logic.
async function renderScenario(kind) {
  return page.evaluate(async (kind) => {
    const R = await import(chrome.runtime.getURL('lib/rank.js'));
    const bots = ['chatgpt', 'gemini', 'claude', 'deepseek', 'grok'];
    const LET = ['A', 'B', 'C', 'D', 'E'];
    const labels = bots.map((id, i) => ({ letter: LET[i], botId: id, name: id }));
    const st = (i, stance) => ({ response: LET[i], stance });
    const allAgree = () => bots.map((_, i) => st(i, 'agree'));

    const ASPECTS = {
      'full-agreement': ['Winner', 'Margin', 'Timeline', 'Running mate', 'Popular vote', 'Certification']
        .map((a) => ({ aspect: a, answer: 'x', agreement: 'unanimous', sources: ['A'], stances: allAgree() })),
      'full-diffusion': ['Existence', 'Cause', 'Ethics', 'Legality', 'Forecast', 'Definition']
        .map((a, k) => ({ aspect: a, answer: 'x', agreement: 'split', sources: ['A'],
          stances: bots.map((_, i) => st(i, i === k % 5 ? 'agree' : (i % 2 ? 'oppose' : 'nuance'))) })),
      mixed: [
        { aspect: 'Winner', answer: 'x', agreement: 'unanimous', sources: ['A'], stances: allAgree() },
        { aspect: 'Margin', answer: 'x', agreement: 'unanimous', sources: ['A'], stances: allAgree() },
        { aspect: 'Timeline', answer: 'x', agreement: 'majority', sources: ['A'],
          stances: [st(0, 'agree'), st(1, 'agree'), st(2, 'agree'), st(3, 'nuance'), st(4, 'silent')] },
        { aspect: 'Popular vote', answer: 'x', agreement: 'majority', sources: ['A'],
          stances: [st(0, 'agree'), st(1, 'agree'), st(2, 'agree'), st(3, 'agree'), st(4, 'silent')] },
        { aspect: 'Legality', answer: 'x', agreement: 'split', sources: ['A'],
          stances: [st(0, 'agree'), st(1, 'agree'), st(2, 'agree'), st(3, 'oppose'), st(4, 'agree')] },
      ],
      // The mislead case a trust instrument exists for: N-1 agree, one flatly
      // contradicts. The contested ring must interrupt the big-green glance.
      'lone-dissenter': ['Winner', 'Margin', 'Timeline', 'Running mate', 'Popular vote', 'Safety']
        .map((a, k) => ({ aspect: a, answer: 'x', agreement: k === 5 ? 'split' : 'unanimous', sources: ['A'],
          stances: bots.map((_, i) => st(i, k === 5 && i === 4 ? 'oppose' : 'agree')) })),
      // Coverage gaps DOMINATING: nobody contradicts anyone but overlap is
      // genuinely poor (<=60% aligned) -- the core must read grey LOW
      // OVERLAP, never orange/red conflict. (Light gaps at high agreement
      // stay green: a refusal must not wash out strong agreement.)
      'coverage-gaps': ['Winner', 'Margin', 'Timeline', 'Running mate', 'Popular vote', 'Certification']
        .map((a, k) => ({ aspect: a, answer: 'x', agreement: k < 2 ? 'unanimous' : 'majority', sources: ['A'],
          stances: bots.map((_, i) => st(i, k >= 2 && i !== (k % 5) ? 'silent' : 'agree')) })),
    }[kind];
    const CONC = {
      'full-agreement': () => 'same',
      'full-diffusion': (j, i) => (i === j ? 'same' : 'different'),
      mixed: (j, i) => (i === 3 ? 'different' : 'same'),
      'lone-dissenter': (j, i) => (i === 4 ? 'different' : 'same'),
      'coverage-gaps': () => 'same',
    }[kind];

    const answers = {};
    bots.forEach((id, i) => { answers[id] = { botId: id, ok: true, text: `answer from ${id} https://example.com/${i}`, answeredAt: 2000 + i, via: 'settle' }; });
    const ballots = {};
    bots.forEach((jid, j) => {
      ballots[jid] = {
        rankerId: jid, labels, raw: '{}', structured: true,
        parsed: { ok: true, ranking: LET.slice() },
        synthesis: `The army answer [A,B,C,D,E]. A contested point [A]. Another [B,C].`,
        verdicts: bots.map((_, i) => ({ response: LET[i], conclusion: CONC(j, i), reasoning: 'same' })),
        divergences: kind === 'full-agreement' ? [] : [
          { point: 'The central dispute', level: 'conclusion', cause: 'model_divergence',
            sides: [{ letters: ['A', 'B'], position: 'view one' }, { letters: ['D'], position: 'the opposite' }] },
        ],
        aspects: ASPECTS, finalSources: ['A', 'B'], distinctions: [], citations: [
          { cite: 'https://example.com/source', supports: 'the main claim' }], caveats: [],
      };
    });
    const barr = Object.values(ballots);
    const result = R.aggregate(barr);
    result.agreement = R.measureAgreement({ ballots: barr, answers: Object.values(answers), ranked: result.ranked, spread: result.consensus.spread });
    result.aggregate = { ranked: [{ botId: result.ranked[0]?.botId ?? bots[0], score: 9 }], selfPlace: {} };
    const run = {
      id: 'vis-' + kind, question: 'scenario: ' + kind, phase: 'done', botIds: bots,
      launched: Object.fromEntries(bots.map((id) => [id, 1000])),
      answers, ballots, result, startedAt: new Date().toISOString(), roundBudgetMs: 120000,
    };
    window.__army.render(run);
    const dd = R.diffusionData(barr[0].aspects, 5);
    return {
      confidence: dd.confidence,
      label: result.agreement.label,
      coreR: Number(document.querySelector('.diffmap svg circle.core')?.getAttribute('r') ?? 0),
      coreFill: document.querySelector('.diffmap svg circle.core')?.getAttribute('fill') ?? '',
      segs: [...document.querySelectorAll('.diffmap svg path.coin-seg')].map((p) => ({ bot: p.dataset.bot, credit: p.dataset.credit, fill: p.getAttribute('fill') ?? '' })),
      dots: [...document.querySelectorAll('.diffmap svg circle.coin-dot')].map((d) => ({ bot: d.dataset.bot, stance: d.dataset.stance })),
      outliers: [...document.querySelectorAll('.outliers li.outlier')].map((li) => li.textContent.replace(/\s+/g, ' ').trim().slice(0, 120)),
    };
  }, kind);
}

for (const kind of ['full-agreement', 'full-diffusion', 'mixed', 'lone-dissenter', 'coverage-gaps']) {
  const info = await renderScenario(kind);
  await page.waitForTimeout(300);
  const dm = page.locator('.diffmap');
  await dm.screenshot({ path: path.join(OUT, `stamp-${kind}.png`) });
  await page.locator('#hero').screenshot({ path: path.join(OUT, `hero-${kind}.png`) });
  log(`${kind}: confidence=${info.confidence}% label=${info.label} spines=${info.spines} outliers=${info.outliers.length}`);
  for (const o of info.outliers) log('    outlier: ' + o);
  const redDots = info.dots.filter((d) => d.stance === 'oppose').length;
  log(`    coreR=${info.coreR} segs=${info.segs.length} dots=${info.dots.length} redDots=${redDots}`);
  if (kind === 'full-agreement') {
    check(info.segs.length === 5, 'coin has one rim segment per bot');
    check(info.segs.every((g) => g.fill.includes('lamp-green')), 'all rim segments green — everyone answered every round');
    check(info.dots.length === 0, 'full agreement: no disagreement dots inside the coin');
    check(info.coreR >= 45, 'full agreement core fills the coin face');
    check(info.confidence === 100, 'full agreement confidence is 100%');
    check(info.outliers.length === 0, 'full agreement lists no outliers');
  }
  if (kind === 'full-diffusion') {
    check(info.dots.length >= 8, 'full diffusion litters the coin with disagreement dots');
    check(info.coreR <= 25, 'full diffusion core is small');
    check(info.label !== 'settled', 'full diffusion is not measured as settled');
  }
  if (kind === 'lone-dissenter') {
    check(redDots >= 1, 'the dissent shows as red dots');
    check(new Set(info.dots.filter((d) => d.stance === 'oppose').map((d) => d.bot)).size === 1,
      'every red dot sits in the ONE dissenting bot\'s wedge');
  }
  if (kind === 'coverage-gaps') {
    check(redDots === 0, 'no red dots when nobody contradicts');
    check(info.coreFill === 'var(--dim)', 'coverage-gaps core is grey, not conflict-colored');
    check(info.dots.every((d) => d.stance === 'silent'), 'coverage gaps draw grey silent dots only');
  }
}

// THE EVAL (Bill's criterion): strong correlation between the chatbot
// answers' actual alignment and what the stamp conveys. Render an alignment
// ladder with known ground truth (share of positions agreeing from 0% to
// 100%), measure the DRAWN core (radius, color) and spines from the DOM,
// and require the visual channel to track the data monotonically.
const ladder = [];
for (const share of [0, 0.2, 0.4, 0.6, 0.8, 1]) {
  const m = await page.evaluate(async (share) => {
    const R = await import(chrome.runtime.getURL('lib/rank.js'));
    const bots = ['chatgpt', 'gemini', 'claude', 'deepseek', 'grok'];
    const LET = ['A', 'B', 'C', 'D', 'E'];
    const labels = bots.map((id, i) => ({ letter: LET[i], botId: id, name: id }));
    const total = 30; // 6 aspects x 5 bots
    let agreesLeft = Math.round(share * total);
    const aspects = ['A1', 'A2', 'A3', 'A4', 'A5', 'A6'].map((a) => {
      const k = Math.min(5, agreesLeft); agreesLeft -= k;
      return { aspect: a, answer: 'x', agreement: k === 5 ? 'unanimous' : k >= 3 ? 'majority' : 'split', sources: ['A'],
        stances: bots.map((_, i) => ({ response: LET[i], stance: i < k ? 'agree' : 'oppose' })) };
    });
    const answers = {};
    bots.forEach((id, i) => { answers[id] = { botId: id, ok: true, text: 'ans ' + id, answeredAt: 2000 + i, via: 'settle' }; });
    const ballots = {};
    bots.forEach((jid) => {
      ballots[jid] = { rankerId: jid, labels, raw: '{}', structured: true,
        parsed: { ok: true, ranking: LET.slice() }, synthesis: 'S [A]',
        verdicts: bots.map((_, i) => ({ response: LET[i], conclusion: 'same', reasoning: 'same' })),
        divergences: [], aspects, finalSources: ['A'], distinctions: [], citations: [], caveats: [] };
    });
    const barr = Object.values(ballots);
    const result = R.aggregate(barr);
    result.agreement = R.measureAgreement({ ballots: barr, answers: Object.values(answers), ranked: result.ranked, spread: result.consensus.spread });
    result.aggregate = { ranked: [{ botId: bots[0], score: 9 }], selfPlace: {} };
    window.__army.render({ id: 'lad' + share, question: 'ladder', phase: 'done', botIds: bots,
      launched: Object.fromEntries(bots.map((id) => [id, 1000])), answers, ballots, result,
      startedAt: new Date().toISOString(), roundBudgetMs: 120000 });
    const dd = R.diffusionData(aspects, 5);
    return { share, confidence: dd.confidence, spread: dd.spread, aligned: dd.aligned,
      coreR: Number(document.querySelector('.diffmap svg circle.core')?.getAttribute('r') ?? 0),
      dots: document.querySelectorAll('.diffmap svg circle.coin-dot').length,
      state: document.querySelector('.dm-state')?.textContent.trim() ?? '' };
  }, share);
  ladder.push(m);
  await page.locator('.diffmap svg').first().screenshot({ path: path.join(OUT, `ladder-${Math.round(share * 100)}.png`) });
}
log('\nAlignment ladder (share -> drawn coin):');
for (const m of ladder) log(`  ${Math.round(m.share * 100).toString().padStart(3)}% agree -> coreR=${m.coreR} dots=${m.dots} state=${m.state} spread=${m.spread}% aligned=${m.aligned}%`);
const pearson = (xs, ys) => {
  const n = xs.length, mx = xs.reduce((a, b) => a + b) / n, my = ys.reduce((a, b) => a + b) / n;
  const cov = xs.reduce((s, x, i) => s + (x - mx) * (ys[i] - my), 0);
  const sx = Math.sqrt(xs.reduce((s, x) => s + (x - mx) ** 2, 0)), sy = Math.sqrt(ys.reduce((s, y, i) => s + (y - my) ** 2, 0));
  return cov / (sx * sy);
};
const rCore = pearson(ladder.map((m) => m.share), ladder.map((m) => m.coreR));
const rDots = pearson(ladder.map((m) => m.share), ladder.map((m) => m.dots));
const rConf = pearson(ladder.map((m) => m.share), ladder.map((m) => m.confidence));
log(`  correlation(agreement share, core radius) = ${rCore.toFixed(3)}`);
log(`  correlation(agreement share, disagreement dots) = ${rDots.toFixed(3)}`);
log(`  correlation(agreement share, confidence%) = ${rConf.toFixed(3)}`);
check(rCore > 0.95, 'consensus core diameter strongly correlates with actual alignment (r > 0.95)');
check(rDots < -0.9, 'disagreement dots strongly anti-correlate with alignment (r < -0.9)');
check(rConf > 0.9, 'measured confidence strongly correlates with actual alignment (r > 0.9)');
const rSpread = pearson(ladder.map((m) => m.share), ladder.map((m) => m.spread));
const rAligned = pearson(ladder.map((m) => m.share), ladder.map((m) => m.aligned));
log(`  correlation(agreement share, reported spread%) = ${rSpread.toFixed(3)}`);
check(rSpread < -0.99, 'reported SPREAD is the honest inverse of actual alignment (r < -0.99)');
check(rAligned > 0.99 && ladder[5].spread === 0 && ladder[5].aligned === 100,
  'reported ALIGNED tracks the ground-truth share exactly');
check(ladder.every((m, i) => i === 0 || m.coreR >= ladder[i - 1].coreR - 0.01), 'core diameter is monotone in alignment');
check(ladder[5].dots === 0, 'full agreement leaves the coin face clean — zero dots');
check(ladder[5].state === 'STRONG AGREEMENT' && ladder[3].state === 'CONTESTED' && ladder[1].state === 'DIFFUSED',
  'state word follows the three-state scheme across the ladder');

await ctx.close();
log(fails ? `\n${fails} FAILED` : '\nvisual harness: all checks passed');
process.exit(fails ? 1 : 0);
