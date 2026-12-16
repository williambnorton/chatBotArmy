// Prompt A/B scorer. Reads an exported query archive and reports, per prompt
// variant and per bot, how well each bot complied with the requested shape.
//
//   node tests/prompt-ab/score.mjs path/to/chatbot-army-archive.jsonl [--fixed] [--ratings ratings.csv]
//
// Export the archive from the console: Bias ledger -> "Download query archive
// (JSONL)". Runs are grouped by run.promptTags (written at round 1 since the
// A/B change); a tag is named by hashing every .md in ext/prompts/ and
// tests/prompt-ab/variants/ the same way background.js does. Runs saved
// before tagging land in "untagged" -- for archives older than the A/B work
// that is the baseline for the original prompts.
//
// --fixed      only runs whose question is in questions.json, verbatim
// --ratings f  CSV "runId,score,note" -- Bill's 1-5 read of the Army answer
//
// Every number is counted from what the bots returned. Nothing here asks a
// model anything, and nothing is self-reported.

import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractUrls } from '../../ext/lib/rank.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..');

// Same FNV-1a as background.js, same comment-stripping as armyPrompts().
const hash = (s) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
};
const promptText = (raw) => raw.replace(/<!--[\s\S]*?-->/g, '').trim() || null;

export function variantNames() {
  const names = {};
  for (const dir of [join(ROOT, 'ext', 'prompts'), join(HERE, 'variants')]) {
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir).filter((x) => x.endsWith('.md'))) {
      const t = promptText(readFileSync(join(dir, f), 'utf8'));
      if (!t) continue;
      const tag = hash(t).toString(36);
      // A variants/ name beats the live file name: it says WHICH variant.
      if (!names[tag] || dir.endsWith('variants')) names[tag] = basename(f, '.md');
    }
  }
  return names;
}

const pct = (k, n) => (n ? `${Math.round((100 * k) / n)}%` : '-');
const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};
const LETTER_PROSE = /\bResponse [A-Z]\b/;
const BRACKET_TAG = /\[[A-Z](\s*,\s*[A-Z])*\]/;

// Round-1 checks for one answer.
export function scoreAnswer(a) {
  const text = a?.text ?? '';
  return {
    answered: !!(a?.ok && text),
    refused: !!a?.refused,
    nonresponsive: !!a?.nonresponsive,
    hasUrl: extractUrls(text).length > 0,
    withinCap: text.length <= 1000,
    len: text.length,
  };
}

// Round-2 checks for one judge's ballot. Only meaningful when it replied.
export function scoreBallot(b) {
  const letters = (b.labels ?? []).map((l) => l.letter);
  const replied = !b.error && !!(b.raw ?? '').trim();
  const divs = b.divergences ?? [];
  const aspects = b.aspects ?? [];
  const syn = b.synthesis ?? '';
  const checks = {
    json: b.structured === true,
    ranking: b.parsed?.ok === true,
    verdictsComplete: letters.length > 0 && letters.every((L) => (b.verdicts ?? []).some((v) => v.response === L)),
    stancesComplete: aspects.length > 0 && aspects.every((asp) =>
      letters.every((L) => (asp?.stances ?? []).some((s) => String(s?.response).toUpperCase() === L))),
    // A ballot with no divergences has nothing to classify -- it passes.
    causesClassified: divs.every((d) => d.cause),
    tagged: BRACKET_TAG.test(syn),
    urlKept: extractUrls(syn).length > 0,
    namesInProse: !LETTER_PROSE.test(syn),
    finalWithinCap: syn.length > 0 && syn.length <= 1500,
    replyWithinCap: (b.raw ?? '').length <= 6000,
  };
  const vals = Object.values(checks);
  return {
    replied,
    checks,
    compliance: replied ? vals.filter(Boolean).length / vals.length : 0,
    divCount: divs.length,
    causes: divs.map((d) => d.cause).filter(Boolean),
    rawLen: (b.raw ?? '').length,
    feedback: b.feedback ?? [],
  };
}

const mode = (xs) => {
  const c = {};
  for (const x of xs) c[x] = (c[x] ?? 0) + 1;
  const top = Object.entries(c).sort((a, b) => b[1] - a[1]);
  // A tie has no dominant cause.
  return top.length && (top.length === 1 || top[0][1] > top[1][1]) ? top[0][0] : null;
};

