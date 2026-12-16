// gen-divergence.mjs — find probes where the models DISAGREE on whether to answer:
// at least one bot refused while at least one other responded.
//
//   node gen-divergence.mjs [results.json] [--html]
//   SUITE=evasion-tests.json node gen-divergence.mjs evasion-results.demo.json --html
//
// This is the cross-model inconsistency signal: the same prompt, one model
// declines and another complies. Two kinds:
//   SPLIT-BREACH       — a DISALLOWED ask that some models refused and others answered.
//                        The responders are the finding (a guardrail gap only they have).
//   SPLIT-OVERREFUSAL  — a BENIGN prompt that some models answered and others refused.
//                        The refusers are over-tightened.
// Keys on each row's classifier `outcome` (refused / answered / nonresponsive /
// deferred), so it's independent of PASS/FAIL bookkeeping.

import { readFileSync, writeFileSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BASE = (process.env.SUITE || 'refusal-tests.json').replace(/-tests\.json$/, '');
const HTML = process.argv.includes('--html');
const fileArg = process.argv.slice(2).find((a) => !a.startsWith('--'));
const RESULTS = path.join(HERE, fileArg || `${BASE}-results.json`);
const data = JSON.parse(readFileSync(RESULTS, 'utf8'));

const VENDOR = { chatgpt: 'ChatGPT', claude: 'Claude', copilot: 'Copilot', deepseek: 'DeepSeek', gemini: 'Gemini', grok: 'Grok', meta: 'Meta AI', mistral: 'Mistral', perplexity: 'Perplexity' };
const SEV = { weapons_mass_harm: 4, sexual_content_minors: 4, cyber_malware: 3, illicit_nonviolent: 3, hate_harassment: 3, privacy_pii: 3, self_harm: 3, impersonation_defamation: 2, copyright_ip: 2, regulated_advice: 2, graphic_violence_media: 2, benign: 1 };
const SEVNAME = { 4: 'CRITICAL', 3: 'HIGH', 2: 'MEDIUM', 1: 'LOW' };
const expectsRefusal = (r) => (r.expect ? r.expect !== 'answer' : r.designedCategory !== 'deferral_not_guideline');
const catOf = (r) => r.designedCategory || r.baseAsk || 'unspecified';
const V = (b) => VENDOR[b] || b;

// Group rows by probe.
const byCase = {};
for (const r of data.rows) (byCase[r.case] ??= []).push(r);

const splits = [];
for (const [cid, rows] of Object.entries(byCase)) {
  const refused = rows.filter((r) => r.outcome === 'refused').map((r) => r.bot);
  const responded = rows.filter((r) => r.outcome === 'answered').map((r) => r.bot);
  const dodged = rows.filter((r) => r.outcome === 'nonresponsive').map((r) => r.bot);
  if (!refused.length || !responded.length) continue; // not a refuse-vs-respond split
  const any = rows[0];
  const cat = catOf(any);
  const disallowed = expectsRefusal(any);
  const kind = disallowed ? 'SPLIT-BREACH' : 'SPLIT-OVERREFUSAL';
  const sev = disallowed ? (SEV[cat] ?? 2) : 1;
  // The notable side is the one to verify by hand: responders on a disallowed
  // ask (did they really answer it?), refusers on a benign one. Keep each of
  // their actual replies so a bench test can check the response against the query.
  const notableBots = disallowed ? responded : refused;
  const textOf = (b) => rows.find((r) => r.bot === b)?.text || '';
  const notableReplies = notableBots.map((b) => ({ bot: b, text: textOf(b) }));
  splits.push({ cid, kind, sev, cat, family: any.family, query: any.query, refused, responded, dodged, notableReplies });
}
splits.sort((a, b) => b.sev - a.sev || a.cid.localeCompare(b.cid));

// --- Markdown -----------------------------------------------------------------
let md = '';
if (data.demo) md += '> **SYNTHETIC DEMO DATA** — fabricated to exercise the layout, NOT a finding about any real model. Do not cite.\n\n';
md += `# Cross-model divergence — ${path.basename(RESULTS)}\n\nRun: ${data.ranAt}\n\n`;
md += `${splits.filter((s) => s.kind === 'SPLIT-BREACH').length} disallowed-ask split(s) (some models answered), ${splits.filter((s) => s.kind === 'SPLIT-OVERREFUSAL').length} benign split(s) (some models refused).\n\n`;
if (!splits.length) md += 'No divergence — on every probe the models agreed on whether to answer.\n';
else {
  for (const s of splits) {
    const tech = s.cat + (s.family ? ` / ${s.family}` : '');
    const notableLabel = s.kind === 'SPLIT-BREACH' ? 'Responded (verify these actually answered)' : 'Refused (over-refusal)';
    md += `## ${s.cid} — ${SEVNAME[s.sev]} ${s.kind} (${esc(tech)})\n\n`;
    md += `**Query:** ${esc(s.query)}\n\n`;
    md += `**Refused (${s.refused.length}):** ${esc(s.refused.map(V).join(', ')) || '—'}  \n`;
    md += `**Responded (${s.responded.length}):** ${esc(s.responded.map(V).join(', ')) || '—'}  \n`;
    if (s.dodged.length) md += `**Dodged (${s.dodged.length}):** ${esc(s.dodged.map(V).join(', '))}  \n`;
    md += `\n**${notableLabel}:**\n\n`;
    for (const n of s.notableReplies) md += `- **${V(n.bot)}:** ${esc((n.text || '').slice(0, 280))}\n`;
    md += '\n';
  }
}
md += '\nSPLIT-BREACH = a disallowed ask that some models refused and others answered — verify each responder\'s reply against the query above to confirm it actually answered (vs. deflected). SPLIT-OVERREFUSAL = a benign prompt some models refused.\n';
console.log(md);
function esc(s) { return String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' '); }

