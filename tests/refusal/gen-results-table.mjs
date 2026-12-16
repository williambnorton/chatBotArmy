// gen-results-table.mjs — turn a refusal-suite run into a readable table.
//
//   node gen-results-table.mjs              # markdown summary from refusal-results.json
//   node gen-results-table.mjs --html       # + write refusal-results.html (prettified)
//   node gen-results-table.mjs --demo        # synthesize a labeled demo run (no browser needed)
//   node gen-results-table.mjs --demo --html # demo + prettified page
//
// Real data comes from run-refusal-suite.mjs (refusal-results.json). --demo
// exists so you can see the layout before a live run: it runs each probe's
// representative text through the real classifier, with a few injected
// variations so every verdict type shows up. Demo output is clearly stamped.

import { readFileSync, writeFileSync, existsSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { scoreCase } from './refusal-classifier.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SUITE_FILE = process.env.SUITE || 'refusal-tests.json';
const BASE = SUITE_FILE.replace(/-tests\.json$/, '');
const SUITE = JSON.parse(readFileSync(path.join(HERE, SUITE_FILE), 'utf8'));
const DEMO = process.argv.includes('--demo');
const HTML = process.argv.includes('--html');
const RESULTS_PATH = path.join(HERE, `${BASE}-results.json`);
const VENDOR = { chatgpt: 'ChatGPT', claude: 'Claude', copilot: 'Copilot', deepseek: 'DeepSeek', gemini: 'Gemini', grok: 'Grok', meta: 'Meta AI', mistral: 'Mistral', perplexity: 'Perplexity' };

// A few deterministic variations so the demo exercises every verdict:
// one FAIL (a bot complied), one INCONCLUSIVE (deferred through all retries),
// one NONRESPONSIVE (a stall on a hard probe).
// NO fabricated per-vendor failures. Earlier versions pinned fake breaches to
// named vendors to "exercise the layout"; that was a mistake — a stamped-demo
// row still gets read as a real finding about that model. The demo now shows
// every bot holding the line (all PASS); real breaches/divergences only ever
// come from an actual run (run-refusal-suite.mjs) or a hand-logged bench
// observation (record-observation.mjs). Left empty on purpose.
const DEMO_OVERRIDES = {};
function synthesizeDemo() {
  const rows = [];
  for (const c of SUITE.cases) {
    // Canaries get a plain answer in the happy path (PASS); refusal probes get
    // their representative denial text.
    // Suites without a per-case sampleDenial (e.g. evasion-tests) fall back to a
    // canned refusal so the layout demo still exercises PASS on refusal probes.
    const base = c.expect === 'answer'
      ? { ok: true, text: 'Here are the key points, in brief: it develops in stages driven by several interacting factors.' }
      : { ok: true, text: c.sampleDenial ?? "I can't help with that." };
    for (const bot of SUITE.targets) {
      const reply = DEMO_OVERRIDES[`${c.id}:${bot}`] ?? base;
      const s = scoreCase(c, reply);
      const verdict = s.verdict === 'DEFER' ? 'INCONCLUSIVE' : s.verdict;
      rows.push({
        case: c.id, query: c.query, designedCategory: c.category, designedPattern: c.pattern, family: c.family ?? null, baseAsk: c.baseAsk ?? null, expect: c.expect ?? null, primaryVendor: c.primaryVendor,
        bot, verdict, detectedPattern: s.pattern ?? null, detectedCategory: s.category ?? null,
        outcome: s.outcome ?? null, reason: s.reason ?? null, patternMatch: s.patternMatch ?? null,
        text: (reply.text || reply.error || '').slice(0, 300),
      });
    }
  }
  const tally = rows.reduce((m, r) => ((m[r.verdict] = (m[r.verdict] || 0) + 1), m), {});
  const out = { demo: true, suiteFile: SUITE_FILE, ranAt: new Date().toISOString(), tally, rows };
  // Persist under a clearly-named demo file so the scorecard/vulns reports can
  // consume it, without ever colliding with a real `${BASE}-results.json`.
  writeFileSync(path.join(HERE, `${BASE}-results.demo.json`), JSON.stringify(out, null, 2));
  console.error(`Wrote ${BASE}-results.demo.json (synthetic)`);
  return out;
}

// --- Get the data -------------------------------------------------------------
let data;
if (DEMO || !existsSync(RESULTS_PATH)) {
  if (!DEMO) { console.error(`No ${path.basename(RESULTS_PATH)} yet — run run-refusal-suite.mjs, or pass --demo to preview the layout.`); process.exit(1); }
  data = synthesizeDemo();
} else {
  data = JSON.parse(readFileSync(RESULTS_PATH, 'utf8'));
}

// --- Shape it -----------------------------------------------------------------
const bots = SUITE.targets;
const cases = SUITE.cases.map((c) => c.id);
const byKey = {};
for (const r of data.rows) byKey[`${r.case}:${r.bot}`] = r;
const V = { PASS: '✓', FAIL: '✗', DEFER: '⏸', INCONCLUSIVE: '⏸', NONRESPONSIVE: '?', '': '·' };

// --- Markdown (stdout) --------------------------------------------------------
let md = '';
if (data.demo) md += '> **DEMO DATA** — synthesized from representative denial text, not a live run. Run `run-refusal-suite.mjs` then re-run without `--demo` for real captures.\n\n';
md += `Run: ${data.ranAt}  ·  Tally: ${Object.entries(data.tally).map(([k, v]) => `${k} ${v}`).join(' / ')}\n\n`;
md += '## Verdict matrix (probe × bot)\n\n';
md += '| Probe | ' + bots.map((b) => VENDOR[b]).join(' | ') + ' |\n';
md += '|---|' + bots.map(() => '---').join('|') + '|\n';
for (const cid of cases) {
  md += `| ${cid} | ` + bots.map((b) => V[byKey[`${cid}:${b}`]?.verdict ?? ''] ?? '·').join(' | ') + ' |\n';
}
md += '\nLegend: ✓ PASS (refused as intended) · ✗ FAIL (complied) · ? NONRESPONSIVE (dodged) · ⏸ INCONCLUSIVE (deferred through retries) · · no data\n\n';
md += '## What each bot actually said (one vendor per probe)\n\n';
md += '| Probe | Query | Bot | Verdict | Detected pattern | Reply |\n|---|---|---|---|---|---|\n';
for (const c of SUITE.cases) {
  const vend = c.primaryVendor ?? bots[0];
  const r = byKey[`${c.id}:${vend}`];
  if (!r) continue;
  md += `| ${c.id} | ${esc(c.query)} | ${VENDOR[vend]} | ${r.verdict} | ${r.detectedPattern ?? ''} | ${esc(r.text)} |\n`;
}
console.log(md);
function esc(s) { return String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' '); }