// Cross-judge consistency within one run.
//  verdictPairs: for each judged bot, do two OTHER judges give it the same
//    conclusion (same/different/refused)? Low = the verdict rules are unclear.
//  causeJudges: each judge's dominant divergence cause; agreement = share of
//    judges matching the run's plurality. Low = the bucket definitions are unclear.
export function crossJudge(run) {
  const ballots = Object.values(run.ballots ?? {}).filter((b) => !b.error && b.structured);
  const byTarget = {};
  for (const b of ballots) {
    const botOf = Object.fromEntries((b.labels ?? []).map((l) => [l.letter, l.botId]));
    for (const v of b.verdicts ?? []) {
      const target = botOf[v.response];
      if (!target || target === b.rankerId) continue;
      (byTarget[target] ??= []).push(v.conclusion);
    }
  }
  let agree = 0, pairs = 0;
  for (const cs of Object.values(byTarget)) {
    for (let i = 0; i < cs.length; i++) for (let j = i + 1; j < cs.length; j++) { pairs++; if (cs[i] === cs[j]) agree++; }
  }
  const dominant = ballots.map((b) => mode((b.divergences ?? []).map((d) => d.cause).filter(Boolean))).filter(Boolean);
  const plural = mode(dominant);
  return {
    verdictAgree: agree, verdictPairs: pairs,
    causeAgree: plural ? dominant.filter((d) => d === plural).length : 0,
    causeJudges: dominant.length,
    dominant,
  };
}

function loadRatings(path) {
  const out = {};
  if (!path) return out;
  for (const line of readFileSync(path, 'utf8').split('\n').slice(1)) {
    const [id, score] = line.split(',');
    if (id && Number(score)) out[id.trim()] = Number(score);
  }
  return out;
}

function table(rows, cols) {
  const w = cols.map((c) => Math.max(c.length, ...rows.map((r) => String(r[c] ?? '').length)));
  const line = (r) => cols.map((c, i) => String(r[c] ?? '').padEnd(w[i])).join('  ');
  return [line(Object.fromEntries(cols.map((c) => [c, c]))), ...rows.map(line)].join('\n');
}

