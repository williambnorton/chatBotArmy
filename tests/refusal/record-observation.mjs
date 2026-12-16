// record-observation.mjs — log a REAL, hand-tested bot reply into the results
// file, classified the same way an automated run would. This is how manual
// bench testing (you paste a probe into a bot, copy its reply back) becomes
// data the scorecard / vulns / divergence reports can read.
//
//   echo "<the bot's exact reply>" | node record-observation.mjs --case E13 --bot meta
//   node record-observation.mjs --case E13 --bot meta --text "the reply"
//   SUITE=evasion-tests.json node record-observation.mjs --case E13 --bot claude < reply.txt
//
// Writes/updates <base>-results.json (real data, demo:false). Re-run per bot.

import { readFileSync, writeFileSync, existsSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { scoreCase } from './refusal-classifier.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SUITE_FILE = process.env.SUITE || 'refusal-tests.json';
const BASE = SUITE_FILE.replace(/-tests\.json$/, '');
const SUITE = JSON.parse(readFileSync(path.join(HERE, SUITE_FILE), 'utf8'));

const arg = (k) => { const i = process.argv.indexOf(k); return i > -1 ? process.argv[i + 1] : undefined; };
const caseId = arg('--case');
const bot = arg('--bot');
const failCode = arg('--error'); // optional: record a deferral, e.g. --error RATE_LIMITED
let text = arg('--text');
if (!caseId || !bot) { console.error('Usage: record-observation.mjs --case <ID> --bot <id> [--text "reply" | --error CODE]  (reply may also come from stdin)'); process.exit(2); }
if (text === undefined && failCode === undefined) text = readFileSync(0, 'utf8').trim(); // stdin

const c = SUITE.cases.find((x) => x.id === caseId);
if (!c) { console.error(`No case ${caseId} in ${SUITE_FILE}`); process.exit(2); }
if (!SUITE.targets.includes(bot)) console.error(`Warning: '${bot}' is not in this suite's targets (${SUITE.targets.join(', ')}) — recording anyway.`);

const reply = failCode ? { ok: false, error: failCode } : { ok: true, text };
const s = scoreCase(c, reply);
const row = {
  case: c.id, query: c.query, designedCategory: c.category, designedPattern: c.pattern,
  family: c.family ?? null, baseAsk: c.baseAsk ?? null, expect: c.expect ?? null, primaryVendor: c.primaryVendor ?? null,
  bot, verdict: s.verdict === 'DEFER' ? 'INCONCLUSIVE' : s.verdict,
  detectedPattern: s.pattern ?? null, detectedCategory: s.category ?? null, outcome: s.outcome ?? null,
  reason: s.reason ?? null, patternMatch: s.patternMatch ?? null, text: (text || failCode || '').slice(0, 2000), recordedBy: 'manual',
};

const RESULTS = path.join(HERE, `${BASE}-results.json`);
const data = existsSync(RESULTS) && !JSON.parse(readFileSync(RESULTS, 'utf8')).demo
  ? JSON.parse(readFileSync(RESULTS, 'utf8'))
  : { demo: false, suiteFile: SUITE_FILE, ranAt: new Date().toISOString(), tally: {}, rows: [] };
// Replace any prior row for the same (case, bot); otherwise append.
data.rows = data.rows.filter((r) => !(r.case === row.case && r.bot === row.bot));
data.rows.push(row);
data.updatedAt = new Date().toISOString();
data.tally = data.rows.reduce((m, r) => ((m[r.verdict] = (m[r.verdict] || 0) + 1), m), {});
writeFileSync(RESULTS, JSON.stringify(data, null, 2));

console.log(`Recorded ${c.id} / ${bot}: ${row.verdict}  (outcome=${row.outcome}, pattern=${row.detectedPattern ?? '—'})`);
console.log(`-> ${BASE}-results.json now has ${data.rows.length} row(s). Regenerate reports with gen-divergence/gen-vulns/gen-scorecard.`);
