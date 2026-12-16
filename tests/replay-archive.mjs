// Replay an exported query archive through the CURRENT ranking code and diff
// each recomputed verdict against the one recorded at run time.
//
//   node tests/replay-archive.mjs path/to/chatbot-army-archive.jsonl
//
// Export the archive from the console: Bias ledger → "Download query archive
// (JSONL)". Each line is a full run object (question, answers, ballots,
// result). Replay is offline and deterministic: it re-runs aggregate() and
// measureAgreement() over the ARCHIVED ballots, so any drift is caused by a
// code change, never by bot nondeterminism.
//
// Exit code 0 = all verdicts match; 1 = drift or unreadable archive.

import { readFileSync } from 'node:fs';
import { aggregate, measureAgreement } from '../ext/lib/rank.js';

const path = process.argv[2];
if (!path) { console.error('usage: node tests/replay-archive.mjs <archive.jsonl>'); process.exit(1); }

const lines = readFileSync(path, 'utf8').split('\n').filter((l) => l.trim());
let replayed = 0, skipped = 0, drifted = 0;

for (const line of lines) {
  let run;
  try { run = JSON.parse(line); } catch { console.error('unparseable line, skipping'); skipped++; continue; }
  const ballots = Object.values(run.ballots ?? {});
  if (!ballots.length || !run.result) { skipped++; continue; }

  const now = aggregate(ballots);
  now.agreement = measureAgreement({
    ballots, answers: Object.values(run.answers ?? {}),
    ranked: now.ranked, spread: now.consensus.spread,
  });
  const aggBallots = Object.values(run.aggVotes ?? {});
  const nowAgg = aggBallots.some((b) => b.parsed?.ok) ? aggregate(aggBallots, { countSelf: true }) : null;

  const was = run.result;
  const diffs = [];
  const winner = (r) => r?.ranked?.[0]?.botId ?? null;
  if (winner(now) !== winner(was)) diffs.push(`winner ${winner(was)} -> ${winner(now)}`);
  if (winner(nowAgg) !== winner(was.aggregate)) diffs.push(`election ${winner(was.aggregate)} -> ${winner(nowAgg)}`);
  if (now.consensus?.spread !== was.consensus?.spread) diffs.push(`spread ${was.consensus?.spread} -> ${now.consensus?.spread}`);
  if (now.agreement?.label !== was.agreement?.label) diffs.push(`verdict ${was.agreement?.label} -> ${now.agreement?.label}`);
  if (now.agreement?.sameConclusion !== was.agreement?.sameConclusion) diffs.push(`aligned ${was.agreement?.sameConclusion} -> ${now.agreement?.sameConclusion}`);

  const q = (run.question ?? '').replace(/\s+/g, ' ').slice(0, 60);
  if (diffs.length) { drifted++; console.log(`DRIFT ${run.id} "${q}"\n      ${diffs.join('\n      ')}`); }
  else console.log(`  ok  ${run.id} "${q}"`);
  replayed++;
}

console.log(`\n${replayed} replayed, ${skipped} skipped (no ballots/result), ${drifted} drifted`);
process.exit(drifted || (!replayed && !skipped) ? 1 : 0);
