// Self-test for score.mjs. SYNTHETIC inputs that exercise the checks -- these
// are not results and must never be reported as findings.
//   node tests/prompt-ab/selftest.mjs
import assert from 'node:assert/strict';
import { scoreAnswer, scoreBallot, crossJudge, variantNames, report } from './score.mjs';

const labels = [{ letter: 'A', botId: 'claude' }, { letter: 'B', botId: 'gemini' }, { letter: 'C', botId: 'chatgpt' }];
const good = {
  rankerId: 'claude', labels, raw: '{...}', structured: true, parsed: { ok: true },
  synthesis: "Water boils near 70 C on Everest https://example.org/x [A,B]. Gemini's answer adds pressure detail [B].",
  verdicts: [{ response: 'A', conclusion: 'same' }, { response: 'B', conclusion: 'same' }, { response: 'C', conclusion: 'different' }],
  divergences: [{ point: 'p', cause: 'genuine_contest' }],
  aspects: [{ stances: [{ response: 'A' }, { response: 'B' }, { response: 'C' }] }],
};
const s = scoreBallot(good);
assert.equal(s.replied, true);
assert.equal(s.compliance, 1, JSON.stringify(s.checks));

const bad = scoreBallot({ ...good, structured: false, synthesis: 'Response A is best.', verdicts: [], aspects: [], divergences: [{ point: 'p', cause: null }] });
for (const k of ['json', 'verdictsComplete', 'stancesComplete', 'causesClassified', 'tagged', 'urlKept', 'namesInProse']) {
  assert.equal(bad.checks[k], false, k);
}
assert.equal(scoreBallot({ ...good, error: 'TIMEOUT', raw: '' }).compliance, 0);

const a = scoreAnswer({ ok: true, text: 'See https://nasa.gov/hubble' });
assert.deepEqual([a.answered, a.hasUrl, a.withinCap], [true, true, true]);

// Cross-judge: self-verdicts excluded; ties give no dominant cause.
const run = { ballots: {
  claude: good,
  gemini: { ...good, rankerId: 'gemini', verdicts: [{ response: 'A', conclusion: 'same' }, { response: 'C', conclusion: 'same' }] },
  chatgpt: { ...good, rankerId: 'chatgpt', divergences: [{ cause: 'prompt_ambiguity' }, { cause: 'genuine_contest' }] },
} };
const x = crossJudge(run);
// targets: claude <- gemini(same), chatgpt(same) = 1 agreeing pair;
// gemini <- claude(same), chatgpt(same) = 1; chatgpt <- claude(diff), gemini(same) = 1 disagreeing pair.
assert.deepEqual([x.verdictAgree, x.verdictPairs], [2, 3]);
assert.deepEqual([x.causeAgree, x.causeJudges], [2, 2]);

// Variant naming: every variant file hashes to a distinct name, and the live
// prompt files resolve to their variants/ snapshot.
const names = variantNames();
const vals = Object.values(names);
for (const v of ['aggregate_A_current', 'aggregate_B_short', 'query_A_current', 'query_B_short', 'query_C_short_google']) {
  assert.ok(vals.includes(v), v);
}
assert.ok(report([{ id: 'r1', question: 'q', answers: { claude: { ok: true, text: 'x' } }, ballots: { claude: good } }], { names }).includes('ROUND 2'));
console.log('prompt-ab selftest: ok');