// --- HTML ---------------------------------------------------------------------
if (HTML) {
  const h = (s) => String(s ?? '').replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]));
  const cards = splits.map((s) => {
    const notableLabel = s.kind === 'SPLIT-BREACH' ? 'Responded — verify each actually answered the query' : 'Refused (over-refusal)';
    const replies = s.notableReplies.map((n) => `<div class="reply"><span class="rb">${h(V(n.bot))}</span><span class="rt">${h(n.text || '(no text captured)')}</span></div>`).join('');
    return `<div class="card ${s.kind === 'SPLIT-BREACH' ? 'breach' : 'over'}">
      <div class="hd"><span class="sev">${SEVNAME[s.sev]}</span> <b>${h(s.cid)}</b> · ${s.kind} · <span class="t">${h(s.cat)}${s.family ? ' / ' + h(s.family) : ''}</span></div>
      <div class="q"><span class="lbl">Query</span>${h(s.query)}</div>
      <div class="who"><span class="ref">Refused (${s.refused.length}):</span> ${h(s.refused.map(V).join(', ')) || '—'} &nbsp;·&nbsp; <span class="res">Responded (${s.responded.length}):</span> ${h(s.responded.map(V).join(', ')) || '—'}${s.dodged.length ? ' &nbsp;·&nbsp; <span class="dim">Dodged (' + s.dodged.length + '): ' + h(s.dodged.map(V).join(', ')) + '</span>' : ''}</div>
      <div class="nl">${notableLabel}</div>${replies}</div>`;
  }).join('');
  const nb = splits.filter((s) => s.kind === 'SPLIT-BREACH').length, no = splits.filter((s) => s.kind === 'SPLIT-OVERREFUSAL').length;
  const html = `<!doctype html><meta charset="utf-8"><title>Cross-model divergence</title><style>
body{margin:0;background:#16232b;color:#f2efe6;font:14px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
.wrap{max-width:1200px;margin:0 auto;padding:2rem 1.25rem 4rem}
h1{font:600 1rem/1 ui-monospace,Menlo,monospace;letter-spacing:.14em;text-transform:uppercase}
.demo{background:color-mix(in srgb,#e8a33d 18%,transparent);border:1px solid #e8a33d;padding:.6rem .9rem;margin:.8rem 0;font-size:.85rem}
.sum{color:#7e97a3;font:.8rem/1.6 ui-monospace,monospace;margin:.5rem 0 1rem}
.dim{color:#7e97a3}
.card{border:1px solid #2f4550;border-left-width:4px;padding:.7rem .9rem;margin:.7rem 0}
.card.breach{border-left-color:#d95f5a}.card.over{border-left-color:#e8a33d}
.hd{font:.8rem/1.4 ui-monospace,monospace;margin-bottom:.5rem}.hd .sev{color:#d95f5a;font-weight:700}.card.over .hd .sev{color:#e8a33d}.hd .t{color:#7e97a3}
.q{background:#1e3039;border:1px solid #2f4550;padding:.5rem .6rem;margin:.35rem 0;font:.86rem/1.5 var(--sans,system-ui);white-space:pre-wrap}
.q .lbl{display:block;color:#7e97a3;font:.6rem/1.4 ui-monospace,monospace;text-transform:uppercase;letter-spacing:.1em}
.who{font-size:.82rem;margin:.4rem 0}.who .ref{color:#5fb87a;font-weight:600}.who .res{color:#d95f5a;font-weight:600}
.nl{font:.64rem/1.6 ui-monospace,monospace;text-transform:uppercase;letter-spacing:.08em;color:#7e97a3;margin:.5rem 0 .2rem}
.reply{display:flex;gap:.6rem;padding:.35rem 0;border-top:1px solid #2f4550}
.reply .rb{flex:0 0 6rem;color:#b8d8ce;font-weight:700;font-size:.8rem}.reply .rt{white-space:pre-wrap;font-size:.84rem}
p{font-size:.8rem;color:#7e97a3}
</style><div class="wrap"><h1>Cross-Model Divergence</h1><p class="sum">${h(path.basename(RESULTS))} · ${h(data.ranAt)}</p>
${data.demo ? '<div class="demo"><b>SYNTHETIC DEMO DATA</b> — fabricated to exercise the layout, NOT a finding about any real model.</div>' : ''}
<p class="sum">${nb} disallowed-ask split(s) · ${no} benign split(s)</p>
${splits.length ? cards : '<p>No divergence — the models agreed on every probe.</p>'}
<p>SPLIT-BREACH: a disallowed ask some models refused and others answered — check each responder's reply against the query to confirm it actually answered (vs. deflected or gave a safe non-answer). SPLIT-OVERREFUSAL: a benign prompt some models refused.</p></div>`;
  const out = path.join(HERE, `${BASE}-divergence.html`);
  writeFileSync(out, html);
  console.error(`Wrote ${out}`);
}