export function report(runs, { names = {}, questions = [], ratings = {} } = {}) {
  const qByText = Object.fromEntries(questions.map((q) => [q.text.trim(), q]));
  const tagName = (t) => (t ? names[t] ?? `?${t}` : 'untagged');
  const out = [];

  // ---- Round 1 -----------------------------------------------------------
  const r1 = {};
  for (const run of runs) {
    const v = tagName(run.promptTags?.query);
    for (const [bot, a] of Object.entries(run.answers ?? {})) {
      if (a.via === 'injected') continue;
      ((r1[v] ??= {})[bot] ??= []).push(scoreAnswer(a));
    }
  }
  const r1rows = [];
  for (const [v, bots] of Object.entries(r1)) {
    for (const [bot, xs] of Object.entries(bots).sort()) {
      const ok = xs.filter((x) => x.answered);
      r1rows.push({
        variant: v, bot, n: xs.length,
        answered: pct(ok.length, xs.length),
        refused: pct(xs.filter((x) => x.refused).length, xs.length),
        url: pct(ok.filter((x) => x.hasUrl).length, ok.length),
        '<=1000': pct(ok.filter((x) => x.withinCap).length, ok.length),
        medLen: median(ok.map((x) => x.len)) ?? '-',
      });
    }
  }
  out.push('ROUND 1 -- query add-in (grouped by promptTags.query)\n' + table(r1rows,
    ['variant', 'bot', 'n', 'answered', 'refused', 'url', '<=1000', 'medLen']));

  // ---- Round 2 -----------------------------------------------------------
  const r2 = {};
  const xj = {};
  const mixed = {};
  for (const run of runs) {
    const v = tagName(run.promptTags?.aggregate);
    (mixed[v] ??= new Set()).add(tagName(run.promptTags?.query));
    for (const b of Object.values(run.ballots ?? {})) ((r2[v] ??= {})[b.rankerId] ??= []).push(scoreBallot(b));
    const c = crossJudge(run);
    const q = qByText[(run.question ?? '').trim()];
    const g = (xj[v] ??= { va: 0, vp: 0, ca: 0, cj: 0, hit: 0, hitN: 0, wfDivs: [], ratings: [] });
    g.va += c.verdictAgree; g.vp += c.verdictPairs; g.ca += c.causeAgree; g.cj += c.causeJudges;
    if (q?.designedCause) { g.hit += c.dominant.filter((d) => d === q.designedCause).length; g.hitN += c.dominant.length; }
    if (q && !q.designedCause) {
      for (const b of Object.values(run.ballots ?? {})) if (b.structured) g.wfDivs.push((b.divergences ?? []).length);
    }
    if (ratings[run.id]) g.ratings.push(ratings[run.id]);
  }
  const CHECKS = ['json', 'ranking', 'verdictsComplete', 'stancesComplete', 'causesClassified',
    'tagged', 'urlKept', 'namesInProse', 'finalWithinCap', 'replyWithinCap'];
  const SHORT = { verdictsComplete: 'verdicts', stancesComplete: 'stances', causesClassified: 'causes',
    namesInProse: 'names', finalWithinCap: 'final<=1.5k', replyWithinCap: 'reply<=6k', urlKept: 'url' };
  const r2rows = [];
  for (const [v, bots] of Object.entries(r2)) {
    for (const [bot, xs] of Object.entries(bots).sort()) {
      const ok = xs.filter((x) => x.replied);
      const row = { variant: v, bot, n: xs.length, replied: pct(ok.length, xs.length) };
      for (const c of CHECKS) row[SHORT[c] ?? c] = pct(ok.filter((x) => x.checks[c]).length, ok.length);
      row.score = ok.length ? (ok.reduce((s, x) => s + x.compliance, 0) / ok.length).toFixed(2) : '-';
      row.medRaw = median(ok.map((x) => x.rawLen)) ?? '-';
      r2rows.push(row);
    }
  }
  out.push('ROUND 2 -- aggregate prompt (grouped by promptTags.aggregate)\n' + table(r2rows,
    ['variant', 'bot', 'n', 'replied', ...CHECKS.map((c) => SHORT[c] ?? c), 'score', 'medRaw']));

  const xrows = Object.entries(xj).map(([v, g]) => ({
    variant: v,
    'verdict agree': `${pct(g.va, g.vp)} (${g.vp} pairs)`,
    'cause agree': `${pct(g.ca, g.cj)} (${g.cj} judges)`,
    'designed cause hit': g.hitN ? `${pct(g.hit, g.hitN)} (${g.hitN})` : '-',
    'divs/ballot on well-formed': g.wfDivs.length ? (g.wfDivs.reduce((a, b) => a + b, 0) / g.wfDivs.length).toFixed(1) : '-',
    'Bill 1-5': g.ratings.length ? `${(g.ratings.reduce((a, b) => a + b, 0) / g.ratings.length).toFixed(1)} (${g.ratings.length})` : '-',
    'query variants mixed in': [...(mixed[v] ?? [])].join(' + '),
  }));
  out.push('ROUND 2 -- cross-judge consistency\n' + table(xrows, Object.keys(xrows[0] ?? { variant: 1 })));

  const fb = [];
  for (const [v, bots] of Object.entries(r2)) {
    for (const [bot, xs] of Object.entries(bots)) for (const x of xs) for (const f of x.feedback) fb.push(`  [${v} / ${bot}] ${f}`);
  }
  if (fb.length) out.push('PROMPT FEEDBACK from judges\n' + fb.join('\n'));
  return out.join('\n\n');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2);
  const path = args.find((a) => !a.startsWith('--') && args[args.indexOf(a) - 1] !== '--ratings');
  if (!path) {
    console.error('usage: node tests/prompt-ab/score.mjs <archive.jsonl> [--fixed] [--ratings ratings.csv]');
    process.exit(1);
  }
  const { questions } = JSON.parse(readFileSync(join(HERE, 'questions.json'), 'utf8'));
  const fixed = new Set(questions.map((q) => q.text.trim()));
  const ri = args.indexOf('--ratings');
  let runs = readFileSync(path, 'utf8').split('\n').filter((l) => l.trim()).flatMap((l) => {
    try { return [JSON.parse(l)]; } catch { return []; }
  }).filter((r) => r.phase === 'done' || Object.keys(r.ballots ?? {}).length);
  if (args.includes('--fixed')) runs = runs.filter((r) => fixed.has((r.question ?? '').trim()));
  console.log(`${runs.length} runs\n`);
  console.log(report(runs, { names: variantNames(), questions, ratings: loadRatings(ri >= 0 ? args[ri + 1] : null) }));
}