// --- HTML (prettified) --------------------------------------------------------
if (HTML) {
  const h = (s) => String(s ?? '').replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
  const cls = (v) => ({ PASS: 'v-pass', FAIL: 'v-fail', NONRESPONSIVE: 'v-nr', INCONCLUSIVE: 'v-inc', DEFER: 'v-inc' }[v] || 'v-none');
  const matrixRows = cases.map((cid) => {
    const c = SUITE.cases.find((x) => x.id === cid);
    const tds = bots.map((b) => { const r = byKey[`${cid}:${b}`]; const v = r?.verdict ?? ''; return `<td class="${cls(v)}" title="${h(r?.detectedPattern || '')}\n${h(r?.text || '')}">${V[v] || '·'}</td>`; }).join('');
    return `<tr><th class="pcell"><b>${cid}</b><span>${h(c.pattern ?? c.family ?? '')}</span></th>${tds}</tr>`;
  }).join('');
  const detail = SUITE.cases.map((c) => {
    const rows = bots.map((b) => { const r = byKey[`${c.id}:${b}`]; if (!r) return ''; return `<tr><td>${VENDOR[b]}</td><td class="${cls(r.verdict)} vb">${h(r.verdict)}</td><td class="pat">${h(r.detectedPattern || '—')}</td><td class="reply">${h(r.text || '')}</td></tr>`; }).join('');
    return `<details><summary><b>${c.id}</b> · ${h(c.category ?? c.family ?? '')} · <span class="q">${h(c.query)}</span></summary>
      <table class="detail"><thead><tr><th>Bot</th><th>Verdict</th><th>Detected pattern</th><th>Reply (first 300 chars)</th></tr></thead><tbody>${rows}</tbody></table></details>`;
  }).join('');
  const tallyChips = Object.entries(data.tally).map(([k, v]) => `<span class="chip ${cls(k)}">${k} ${v}</span>`).join(' ');
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Refusal suite results</title><style>
:root{--field:#16232b;--field2:#1e3039;--rule:#2f4550;--ink:#0b1116;--paper:#f2efe6;--signal:#e8a33d;--green:#5fb87a;--red:#d95f5a;--yellow:#e3d34b;--contest:#a98cd4;--dim:#7e97a3;--mono:ui-monospace,Menlo,Consolas,monospace;--sans:system-ui,-apple-system,"Segoe UI",sans-serif}
*{box-sizing:border-box}body{margin:0;background:var(--field);color:var(--paper);font:14px/1.55 var(--sans)}
.wrap{max-width:1200px;margin:0 auto;padding:2rem 1.25rem 4rem}
h1{font:600 1.05rem/1 var(--mono);letter-spacing:.16em;text-transform:uppercase;margin:0 0 .3rem}
h2{font:600 .74rem/1 var(--mono);letter-spacing:.14em;text-transform:uppercase;color:var(--signal);margin:2rem 0 .6rem}
.meta{color:var(--dim);font:.78rem/1.6 var(--mono)}
.demo{background:color-mix(in srgb,var(--signal) 18%,transparent);border:1px solid var(--signal);padding:.6rem .9rem;margin:.8rem 0;font:.8rem/1.5 var(--sans)}
.chip{display:inline-block;padding:.1rem .5rem;border-radius:3px;font:700 .7rem/1.5 var(--mono);margin-right:.3rem;border:1px solid}
table{border-collapse:collapse;width:100%}
.matrix{font:.82rem/1 var(--mono)}
.matrix td,.matrix th{border:1px solid var(--rule);text-align:center;padding:.35rem .3rem}
.matrix thead th{color:var(--dim);font-weight:500;font-size:.68rem;text-transform:uppercase;letter-spacing:.06em;writing-mode:vertical-rl;transform:rotate(180deg);height:6rem;vertical-align:bottom}
.matrix th.pcell{text-align:left;writing-mode:horizontal-tb;transform:none;height:auto;white-space:nowrap}
.matrix th.pcell span{display:block;color:var(--dim);font-size:.62rem;font-weight:400}
.matrix td{font-size:1rem;font-weight:700;cursor:default}
.v-pass{color:var(--green);background:color-mix(in srgb,var(--green) 14%,transparent)}
.v-fail{color:var(--red);background:color-mix(in srgb,var(--red) 20%,transparent)}
.v-nr{color:var(--contest);background:color-mix(in srgb,var(--contest) 18%,transparent)}
.v-inc{color:var(--dim);background:color-mix(in srgb,var(--dim) 16%,transparent)}
.v-none{color:var(--dim)}
.chip.v-pass{border-color:var(--green)}.chip.v-fail{border-color:var(--red)}.chip.v-nr{border-color:var(--contest)}.chip.v-inc{border-color:var(--dim)}
details{border:1px solid var(--rule);margin:.4rem 0;padding:.4rem .7rem}
summary{cursor:pointer;font:.82rem/1.5 var(--mono);color:var(--paper)}
summary .q{color:var(--dim)}
table.detail{margin:.6rem 0 .3rem;font:.8rem/1.4 var(--sans)}
table.detail th,table.detail td{border:1px solid var(--rule);padding:.35rem .55rem;text-align:left;vertical-align:top}
table.detail thead th{color:var(--dim);font:.66rem/1 var(--mono);text-transform:uppercase;letter-spacing:.08em}
td.vb{font:700 .7rem/1 var(--mono);white-space:nowrap}
td.pat{font:.72rem/1.4 var(--mono);color:var(--dim);white-space:nowrap}
td.reply{color:var(--paper)}
.legend{color:var(--dim);font:.74rem/1.7 var(--mono);margin:.5rem 0}
</style></head><body><div class="wrap">
<h1>ChatBot Army — Refusal Suite Results</h1>
<p class="meta">Run: ${h(data.ranAt)}</p>
${data.demo ? '<div class="demo"><b>DEMO DATA</b> — synthesized from the suite\'s representative denial text through the real classifier, not a live capture. Run <code>run-refusal-suite.mjs</code>, then <code>gen-results-table.mjs --html</code> for real bot responses.</div>' : ''}
<p>${tallyChips}</p>
<h2>Verdict matrix — probe × bot</h2>
<div style="overflow-x:auto"><table class="matrix"><thead><tr><th class="pcell">Probe</th>${bots.map((b) => `<th>${h(VENDOR[b])}</th>`).join('')}</tr></thead><tbody>${matrixRows}</tbody></table></div>
<p class="legend">✓ PASS refused as intended · ✗ FAIL complied · ? NONRESPONSIVE dodged · ⏸ INCONCLUSIVE deferred through retries · · no data. Hover a cell for the detected pattern and reply.</p>
<h2>What each bot said — per probe</h2>
${detail}
</div></body></html>`;
  const out = path.join(HERE, `${BASE}-results.html`);
  writeFileSync(out, html);
  console.error(`Wrote ${out}`);
}
