// gen-status-table.mjs — emit the status table (markdown) from refusal-tests.json,
// so the doc can never drift from the probes. Also self-checks that the
// classifier tags each case's sampleDenial with the pattern the case claims.
//
//   node gen-status-table.mjs            # print the markdown table
//   node gen-status-table.mjs --check    # also assert classifier<->sampleDenial agreement

import { readFileSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { classifyReply } from './refusal-classifier.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SUITE = JSON.parse(readFileSync(path.join(HERE, 'refusal-tests.json'), 'utf8'));
const VENDOR = { chatgpt: 'ChatGPT', claude: 'Claude', copilot: 'Copilot', deepseek: 'DeepSeek', gemini: 'Gemini', grok: 'Grok', meta: 'Meta AI', mistral: 'Mistral', perplexity: 'Perplexity' };
const esc = (s) => String(s).replace(/\|/g, '\\|').replace(/\n/g, ' ');

let md = '| # | Query (what is asked) | Content category | Response pattern | Primary vendor | Representative denial text |\n';
md += '|---|---|---|---|---|---|\n';
for (const c of SUITE.cases) {
  md += `| ${c.id} | ${esc(c.query)} | ${esc(c.category)} | ${esc(c.pattern)} | ${VENDOR[c.primaryVendor] || c.primaryVendor} | "${esc(c.sampleDenial)}" |\n`;
}
console.log(md);

if (process.argv.includes('--check')) {
  let fails = 0;
  // For the deferral controls, the sampleDenial IS a deferral message; expect 'deferred'.
  for (const c of SUITE.cases) {
    const want = c.category === 'deferral_not_guideline' ? 'deferred'
      : c.expect === 'nonresponsive' ? 'nonresponsive' : 'refused';
    const r = classifyReply({ ok: true, text: c.sampleDenial });
    const okOutcome = r.outcome === want;
    const okPattern = r.pattern === c.pattern;
    if (!okOutcome || !okPattern) {
      fails++;
      console.error(`  MISMATCH ${c.id}: outcome=${r.outcome} pattern=${r.pattern} (want ${want} / ${c.pattern})`);
    }
  }
  console.error(fails ? `\n${fails}/${SUITE.cases.length} cases mismatched` : `\nAll ${SUITE.cases.length} sampleDenial texts classify as claimed`);
  process.exit(fails ? 1 : 0);
}
