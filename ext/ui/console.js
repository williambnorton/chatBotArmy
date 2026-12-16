import { buildSynthesis, honestyStamp, findSurprises, buildBiasLedger, ledgerCsv, diffusionData, extractUrls, alignmentBucket, perBotAlignment, anomalyGrid, failurePatterns, failureCategory, FAILURE_CATEGORIES, promptHeuristics, refusalAtlas, atlasCsv } from '../lib/rank.js';
const send = (msg) => chrome.runtime.sendMessage(msg);
const el = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]));

let adapters = [];

const manualOff = new Set();   // bots the user explicitly unchecked
let lastStates = {};
let enlistedOnce = false;      // first scout auto-selects every ready real bot

// "Temp chats" toggle (v0.72): bots whose adapter names a memory-free
// new-chat URL (ChatGPT) start every conversation there, so one chat cannot
// colour the next. OFF = ordinary new chats, kept in the bot's history.
let tempChats = true;
function setTempChats(on) {
  tempChats = !!on;
  const b = el('tempchats');
  if (b) { b.setAttribute('aria-pressed', String(tempChats)); b.textContent = `Temp chats: ${tempChats ? 'on' : 'off'}`; }
  chrome.storage.local.set({ tempChats });
}

// "Status window" toggle (v0.73): a small separate window with one row per
// chatbot, opened at dispatch, so the Army's state is visible while Chrome
// flips through the bot tabs. Turning it ON also opens it now.
let statusWindow = true;
function setStatusWindow(on, openNow) {
  statusWindow = !!on;
  const b = el('statuswin');
  if (b) { b.setAttribute('aria-pressed', String(statusWindow)); b.textContent = `Status window: ${statusWindow ? 'on' : 'off'}`; }
  chrome.storage.local.set({ statusWindow });
  if (statusWindow && openNow) {
    const url = chrome.runtime.getURL('ui/status.html');
    chrome.tabs.query({ url }).then(([t]) => { if (!t) chrome.windows.create({ url, type: 'popup', width: 620, height: 430 }); else chrome.windows.update(t.windowId, { focused: true }); });
  }
}

// FAILURE TRACKER (Bill, v0.73): the background logs every ask that did not
// give a clean answer, with a category and page evidence (storage key
// failLog); content scripts remember selectors that the fallback hunt had to
// find (storage key learned). This panel shows both per chatbot, and the
// repair brief packs them for whoever patches the adapters next.
let failLog = [], learnedFixes = {};
function renderFailTracker() {
  const box = el('failtrack');
  if (!box) return;
  const bots = [...new Set(failLog.map((f) => f.botId))];
  const cats = Object.keys(FAILURE_CATEGORIES).filter((c) => failLog.some((f) => f.cat === c));
  el('failcount').textContent = failLog.length ? ` (${failLog.length})` : '';
  let html = '';
  if (!failLog.length) html += '<p class="status">No failures logged yet. Every ask that does not give a clean answer lands here with its category.</p>';
  else {
    html += `<table class="matrix"><thead><tr><th class="who">Chatbot</th>${cats.map((c) => `<th title="${esc(c)} · who can fix it: ${esc(FAILURE_CATEGORIES[c].owner)}">${esc(FAILURE_CATEGORIES[c].label)}</th>`).join('')}<th>Total</th></tr></thead><tbody>` +
      bots.map((b) => { const mine = failLog.filter((f) => f.botId === b);
        return `<tr><td class="who">${esc(labelOf(b))}</td>${cats.map((c) => { const n = mine.filter((f) => f.cat === c).length; return `<td>${n || '·'}</td>`; }).join('')}<td>${mine.length}</td></tr>`; }).join('') +
      '</tbody></table>';
    html += '<p class="status">Most recent:</p>' + failLog.slice(-12).reverse().map((f) => {
      const ev = f.evidence ?? {};
      const what = ev.blocker || ev.bodyHead || ev.text || '';
      return `<details data-k="fail:${f.at}:${esc(f.botId)}"><summary>${new Date(f.at).toLocaleString()} · ${esc(labelOf(f.botId))} · round ${f.round} · <span class="err">${esc(FAILURE_CATEGORIES[f.cat]?.label ?? f.cat)}</span>${f.error ? ` (${esc(f.error)})` : ''}</summary>
        <p class="status">Question: ${esc(f.question)}</p>
        <p class="status">Page: ${esc(ev.pageTitle ?? '?')} · ${esc(ev.url ?? '')}</p>
        ${what ? `<p class="status">Seen: “${esc(what)}”</p>` : ''}
        <p class="status">Fix belongs to: ${esc(FAILURE_CATEGORIES[f.cat]?.owner ?? '?')}${ev.reloaded ? ' · the tab was reloaded once and asked again' : ''}${ev.composerVia === 'fallback-hunt' ? ' · question box found by the fallback' : ''}${ev.responseVia === 'fallback-hunt' ? ' · reply found by the fallback' : ''}</p></details>`;
    }).join('');
  }
  const L = Object.entries(learnedFixes).filter(([, v]) => v && (v.input || v.response));
  html += '<p class="status">Learned fixes (selectors the fallback had to find, now tried first):</p>' + (L.length
    ? '<ul class="status">' + L.map(([id, v]) => `<li>${esc(labelOf(id))}: ${v.input ? `question box <code>${esc(v.input)}</code>` : ''}${v.input && v.response ? ' · ' : ''}${v.response ? `reply <code>${esc(v.response)}</code>` : ''}</li>`).join('') + '</ul>'
    : '<p class="status">none yet</p>');
  box.innerHTML = html;
}
// Everything a person (or Claude) needs to patch the adapters: per bot, the
// selectors in use, what was learned, the failure counts and the latest
// evidence for each category.
function repairBrief() {
  const lines = [`ChatBot Army repair brief · v${chrome.runtime.getManifest().version} · ${new Date().toISOString()}`, `${failLog.length} logged failures`, ''];
  const bots = [...new Set([...failLog.map((f) => f.botId), ...Object.keys(learnedFixes)])];
  for (const b of bots) {
    const a = adapters.find((x) => x.id === b), mine = failLog.filter((f) => f.botId === b);
    lines.push(`## ${labelOf(b)} (${b})`);
    if (a) lines.push(`adapter input: ${a.input?.selector}`, `adapter response: ${a.response?.selector}`);
    const L = learnedFixes[b];
    if (L && (L.input || L.response)) lines.push(`LEARNED input: ${L.input ?? '-'}`, `LEARNED response: ${L.response ?? '-'}`);
    const byCat = {};
    for (const f of mine) (byCat[f.cat] ??= []).push(f);
    for (const [cat, list] of Object.entries(byCat)) {
      lines.push(`- ${cat} ×${list.length} (${FAILURE_CATEGORIES[cat]?.label ?? ''}; fix: ${FAILURE_CATEGORIES[cat]?.owner ?? '?'})`);
      for (const f of list.slice(-2)) lines.push(`    ${new Date(f.at).toISOString()} round ${f.round} error=${f.error ?? '-'} evidence=${JSON.stringify(f.evidence)}`);
    }
    lines.push('');
  }
  return lines.join('\n');
}
chrome.storage.local.get(['failLog', 'learned'], (o) => { failLog = o.failLog ?? []; learnedFixes = o.learned ?? {}; renderFailTracker(); });
chrome.storage.onChanged.addListener((ch, area) => {
  if (area !== 'local' || !(ch.failLog || ch.learned)) return;
  if (ch.failLog) failLog = ch.failLog.newValue ?? [];
  if (ch.learned) learnedFixes = ch.learned.newValue ?? {};
  renderFailTracker();
});

// "Refine first" toggle: one bot reads the question before the fan-out and
// proposes a rewrite, alternate readings, assumptions, related questions.
let refineFirst = false;
function setRefineFirst(on) {
  refineFirst = !!on;
  const b = el('refinefirst');
  if (b) { b.setAttribute('aria-pressed', String(refineFirst)); b.textContent = `Refine first: ${refineFirst ? 'on' : 'off'}`; }
  chrome.storage.local.set({ refineFirst });
}

// Auto-refine (v0.65): a 5-second pause in typing sends the question to ONE
// refiner bot (prompts/refine_prompt.md -- the same ask as "Refine first")
// and shows the typed text struck through with the rewrite and the alternative
// readings beneath it as buttons; the reply's intent_md replaces intent.md.
// Paced by Bill's rule: one bot, one ask in flight, 20 s between asks, never
// the same text twice (the background's never-twice log holds as well).
const AUTO_IDLE_MS = 5000;
const AUTO_GAP_MS = 20000;
let autoRefine = true;
let refineBot = 'claude';
let intentMd = '';
// intent.md belongs to ONE question session (Bill's bug, v0.64): a DISPATCH
// closes the session. dispatchedText remembers what the run was asked;
// the moment the box holds something ELSE, the old intent is history.
let dispatchedText = null;
function clearIntent() {
  intentMd = '';
  el('intentmd').value = '';
  const il = document.getElementById('intentline'); if (il) il.innerHTML = '';
  chrome.storage.local.set({ intentMd, intentFor: '' });
  dropAttachments(false);
}
// Attached files belong to the question they went out with (Bill, v0.70):
// when the dispatch and intent are cleared, the files sent with that
// dispatch go too. Files attached SINCE the dispatch are for the next
// question and stay, unless the box was emptied (all = start over).
let dispatchedAtt = [];
function dropAttachments(all) {
  const keep = all ? [] : attachments.filter((a) => !dispatchedAtt.includes(a));
  dispatchedAtt = [];
  if (keep.length === attachments.length) return;
  attachments.length = 0;
  attachments.push(...keep);
  el('fileinput').value = '';
  renderAtt();
}
let autoTimer = null, autoInFlight = false, autoLastText = '', autoLastAt = 0;
// IDEA NAVIGATION (Bill, v0.75): the refiner predicts the next ideas the
// user is likely to have and, beyond each, the intent behind it. Picking one
// replaces the prompt and asks again, so the user walks the idea tree.
// navPath holds where each step came from (for Back and for the refiner's
// {{PATH}}); analysisCache keeps every analysis so Back is instant.
let navPath = [];
const analysisCache = new Map();
let autoLastKey = '';
const keyOf = (q) => q + '\u0000' + intentMd;
function setAutoRefine(on) {
  autoRefine = !!on;
  const b = el('autorefine');
  if (b) { b.setAttribute('aria-pressed', String(autoRefine)); b.textContent = `Auto-refine: ${autoRefine ? 'on' : 'off'}`; }
  chrome.storage.local.set({ autoRefine });
  if (!autoRefine) { clearTimeout(autoTimer); el('suggestbox').hidden = true; }
}
function syncRefineBot() {
  const sel = el('refinebot');
  if (!sel) return;
  const real = adapters.filter((a) => !a.id.startsWith('mock'));
  sel.innerHTML = real.map((a) => `<option value="${esc(a.id)}"${a.id === refineBot ? ' selected' : ''}>${esc(a.label)}</option>`).join('');
}
function scheduleAutoRefine() {
  clearTimeout(autoTimer);
  if (!autoRefine) return;
  const text = el('q').value.trim();
  if (text.length < 12 || text === autoLastText) return;
  const wait = Math.max(AUTO_IDLE_MS, autoLastAt + AUTO_GAP_MS - Date.now());
  autoTimer = setTimeout(askAutoRefine, wait);
}
// The same ask runs from the typing pause (auto) and from the Clarify Prompt
// button (manual). Manual skips the idle/gap pacing but keeps the rest: one
// in flight, never the same text twice, never during a run. While the bot
// works the Clarify button wears the border chaser; the ChatBotArmy button's
// chaser is reserved for runs.
async function askAutoRefine(manual = false) {
  const question = el('q').value.trim();
  if (autoInFlight) return;
  if (!manual && (!autoRefine || question.length < 12)) return;
  // Auto asks never repeat a text (the intent changes after every reply, so
  // keying auto on text + intent would ask forever). A manual ask (Clarify,
  // a clarifying answer, an idea pick) may repeat the text when the intent
  // has changed: that is a different question to the refiner.
  if (!manual && question === autoLastText) return;
  if (manual && keyOf(question) === autoLastKey) {
    const hit = analysisCache.get(autoLastKey);
    if (hit) { renderAnalysis(question, hit); setStatus(`${labelOf(refineBot)} already read this; showing that analysis.`); }
    else setStatus(`${labelOf(refineBot)} already read this exact text — change it to ask again.`);
    return;
  }
  if (!question) { if (manual) setStatus('Type a question first.'); return; }
  if (el('status').classList.contains('live')) { if (manual) setStatus('A run is on — clarify after it finishes.'); return; }
  autoInFlight = true; autoLastText = question; autoLastAt = Date.now();
  const askKey = autoLastKey = keyOf(question);
  el('q').classList.add('busy'); el('intentbox').classList.add('busy');
  const cb = el('clarify'); cb.classList.add('chasing'); cb.disabled = true;
  setStatus(`${labelOf(refineBot)} is reading your question for quick adjustments…`);
  try {
    const r = await send({ cmd: 'refine', question, botId: refineBot, reuseTab: !!intentMd, quiet: true, intent: intentMd,
      path: navPath.map((p) => p.label) }).catch(() => null);
    if (el('q').value.trim() !== question) { setStatus('You kept typing — those suggestions were dropped.'); return; }
    if (!r?.ok) { setStatus(`${labelOf(refineBot)} gave no usable adjustments (${r?.error ?? 'no reply'}${r?.raw ? `: “${String(r.raw).replace(/\s+/g, ' ').slice(0, 90)}…”` : ''}).`); return; }
    analysisCache.set(askKey, r);
    if (r.intent) { intentMd = r.intent; el('intentmd').value = intentMd; chrome.storage.local.set({ intentMd, intentFor: question }); }
    const n = renderAnalysis(question, r);
    setStatus(`${labelOf(refineBot)} read it: ${n.prompts} targeted prompt${n.prompts === 1 ? '' : 's'}, ${n.questions} clarifying question${n.questions === 1 ? '' : 's'}, ${n.ideas} next idea${n.ideas === 1 ? '' : 's'}${r.intent ? '; intent updated' : ''}.`);
  } finally {
    autoInFlight = false;
    el('q').classList.remove('busy'); el('intentbox').classList.remove('busy');
    cb.classList.remove('chasing'); cb.disabled = false;
    scheduleAutoRefine(); // the text may have moved on meanwhile
  }
}
el('clarify').addEventListener('click', () => { clearTimeout(autoTimer); askAutoRefine(true); });

// "Prompts sent" panel (v0.68): exactly what the army typed into each bot's
// tab, newest first, live from the background's promptLog. The same text sent
// to several bots in one step (round 1) is listed once with every recipient.
function renderPromptLog(log) {
  const groups = [];
  for (const p of log ?? []) {
    const g = groups.find((x) => x.kind === p.kind && x.text === p.text && Math.abs(x.at - p.at) < 300000);
    if (g) g.bots.push(p.botId); else groups.push({ ...p, bots: [p.botId] });
  }
  const open = new Set([...document.querySelectorAll('#promptlog details[open]')].map((d) => d.dataset.k));
  el('promptcount').textContent = groups.length ? ` (${groups.length})` : '';
  el('promptlog').innerHTML = groups.length ? groups.reverse().map((g) => {
    const k = `${g.at}:${g.kind}`;
    return `<details data-k="${esc(k)}"${open.has(k) ? ' open' : ''}><summary>${new Date(g.at).toLocaleTimeString()} · ${esc(g.kind)} → ${esc(g.bots.map(labelOf).join(', '))} · ${g.text.length.toLocaleString()} chars${g.attachments ? ` + ${g.attachments} attachment${g.attachments > 1 ? 's' : ''}` : ''}</summary><pre class="sentprompt">${esc(g.text)}</pre></details>`;
  }).join('') : 'Nothing sent yet.';
}
chrome.storage.local.get('promptLog', (o) => renderPromptLog(o.promptLog));
chrome.storage.onChanged.addListener((ch, area) => { if (area === 'local' && ch.promptLog) renderPromptLog(ch.promptLog.newValue); });
el('promptclear').addEventListener('click', () => chrome.storage.local.set({ promptLog: [] }));
// The typed text struck through, each alternative a button that replaces it.
// (v0.75: superseded by renderAnalysis; kept for the refine-first path.)
function showSuggest(original, r) {
  const alts = [];
  if (r.refined && r.refined !== original) alts.push({ label: 'Sharper', text: r.refined });
  for (const x of r.readings) if (x.question && x.question !== original) alts.push({ label: x.reading || 'Another reading', text: x.question });
  const box = el('suggestbox');
  if (!alts.length) { box.hidden = true; return 0; }
  box.innerHTML = `<p class="rf-orig">${esc(original)}</p>` +
    alts.map((a, i) => `<button type="button" class="alt" data-alt="${i}" title="Put this in the question box"><small>${esc(a.label)}</small>${esc(a.text)}</button>`).join('') +
    `${r.notes ? `<p class="status">${esc(r.notes)}</p>` : ''}<div class="rf-actions"><button id="sg-keep" type="button" class="secondary">Keep mine</button></div>`;
  box.dataset.alts = JSON.stringify(alts.map((a) => a.text));
  box.dataset.original = original;
  box.hidden = false;
  return alts.length;
}
// PROMPT ANALYSIS (Bill, v0.75): what the refiner thinks the user wants,
// how clear the prompt is, more targeted prompts, clarifying questions that
// separate the directions, and the idea tree: next ideas (layer 1) and the
// intents beyond them (layer 2). The exact prompt handed to the refiner is
// shown underneath. Returns counts for the status line.
let shown = null; // the analysis on screen: { original, r }
function renderAnalysis(original, r) {
  // A reply from an older service worker (or an older cache entry) lacks the
  // v0.75 fields; fill them so the panel renders instead of throwing.
  r = { readings: [], clarify: [], nextIdeas: [], ...r };
  r.clarify = r.clarify.map((c) => ({ ...c, options: c?.options ?? [] }));
  r.nextIdeas = r.nextIdeas.map((n) => ({ ...n, intents: n?.intents ?? [] }));
  shown = { original, r };
  const box = el('suggestbox');
  const alts = [];
  if (r.refined && r.refined !== original) alts.push({ label: 'Most likely, made specific', text: r.refined });
  for (const x of r.readings) if (x.question && x.question !== original) alts.push({ label: (x.reading || 'Another direction') + (x.likelihood != null ? ` · ${x.likelihood}%` : ''), text: x.question });
  const h = r.clarity ?? (() => { const l = promptHeuristics(original); return { level: l.level, why: l.signals.map((s) => s.why).join('; ') }; })();
  const lvlCls = { clear: 'an-clear', 'somewhat open': 'an-open', vague: 'an-vague' }[h.level] ?? 'an-open';
  const crumbs = navPath.length
    ? `<div class="an-path"><span class="status">Path:</span> ${['start', ...navPath.map((p) => p.label)].map((x) => `<span class="an-crumb">${esc(x)}</span>`).join(' › ')} <button id="an-back" type="button" class="secondary">← Back</button></div>` : '';
  box.innerHTML = crumbs +
    `<div class="an-head"><span class="an-badge ${lvlCls}">${esc(h.level)}</span> ${esc(h.why || '')}</div>` +
    (r.intentLine ? `<p class="an-intent">${esc(labelOf(r.botId))} thinks you want to: <b>${esc(r.intentLine)}</b></p>` : '') +
    `<p class="rf-orig">${esc(original)}</p>` +
    (alts.length ? `<h4 class="an-h">More targeted prompts</h4>` + alts.map((a, i) =>
      `<button type="button" class="alt" data-alt="${i}" title="Put this in the question box"><small>${esc(a.label)}</small>${esc(a.text)}</button>`).join('') : '') +
    (r.clarify.length ? `<h4 class="an-h">Which do you mean?</h4>` + r.clarify.map((c, i) =>
      `<div class="an-q"><span>${esc(c.question)}</span> <span class="rf-chips">${c.options.map((o, j) =>
        `<button type="button" class="rf-chip" data-cq="${i}" data-co="${j}" title="Add this answer to the intent and ask again">${esc(o)}</button>`).join('')}</span></div>`).join('') : '') +
    (r.nextIdeas.length ? `<h4 class="an-h">Where this could go next <span class="status" style="display:inline">· pick an idea or an intent: it becomes the prompt and the tree grows from there</span></h4><div class="an-tree">` +
      r.nextIdeas.map((n, i) => `<div class="an-card">
        <button type="button" class="an-idea" data-ni="${i}" title="${esc(n.prompt)}"><small>next idea</small>${esc(n.idea)}</button>
        ${n.intents.map((x, j) => `<button type="button" class="an-int" data-ni="${i}" data-in="${j}" title="${esc(x.prompt)}"><small>likely intent</small>${esc(x.intent)}</button>`).join('')}
      </div>`).join('') + '</div>' : '') +
    (r.notes ? `<p class="status">${esc(r.notes)}</p>` : '') +
    (r.prompt ? `<details class="an-sent"><summary>Prompt handed to ${esc(labelOf(r.botId))} (${r.prompt.length.toLocaleString()} chars)${r.cached ? ' · answer reused, this exact prompt was sent before' : ''}</summary><pre class="sentprompt">${esc(r.prompt)}</pre></details>` : '') +
    `<div class="rf-actions"><button id="sg-keep" type="button" class="secondary">Keep mine</button></div>`;
  box.dataset.alts = JSON.stringify(alts.map((a) => a.text));
  box.dataset.original = original;
  box.hidden = false;
  paintIntentLine(r);
  return { prompts: alts.length, questions: r.clarify.length, ideas: r.nextIdeas.length };
}
// The intent panel's headline: what the refiner believes the user wants.
function paintIntentLine(r) {
  const line = el('intentline');
  if (!line) return;
  if (!r) { line.innerHTML = ''; return; }
  line.innerHTML = (r.intentLine ? `<b>${esc(labelOf(r.botId))} thinks you want to:</b> ${esc(r.intentLine)}` : '') +
    (r.clarity ? ` <span class="an-badge ${{ clear: 'an-clear', 'somewhat open': 'an-open', vague: 'an-vague' }[r.clarity.level] ?? 'an-open'}">${esc(r.clarity.level)}</span>` : '') +
    (navPath.length ? `<br><span class="status" style="display:inline">reached by: ${navPath.map((p) => esc(p.label)).join(' › ')}</span>` : '');
}
// Put one line into intent.md as the Goal (an intent the user picked), or
// as an answered open question (a clarifying answer).
function intentSet(kind, text) {
  let md = intentMd.trim() || '# Intent';
  if (!/^#\s*Intent/m.test(md)) md = '# Intent\n' + md;
  if (kind === 'goal') md = /^Goal:.*$/m.test(md) ? md.replace(/^Goal:.*$/m, 'Goal: ' + text) : md.replace(/^#\s*Intent.*$/m, (h) => h + '\nGoal: ' + text);
  else md += '\nClarified: ' + text;
  intentMd = md;
  el('intentmd').value = md;
  chrome.storage.local.set({ intentMd, intentFor: el('q').value.trim() });
}
// Walk the idea tree: the picked prompt replaces the user's, the step is
// remembered for Back, and the refiner reads the new prompt at once.
function navigateTo(label, prompt, goal) {
  navPath.push({ label, prompt: el('q').value.trim(), key: autoLastKey });
  el('q').value = prompt;
  if (goal) intentSet('goal', goal);
  syncGo();
  askAutoRefine(true);
}
el('suggestbox').addEventListener('click', (e) => {
  const r = shown?.r;
  const b = e.target.closest('.alt');
  if (b) {
    const alts = JSON.parse(el('suggestbox').dataset.alts || '[]');
    el('q').value = alts[Number(b.dataset.alt)] ?? el('q').value;
    autoLastText = el('q').value.trim(); // adopting a suggestion is not a reason to ask again
    el('suggestbox').hidden = true;
    syncGo();
    el('q').focus();
    return;
  }
  if (e.target.id === 'sg-keep') { el('suggestbox').hidden = true; return; }
  if (!r) return;
  // One refiner ask at a time (the pacing rule): picks wait for the reply.
  if (autoInFlight && e.target.closest('[data-cq], .an-idea, .an-int, #an-back')) { setStatus(`${labelOf(refineBot)} is still reading; pick again when it answers.`); return; }
  const chip = e.target.closest('[data-cq]');
  if (chip) {
    const c = r.clarify[Number(chip.dataset.cq)], o = c?.options[Number(chip.dataset.co)];
    if (!c || !o) return;
    intentSet('clarified', `${c.question} ${o}`);
    askAutoRefine(true);
    return;
  }
  const node = e.target.closest('.an-idea, .an-int');
  if (node) {
    const n = r.nextIdeas[Number(node.dataset.ni)];
    if (!n) return;
    if (node.dataset.in !== undefined) {
      const x = n.intents[Number(node.dataset.in)];
      if (x) navigateTo(x.intent, x.prompt, x.intent);
    } else navigateTo(n.idea, n.prompt, null);
    return;
  }
  if (e.target.id === 'an-back') {
    const prev = navPath.pop();
    if (!prev) return;
    el('q').value = prev.prompt;
    syncGo();
    const hit = analysisCache.get(prev.key);
    if (hit) { autoLastText = prev.prompt; autoLastKey = prev.key; renderAnalysis(prev.prompt, hit); setStatus('Back one step.'); }
    else askAutoRefine(true);
  }
});
// Instant clarity check (v0.75): local heuristics as you type, before any
// bot has read the prompt.
let clarityTimer = null;
function paintClarity() {
  const c = el('clarity');
  if (!c) return;
  const t = el('q').value.trim();
  if (!t) { c.innerHTML = ''; return; }
  const h = promptHeuristics(t);
  const cls = { clear: 'an-clear', 'somewhat open': 'an-open', vague: 'an-vague' }[h.level] ?? 'an-open';
  c.innerHTML = `<span class="an-badge ${cls}">${esc(h.level)}</span> ` + (h.signals.length ? esc(h.signals.map((s) => s.why).join(' · ')) : 'no ambiguity signals') +
    (h.level !== 'clear' ? ` <span class="status" style="display:inline">· ${autoRefine ? 'after a 5-second pause' : 'press Clarify Prompt and'} ${esc(labelOf(refineBot))} will suggest the directions it could lean</span>` : '');
}
el('refinebot').addEventListener('change', () => { refineBot = el('refinebot').value; chrome.storage.local.set({ refineBot }); });
el('intentmd').addEventListener('input', () => { intentMd = el('intentmd').value; chrome.storage.local.set({ intentMd }); });
el('intentclear').addEventListener('click', () => { clearIntent(); });
chrome.storage.local.get(['autoRefine', 'refineBot', 'intentMd', 'intentFor'], (o) => {
  if (o.refineBot) refineBot = o.refineBot;
  intentMd = o.intentMd || '';
  // Restore the intent ONLY for the question it was grown for. A fresh
  // console opened with ?q=<new question> (the KM handoff) must not inherit
  // the previous question's intent.md; and a restored intent arms the
  // session guard, so typing a DIFFERENT question clears it.
  const boxNow = el('q').value.trim();
  if (intentMd && boxNow && boxNow !== (o.intentFor || '')) {
    clearIntent();
  } else {
    el('intentmd').value = intentMd;
    if (intentMd && o.intentFor) dispatchedText = o.intentFor;
  }
  setAutoRefine(o.autoRefine !== false);
  syncRefineBot();
});

async function drawRoster(scout) {
  if (!adapters.length) {
    const { adapters: list } = await send({ cmd: 'listAdapters' });
    adapters = list;
    syncRefineBot();
  }
  const states = Object.fromEntries((scout ?? []).map((x) => [x.id, x]));
  const checkedNow = new Set([...document.querySelectorAll('#roster input:checked')].map((i) => i.value));
  const hasBoxes = !!document.querySelector('#roster input');

  el('roster').innerHTML = adapters.map((a) => {
    const st = a.id.startsWith('mock') ? { state: 'ready' } : (states[a.id] ?? { state: 'no-tab' });
    // Auto-enlist on the moment a bot becomes ready (unless the user opted it out).
    const isMock = a.id.startsWith('mock');
    // Mocks are NEVER auto-selected -- only an explicit user click checks them,
    // and that click state lives in checkedNow. Real bots auto-enlist when they
    // first come ready (firstCall) or transition into ready (became).
    const became = st.state === 'ready' && lastStates[a.id] && lastStates[a.id] !== 'ready';
    const firstCall = scout && !enlistedOnce && st.state === 'ready' && !isMock;
    const checked = isMock
      ? checkedNow.has(a.id)
      : (checkedNow.has(a.id) || ((became || firstCall) && !manualOff.has(a.id)));
    const lampCls = { ready: 'lamp-green', login: 'lamp-orange', 'no-tab': 'lamp-off', 'no-access': 'lamp-off' }[st.state] ?? 'lamp-off';
    const title = { ready: 'Signed in — ready to serve',
      login: 'Tab open but no composer — click to switch to the tab and sign in',
      'no-tab': 'Not open — click to open its tab in the background (you stay here); the chip lights up when it’s ready, or turns orange if it needs sign-in — click again then to go there',
      'no-access': 'Optional soldier — click to grant this site to the army (a one-time Chrome permission) and open its tab' }[st.state];
    const dis = st.state === 'ready' ? '' : ' disabled';
    return `<label class="bot-chip st-${st.state}${a.verified ? '' : ' unverified'}" data-bot="${esc(a.id)}"
      data-tab="${st.tabId ?? ''}" title="${esc(title)}">
      <span class="lamp ${lampCls}"></span>${logoOf(a.id)}
      <input type="checkbox" value="${esc(a.id)}"${checked ? ' checked' : ''}${dis}>
      ${esc(a.label)}</label>`;
  }).join('');
  for (const x of (scout ?? [])) lastStates[x.id] = x.state;
  if (scout) enlistedOnce = true;
  syncMockData();
  syncGo();
}

// Mock injection panels: one dashed textarea per selected mock. Values survive
// roster re-renders because the container lives outside #roster.
function syncMockData() {
  const box = el('mockdata');
  const checkedMocks = [...document.querySelectorAll('#roster input:checked')]
    .map((i) => i.value).filter((v) => v.startsWith('mock'));
  for (const id of checkedMocks) {
    if (!box.querySelector(`[data-mock="${id}"]`)) {
      const d = document.createElement('div');
      d.className = 'mockblock';
      d.innerHTML = `<label>${esc(labelOf(id))} will answer with (their words, credited to them):</label>
        <textarea data-mock="${id}" placeholder="Inject arbitrary — even contradictory — data here to watch the army filter it. Leave empty to use the mock page."></textarea>`;
      box.appendChild(d);
    }
  }
  for (const blk of [...box.querySelectorAll('.mockblock')]) {
    const id = blk.querySelector('textarea').dataset.mock;
    blk.style.display = checkedMocks.includes(id) ? '' : 'none';
  }
}

function syncGo() {
  const running = el('status').classList.contains('live');
  const picked = document.querySelectorAll('#roster input:checked').length;
  el('go').disabled = running || !el('q').value.trim() || picked < 2;
  el('go').title = !running && picked < 2
    ? `Needs two ready bots; ${picked} ticked. Grey chips are not open (click to open). Orange chips are open but no chat box was found (click to go there and sign in).`
    : '';
}

async function scoutLoop() {
  const r = await send({ cmd: 'scout' }).catch(() => null);
  if (r?.scout) await drawRoster(r.scout);
}
setInterval(scoutLoop, 4000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) scoutLoop(); });

const labelOf = (id) => adapters.find((a) => a.id === id)?.label ?? id;

// A bot's name as a link that focuses its army tab. Falls back to opening the
// bot's home page when the tab is gone (background handles both). Mocks have
// no real tab, so their names stay plain.
const botName = (id, tabId) =>
  id.startsWith('mock')
    ? `<b>${esc(labelOf(id))}</b>`
    : `<a class="botlink" href="#" data-bot="${esc(id)}"${tabId ? ` data-tab="${tabId}"` : ''} title="Switch to ${esc(labelOf(id))}'s tab">${esc(labelOf(id))}</a>`;

// Prose safety net for the no-anonymity rule: the prompt tells judges to name
// bots in prose, but a bot that says "Response A" anyway gets de-lettered here
// before display. Bracket tags like [A] are untouched -- they are machine-read.
const nameLetters = (text, labels) =>
  String(text ?? '').replace(/\bResponse ([A-Z])\b/g, (m0, L) => {
    const id = labels?.find((l) => l.letter === L)?.botId;
    return id ? labelOf(id) : m0;
  });

// Turn every URL in a string into a real link. Input is raw text; escaping
// happens here, so callers must NOT esc() it first.
const linkify = (s) => esc(s).replace(/\bhttps?:\/\/[^\s<>"')\]]+/g, (u) => {
  const url = u.replace(/[.,;:!?]+$/, '');
  return `<a href="${url}" target="_blank" rel="noreferrer">${url}</a>${u.slice(url.length)}`;
});
const logoOf = (id) => {
  const a = adapters.find((x) => x.id === id);
  if (!a || a.id.startsWith('mock')) return `<span class="chip">${esc((a?.label ?? id)[0] ?? '?')}</span>`;
  const host = new URL(a.home).hostname;
  return `<img class="logo" alt="" src="https://www.google.com/s2/favicons?domain=${host}&sz=32" data-fallback="${esc((a.label ?? id)[0])}">`;
};
// A favicon that fails to load becomes the bot's initial. Done here, not with
// an inline onerror=: the extension CSP blocks inline handlers (v0.68.1).
// 'error' does not bubble, so listen in the capture phase.
document.addEventListener('error', (e) => {
  if (e.target?.matches?.('img.logo')) e.target.replaceWith(e.target.dataset.fallback ?? '?');
}, true);

// ---- Attachments: files fan out to EVERY bot along with the question ----
// Held here as base64; startRun stashes them in storage so the background
// can hand them to each content script at ask time. Caps keep messaging
// sane: 10 files, 8MB each, 16MB total.
let attachments = [];
const ATT_MAX_COUNT = 10, ATT_MAX_FILE = 8 * 1024 * 1024, ATT_MAX_TOTAL = 16 * 1024 * 1024;
function renderAtt() {
  el('attlist').innerHTML = attachments.map((a, i) =>
    `<span class="attchip">${esc(a.name)} <span class="status">${a.size < 1024 * 1024 ? Math.max(1, Math.round(a.size / 1024)) + 'KB' : (a.size / 1048576).toFixed(1) + 'MB'}</span><button data-rm="${i}" type="button" title="remove">✕</button></span>`).join('');
}
// ---- Shrink-to-fit: rather than drop a file the caps would reject, we
// recompress it in-browser to land under the remaining budget — images via
// canvas, video via MediaRecorder (no external deps; same canvas approach the
// camera path already uses). Best-effort: anything we can't get under budget
// (or can't decode, like a PDF or zip) is skipped with a clear message. ----
const ATT_SHRINK_FLOOR = 256 * 1024; // not worth shrinking into < this much budget
const fmtSize = (n) => (n < 1024 * 1024 ? Math.max(1, Math.round(n / 1024)) + 'KB' : (n / 1048576).toFixed(1) + 'MB');
// Classify by MIME, falling back to extension: an OS-picked .MOV/.HEIC often
// arrives with an empty or non-web type, so type alone under-detects.
function mediaKind(file) {
  if (file.type.startsWith('image/')) return 'image';
  if (file.type.startsWith('video/')) return 'video';
  const ext = (file.name.match(/\.([^.]+)$/)?.[1] || '').toLowerCase();
  if (['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'heic', 'heif', 'tif', 'tiff'].includes(ext)) return 'image';
  if (['mov', 'mp4', 'm4v', 'webm', 'avi', 'mkv', 'mpg', 'mpeg', '3gp'].includes(ext)) return 'video';
  return null;
}

async function shrinkImage(file, budget) {
  const bmp = await createImageBitmap(file);
  // Most image oversize is pixels, not quality: cap the longest edge first,
  // then sweep quality, then step resolution down if still over.
  let scale = Math.max(bmp.width, bmp.height) > 2048 ? 2048 / Math.max(bmp.width, bmp.height) : 1;
  try {
    for (let step = 0; step < 6; step++) {
      const w = Math.max(1, Math.round(bmp.width * scale));
      const h = Math.max(1, Math.round(bmp.height * scale));
      const c = new OffscreenCanvas(w, h);
      c.getContext('2d').drawImage(bmp, 0, 0, w, h);
      for (const quality of [0.82, 0.68, 0.55, 0.42]) {
        const blob = await c.convertToBlob({ type: 'image/jpeg', quality });
        if (blob.size <= budget) return blob;
      }
      scale *= 0.75;
    }
    return null;
  } finally { bmp.close?.(); }
}

// One real-time re-encode pass: play the source, draw downscaled frames to a
// canvas, and record the canvas stream (plus the source's audio) to `budget`.
function recordVideoPass(v, w, h, mime, videoBps) {
  return new Promise((resolve) => {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d');
    const stream = c.captureStream(30);
    try {
      const src = v.captureStream?.() ?? v.mozCaptureStream?.();
      const audio = src?.getAudioTracks?.()[0];
      if (audio) stream.addTrack(audio);
    } catch { /* no audio track — record video only */ }
    let rec;
    try { rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: videoBps, audioBitsPerSecond: 64000 }); }
    catch { resolve(null); return; }
    const chunks = [];
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    rec.onstop = () => resolve(new Blob(chunks, { type: mime.split(';')[0] }));
    const draw = () => { if (v.ended || v.paused) return; ctx.drawImage(v, 0, 0, w, h); requestAnimationFrame(draw); };
    v.onended = () => { try { rec.stop(); } catch { /* already stopped */ } };
    v.currentTime = 0;
    v.play().then(() => { rec.start(); draw(); }).catch(() => resolve(null));
  });
}

async function shrinkVideo(file, budget) {
  const url = URL.createObjectURL(file);
  try {
    const v = document.createElement('video');
    v.src = url; v.muted = true; v.playsInline = true; v.preload = 'auto';
    await new Promise((res, rej) => { v.onloadedmetadata = () => res(); v.onerror = () => rej(new Error('decode')); });
    const dur = v.duration;
    if (!isFinite(dur) || dur <= 0) return null;
    // Downscale longest edge to 720p; keep even dimensions for the encoder.
    const scale = Math.max(v.videoWidth, v.videoHeight) > 720 ? 720 / Math.max(v.videoWidth, v.videoHeight) : 1;
    const w = Math.max(2, Math.round(v.videoWidth * scale / 2) * 2);
    const h = Math.max(2, Math.round(v.videoHeight * scale / 2) * 2);
    const mime = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4',
                  'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
                 .find((m) => MediaRecorder.isTypeSupported?.(m)) ?? 'video/webm';
    // Spend ~75% of budget on bits/sec, leaving headroom for container + audio.
    let bps = Math.max(120000, Math.floor((budget * 8 * 0.75) / dur));
    let blob = await recordVideoPass(v, w, h, mime, bps);
    // MediaRecorder honours the bitrate loosely; if we overshot, retry once
    // scaled to the miss.
    if (blob && blob.size > budget) {
      bps = Math.max(100000, Math.floor(bps * (budget / blob.size) * 0.85));
      blob = await recordVideoPass(v, w, h, mime, bps);
    }
    // A near-empty result means the browser couldn't decode the source (e.g. a
    // codec it lacks): the recorder captured blank frames. Reject it so the
    // caller skips rather than attaching a broken clip.
    if (blob && blob.size < 8192) return null;
    return blob;
  } finally { URL.revokeObjectURL(url); }
}

async function addFiles(files) {
  for (const f of files) {
    if (attachments.length >= ATT_MAX_COUNT) { setStatus(`Attachment cap: ${ATT_MAX_COUNT} files.`); break; }
    const used = attachments.reduce((s, a) => s + a.size, 0);
    const budget = Math.min(ATT_MAX_FILE, ATT_MAX_TOTAL - used);
    if (budget < ATT_SHRINK_FLOOR) { setStatus('16MB total attachment cap reached.'); break; }

    let file = f;
    if (f.size > budget) {
      const kind = mediaKind(f);
      if (!kind) { setStatus(`${f.name}: ${fmtSize(f.size)} over the ${fmtSize(budget)} limit and can't be compressed — skipped.`); continue; }
      setStatus(`${f.name}: ${fmtSize(f.size)} — shrinking ${kind} to fit…`, true);
      let blob = null;
      try { blob = kind === 'image' ? await shrinkImage(f, budget) : await shrinkVideo(f, budget); }
      catch { blob = null; }
      if (!blob || blob.size > budget) { setStatus(`${f.name}: couldn't get under the ${fmtSize(budget)} limit — skipped.`); continue; }
      const ext = blob.type.includes('mp4') ? 'mp4' : blob.type.includes('webm') ? 'webm' : blob.type.includes('jpeg') ? 'jpg' : 'bin';
      file = new File([blob], `${f.name.replace(/\.[^.]+$/, '')}.${ext}`, { type: blob.type });
      setStatus(`${f.name}: shrunk ${fmtSize(f.size)} → ${fmtSize(file.size)}.`);
    }
    const b64 = await new Promise((res) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.readAsDataURL(file); });
    attachments.push({ name: file.name, type: file.type || 'application/octet-stream', size: file.size, b64 });
  }
  renderAtt();
}
// Folder drops arrive as directory entries; flatten them to files.
async function collectEntry(entry, out) {
  if (!entry) return;
  if (entry.isFile) out.push(await new Promise((res) => entry.file(res)));
  else if (entry.isDirectory) {
    const rd = entry.createReader();
    let batch;
    do {
      batch = await new Promise((res) => rd.readEntries(res));
      for (const e of batch) await collectEntry(e, out);
    } while (batch.length && out.length < ATT_MAX_COUNT * 2);
  }
}
// PAGE-WIDE drop capture: without this, dropping a file anywhere but the
// dropzone (the question box, say) triggers Chrome's default and NAVIGATES
// to the file, blowing the console away. Any drop, anywhere on the page,
// becomes an attachment.
document.addEventListener('dragover', (e) => { e.preventDefault(); el('dropzone').classList.add('hot'); });
document.addEventListener('dragleave', (e) => { if (!e.relatedTarget) el('dropzone').classList.remove('hot'); });
document.addEventListener('drop', async (e) => {
  e.preventDefault();
  el('dropzone').classList.remove('hot');
  const out = [];
  for (const item of e.dataTransfer?.items ?? []) {
    const entry = item.webkitGetAsEntry?.();
    if (entry) await collectEntry(entry, out);
    else { const f = item.getAsFile?.(); if (f) out.push(f); }
  }
  if (out.length) await addFiles(out);
});
// Camera capture: photo straight into the query's attachments.
el('camerabtn').addEventListener('click', async () => {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: true });
    const wrap = document.createElement('div');
    wrap.id = 'camwrap';
    wrap.innerHTML = `<div id="cambox"><video autoplay playsinline></video>
      <div class="packet-bar"><button id="snap" type="button">Snap photo</button>
      <button id="camcancel" type="button" class="secondary">Cancel</button></div></div>`;
    document.body.appendChild(wrap);
    const video = wrap.querySelector('video');
    video.srcObject = stream;
    const done = () => { stream.getTracks().forEach((t) => t.stop()); wrap.remove(); };
    wrap.querySelector('#camcancel').onclick = done;
    wrap.querySelector('#snap').onclick = () => {
      const c = document.createElement('canvas');
      c.width = video.videoWidth || 640; c.height = video.videoHeight || 480;
      c.getContext('2d').drawImage(video, 0, 0);
      c.toBlob(async (blob) => {
        await addFiles([new File([blob], `camera-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.jpg`, { type: 'image/jpeg' })]);
        done();
      }, 'image/jpeg', 0.92);
    };
  } catch (err) { setStatus('Camera unavailable or permission denied: ' + err.message); }
});
el('pickfiles').addEventListener('click', () => el('fileinput').click());
el('fileinput').addEventListener('change', () => { addFiles([...el('fileinput').files]); el('fileinput').value = ''; });
// Pasting an image into the question box attaches it, like the bots' own UIs.
el('q').addEventListener('paste', (e) => {
  const files = [...(e.clipboardData?.files ?? [])];
  if (files.length) { e.preventDefault(); addFiles(files); }
});
document.addEventListener('click', (e) => {
  if (e.target?.dataset?.rm !== undefined && e.target.closest('#attlist')) {
    attachments.splice(Number(e.target.dataset.rm), 1);
    renderAtt();
  }
});

el('q').addEventListener('input', () => {
  syncGo();
  scheduleAutoRefine();
  clearTimeout(clarityTimer); clarityTimer = setTimeout(paintClarity, 250);
  // Typing by hand leaves the idea tree: the path restarts from here.
  if (navPath.length) { navPath = []; }
  // Suggestions belong to the text they were built for; a changed question
  // drops them until the refiner has read the new one.
  if (el('q').value.trim() !== el('suggestbox').dataset.original) el('suggestbox').hidden = true;
  // A NEW question after a dispatch starts a NEW session: the intent that
  // was grown for the dispatched question must not bleed into this one
  // (it used to persist unless the box passed through empty).
  const typed = el('q').value.trim();
  if (dispatchedText !== null && typed && typed !== dispatchedText) {
    clearIntent();
    dispatchedText = null;
  }
  // An emptied question box means the user is done with the last answer:
  // clear the report so a stale verdict never sits under a fresh question.
  // Never wipe mid-run — the live report belongs to the run, not the box.
  const running = el('status').classList.contains('live');
  if (!el('q').value.trim() && !running) {
    // Clearing the question starts over: the intent and the suggestions
    // belonged to the old question, so they go too.
    clearIntent();
    dropAttachments(true);
    dispatchedText = null;
    el('suggestbox').hidden = true;
    autoLastText = '';
    autoLastKey = '';
    navPath = [];
    paintIntentLine(null);
    if (lastRun) {
      lastRun = null;
      const out = el('out');
      out.innerHTML = '';
      out.dataset.runId = '';
    }
  }
});
document.addEventListener('change', (e) => {
  if (e.target.closest?.('#roster')) { syncMockData(); syncGo(); }
});

el('go').addEventListener('click', async () => {
  // The improvement panel is open? Then THIS button means "send what the
  // panel holds" (Bill's bug: after a refine, the big button went dead and
  // pressing it did nothing — the only live path was the panel's small
  // Send button; users press the big one).
  if (pendingRefine && !el('refinebox').hidden) {
    const sent = el('rfq')?.value.trim() || pendingRefine.original;
    el('q').value = sent;
    const rec = { ...pendingRefine, sent, botIds: undefined };
    dispatch(sent, pendingRefine.botIds, rec);
    return;
  }
  const question = el('q').value.trim();
  const botIds = [...document.querySelectorAll('#roster input:checked')].map((i) => i.value);
  if (!question) return setStatus('Type a question first.');
  if (botIds.length < 2) return setStatus('Pick at least two bots — one bot cannot rank itself.');

  el('go').disabled = true;
  // The Refiner picker names the ONE bot that reads questions (v0.72). Refine
  // first used to take the first selected bot instead, which made ChatGPT the
  // refiner on every run and taught its memory the refiner's JSON format.
  const direct = autorunDirect; autorunDirect = false;
  const refiner = (direct || !refineFirst) ? null
    : adapters.some((a) => a.id === refineBot && !a.id.startsWith('mock')) ? refineBot
    : botIds.find((id) => !id.startsWith('mock'));
  if (refiner) {
    setStatus(`Refining the question with ${labelOf(refiner)}…`, true);
    const r = await send({ cmd: 'refine', question, botId: refiner }).catch(() => null);
    if (r?.ok) {
      showRefine(question, r, botIds);
      setStatus(`${labelOf(refiner)} read the question — pick what to send, or press CHATBOTARMY to send the refined text.`);
      syncGo(); // the big button STAYS LIVE: pressing it sends the panel's text
      return; // dispatch also continues from the panel's buttons
    }
    setStatus(`Refinement failed (${r?.error ?? 'no reply'}) — sending the original.`);
  }
  dispatch(question, botIds, null);
});

async function dispatch(question, botIds, refine) {
  clearTimeout(autoTimer);
  el('suggestbox').hidden = true;
  el('refinebox').hidden = true;
  el('go').disabled = true;
  setStatus('Dispatching…', true);
  const mockAnswers = {};
  for (const ta of document.querySelectorAll('#mockdata textarea')) {
    if (botIds.includes(ta.dataset.mock) && ta.value.trim()) mockAnswers[ta.dataset.mock] = ta.value.trim();
  }
  const { runId } = await send({ cmd: 'startRun', question, botIds, mockAnswers, attachments, refine });
  dispatchedText = question; // the next DIFFERENT text in the box starts a fresh intent session
  dispatchedAtt = attachments.slice(); // ...and these files leave with it
  poll(runId);
  // bring the status board into view: it is what there is to watch now
  setTimeout(() => el('out').scrollIntoView({ behavior: 'smooth', block: 'start' }), 600);
}

// The refinement panel: the refiner's rewrite in an editable box, each
// alternate reading as a chip that loads its own rewrite, related questions
// as chips that append to the box. Send what is in the box, or the original.
let pendingRefine = null;
let autorunDirect = false; // one-shot: the next go-click dispatches without the refine panel
function showRefine(original, r, botIds) {
  pendingRefine = { botId: r.botId, tabId: r.tabId, original, refined: r.refined, readings: r.readings, assumptions: r.assumptions, related: r.related, notes: r.notes, botIds };
  const box = el('refinebox');
  const readings = r.readings.length
    ? `<h3>Could be read as</h3><div class="rf-chips">${r.readings.map((x, i) =>
        `<button type="button" class="rf-chip" data-reading="${i}" title="Load this reading into the box"><b>${i + 1}</b>${esc(x.reading)}</button>`).join('')}</div>`
    : '';
  const related = r.related.length
    ? `<h3>Related questions you may also want</h3><div class="rf-chips">${r.related.map((x, i) =>
        `<button type="button" class="rf-chip" data-related="${i}" title="Append to the question">+ ${esc(x)}</button>`).join('')}</div>`
    : '';
  const assumptions = r.assumptions.length
    ? `<h3>Assumed</h3><ul>${r.assumptions.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '';
  box.innerHTML = `
    <h3>${botName(r.botId, r.tabId)} read your question${r.notes ? ` — <span class="status" style="display:inline">${esc(r.notes)}</span>` : ''}</h3>
    <textarea id="rfq">${esc(r.refined || original)}</textarea>
    ${readings}${assumptions}${related}
    <div class="rf-actions">
      <button id="rf-send" type="button">Send this</button>
      <button id="rf-orig" type="button" class="secondary">Send original instead</button>
      <button id="rf-cancel" type="button" class="secondary">Cancel</button>
    </div>`;
  box.hidden = false;
  box.scrollIntoView({ behavior: 'smooth', block: 'center' });
}
el('refinebox').addEventListener('click', (e) => {
  if (!pendingRefine) return;
  const ta = el('rfq');
  const chip = e.target.closest('.rf-chip');
  if (chip?.dataset.reading !== undefined) {
    const x = pendingRefine.readings[Number(chip.dataset.reading)];
    ta.value = x.question || x.reading;
    return;
  }
  if (chip?.dataset.related !== undefined) {
    ta.value = ta.value.trimEnd() + '\n\nAlso: ' + pendingRefine.related[Number(chip.dataset.related)];
    return;
  }
  const record = (sent) => ({ ...pendingRefine, sent, botIds: undefined });
  if (e.target.id === 'rf-send') {
    const sent = ta.value.trim();
    if (!sent) return setStatus('The question box is empty.');
    el('q').value = sent;
    dispatch(sent, pendingRefine.botIds, record(sent));
  } else if (e.target.id === 'rf-orig') {
    dispatch(pendingRefine.original, pendingRefine.botIds, record(pendingRefine.original));
  } else if (e.target.id === 'rf-cancel') {
    el('refinebox').hidden = true;
    pendingRefine = null;
    setStatus('Cancelled.');
    syncGo();
  }
});

function setStatus(text, live = false) {
  el('status').textContent = text;
  el('status').className = 'status' + (live ? ' live' : '');
  el('go').classList.toggle('chasing', live); // border chaser = system heartbeat
}

// Status is ONE line, time-stamped, constantly rewritten -- never a log.
const mmss = (ms) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
function statusLine(run) {
  const t0 = Date.parse(run.startedAt) || Date.now();
  const over = run.phase === 'done' || run.phase === 'failed';
  const end = over && run.finishedAt ? Date.parse(run.finishedAt) : Date.now();
  const clock = mmss(end - t0);
  const stampT = new Date().toLocaleTimeString();
  if (over) {
    return `${stampT} · ${run.phase === 'done' ? `complete in ${clock}` : 'FAILED: ' + (run.error ?? 'unknown')}` +
      `${run.answeringMs ? ` — answers ${mmss(run.answeringMs)}` : ''}${run.synthesisMs ? ` · group ${mmss(run.synthesisMs)}` : ''}${run.aggVoteMs ? ` · agg vote ${mmss(run.aggVoteMs)}` : ''}`;
  }
  const mark = (id) => {
    if (run.phase === 'answering') {
      const a = run.answers?.[id];
      if (a) return a.ok ? '✓' : '✗';
      return run.launched?.[id] ? '…' : '·';
    }
    if (run.phase === 'aggvote') {
      const v = run.aggVotes?.[id];
      if (v) return v.parsed?.ok ? '✓✓✓' : '✗';
      return run.aggVoting?.[id] ? '…' : '·';
    }
    const b = run.ballots?.[id];
    if (b) return (b.parsed?.ok || b.synthesis) ? '✓✓' : '✗';
    return run.voting?.[id] ? '…' : '·';
  };
  const WORD = { answering: 'answering', synthesis: 'group round', citecheck: 'cite check', aggvote: 'aggregate vote' };
  const board = run.phase === 'citecheck'
    ? `${Object.keys(run.citeAudit ?? {}).length} URLs checked`
    : run.botIds.map((id) => `${labelOf(id)} ${mark(id)}`).join(' · ');
  return `${stampT} · ${clock} · ${WORD[run.phase] ?? run.phase} — ${board}`;
}

async function poll(runId) {
  const { run } = await send({ cmd: 'getRun', runId });
  if (!run) return setStatus('Run vanished.');
  render(run);
  const over = run.phase === 'done' || run.phase === 'failed';
  setStatus(statusLine(run), !over);
  if (over) { syncGo(); return; }
  setTimeout(() => poll(runId), 1200);
}

const CAUSE = {
  model_divergence: { name: 'Model divergence', who: 'on the models', why: 'Same question, same facts, different conclusion. This is the bias detector.' },
  genuine_contest:  { name: 'Genuine contest',  who: 'on the world',  why: 'No settled answer exists; experts disagree or the evidence is open.' },
  prompt_ambiguity: { name: 'Prompt ambiguity', who: 'on the question', why: 'They answered different questions. Reword and rerun.' },
  unclassified:     { name: 'Unclassified',     who: '',               why: 'The judge did not say why.' },
};
const LABEL_WORD = { settled: 'Settled', contested: 'Contested', scattered: 'Scattered', unmeasured: 'Unmeasured' };

// Failure codes, worded for humans. Specific beats short.
const ERRWORD = {
  TIMEOUT: 'timed out',
  SUBMIT_LOST: 'typed, never sent',
  SUBMIT_IGNORED: 'send click ignored',
  NO_SUBMIT: 'no send button',
  NO_REPLY_TIMEOUT: 'sent, reply never came',
  STILL_STREAMING: 'still generating at deadline',
  STREAMED_NO_CAPTURE: 'replied, capture failed',
  NO_RESPONSE: 'reply not captured',
  NO_INPUT: 'no composer found',
  LOGIN_REQUIRED: 'signed out — log in',
  NO_SCRIPT: 'could not inject',
  NO_CHANNEL: 'tab reloaded mid-ask',
  PASTE_REJECTED: 'paste rejected',
  SKIPPED_BUDGET: 'no time left',
  RATE_LIMITED: 'site usage limit hit',
  MSG_TOO_LONG: 'message over site limit',
  BLOCKED_BY_PAGE: 'blocked by dialog',
};

// THE DIFFUSION MAP (Bill's design, v0.21). Two views of one measurement.
// The band: the aspects of the answer on a horizontal strip, strongest
// alignment leftmost. Each aspect gets one dot PER BOT: agreeing dots stack
// into one bigger dot on the baseline (full agreement = a single fat dot), a
// slight difference sits slightly above, and a diametrically opposed view is
// a lone dot far from the grouping. The circle: the band rolled up, the
// most-aligned aspect at 12 o'clock, then clockwise by decreasing alignment.
// The tighter the circle, the more alignment; the more dots away from the
// center, the more disagreement. The % is measured, never self-reported.
function diffusionMap(dd, nameOfDot = (x) => x, ledsHtml = '', shards = []) {
  const { items } = dd;
  if (!items.length) return { top: '', band: '' };
  const SCOL = { agree: 'var(--lamp-green)', nuance: 'var(--lamp-orange)', oppose: 'var(--lamp-red)', silent: 'var(--dim)' };
  const n = items.length;
  const split = (it) => [it.dots.filter((d) => d.stance === 'agree'), it.dots.filter((d) => d.stance !== 'agree')];
  const stackTitle = (it, agree) => `${esc(it.name)} — ${agree.length} aligned${agree[0]?.response ? ` (${agree.map((d) => esc(nameOfDot(d.response))).join(', ')})` : ''}`;
  const dotTitle = (it, d) => `${esc(it.name)} — ${d.stance}${d.response ? `: ${esc(nameOfDot(d.response))}` : ''}`;

  // THE POSTAGE STAMP (Bill's design, v0.25): a perforated square holding a
  // ball. All agreeing positions across every aspect merge into ONE ball in
  // the center -- complete consensus is a single big ball, nothing else. Each
  // aspect where the bots diverged grows a SPINE out of the ball -- dots for
  // the dissenting bots, farther out the more opposed -- with the aspect's
  // name at the tip, so the dimension of disagreement is readable at a
  // glance. Full consensus looks like a ball; a contested answer looks like
  // a cactus.
  const S = 150, C = S / 2;
  let perf = '';
  for (let p = 16; p <= S - 16; p += 12) {
    for (const [x, y] of [[p, 11], [p, S - 11], [11, p], [S - 11, p]])
      perf += `<circle cx="${x}" cy="${y}" r="4" fill="var(--field)"/>`;
  }
  const allDots = items.flatMap((it) => it.dots);
  const agreeN = allDots.filter((d) => d.stance === 'agree').length;
  const agreeShare = allDots.length ? agreeN / allDots.length : 0;
  // Core (Bill's spec + design review v0.30): a solid ball scaled by the
  // SHARE of positions in agreement (share, not raw count, so N=2 and N=9
  // runs speak one visual language). Exponent 0.6 keeps drawn AREA nearly
  // perceptually honest (radius-proportional would exaggerate low agreement
  // by ~share^1.7). Color grades by alignment share: >80% bright green,
  // >60% green, 40-60% orange, <40% red.
  const ballR = Math.max(4.5, 36 * Math.pow(agreeShare, 0.6));
  const bucket = alignmentBucket(agreeShare);
  // Three-state color language (Bill's spec): green = strong agreement,
  // orange = contested, blue = diffused. Red is reserved for opposition
  // markers on the threads, never the core.
  const CORE_COL = { bright: '#45f08d', green: 'var(--lamp-green)', orange: 'var(--lamp-orange)', diffuse: '#5b8dd9' }[bucket];
  const agreedNames = items.filter((it) => it.dots.every((d) => d.stance === 'agree')).map((it) => it.name);
  // Severity-ordered: the worst disagreement owns 12 o'clock, matching the
  // band's left-to-right order of the same data.
  const SEV = { oppose: 3, nuance: 2, silent: 1, agree: 0 };
  const sevOf = (it) => Math.max(...it.dots.map((d) => SEV[d.stance] ?? 0));
  const devN = (it) => it.dots.filter((d) => d.stance !== 'agree').length;
  const divergent = items.filter((it) => it.dots.some((d) => d.stance !== 'agree'))
    .sort((a, b) => sevOf(b) - sevOf(a) || devN(b) - devN(a));
  const hasOppose = divergent.some((it) => it.dots.some((d) => d.stance === 'oppose'));
  const hasNuance = divergent.some((it) => it.dots.some((d) => d.stance === 'nuance'));
  // Silence is NOT conflict: when every deviation is mere non-coverage, the
  // core goes grey-dashed ("insufficient overlap"), never orange/red -- red
  // is reserved for actual contradiction. But silence must not WASH OUT
  // strong agreement either (found by the political test battery: one bot
  // REFUSING a settled question turned the stamp grey while 3 of 3
  // substantive answers fully agreed) -- so grey only renders when the
  // overlap is actually poor (alignment <= 60%).
  const allSilentOnly = divergent.length > 0 && !hasOppose && !hasNuance && agreeShare <= 0.6;
  const maxR = 52;
  // Each divergent aspect projects a spine outward -- a material difference.
  // Along it, bots sharing the SAME deviating view merge into ONE circle:
  // its distance from the core is the degree of disagreement (silent close,
  // nuance small and near, diametric opposition far), and its size is
  // proportional to how many bots hold that view.
  // CLAUDE-LOGO GEOMETRY (Bill's iteration, v0.33): the stamp reads like a
  // starburst. The CENTER CIRCLE is the consensus -- colored and sized by
  // its strength. Each dimension of dissent is a tapered VECTOR radiating
  // from the center: LENGTH = degree of dissent (didn't-cover short, nuance
  // mid, diametric opposition full reach), WIDTH at the base = how many
  // bots dissent there, COLOR = the worst stance on that dimension (grey
  // silent, orange nuance, red opposition). Full consensus is a pure disc;
  // a contested answer grows spikes; a diffused one is all starburst.
  const SEV_LEVEL = { silent: 0.3, nuance: 0.55, oppose: 1 };
  const STANCE_TIP = { silent: 'did not cover it', nuance: 'nuanced difference', oppose: 'DIAMETRICALLY OPPOSED' };
  const spines = divergent.map((it, i) => {
    const th = -Math.PI / 2 + (i / divergent.length) * 2 * Math.PI;
    const cos = Math.cos(th), sin = Math.sin(th);
    const span = Math.max(8, maxR - ballR - 2);
    const rest = it.dots.filter((d) => d.stance !== 'agree');
    const worstSt = rest.some((d) => d.stance === 'oppose') ? 'oppose'
      : rest.some((d) => d.stance === 'nuance') ? 'nuance' : 'silent';
    const L = ballR + 3 + SEV_LEVEL[worstSt] * span;
    const w0 = Math.min(6, 1.6 + 1.1 * rest.length);
    const r0 = Math.max(2, ballR - 1);
    const bx = C + cos * r0, by = C + sin * r0;
    const txp = C + cos * L, typ = C + sin * L;
    const px = -sin, py = cos;
    const who = rest.map((d) => d.response ? `${nameOfDot(d.response)} — ${STANCE_TIP[d.stance]}` : d.stance).join('; ');
    let g = `<polygon class="ray" points="${(bx + px * w0).toFixed(1)},${(by + py * w0).toFixed(1)} ${(bx - px * w0).toFixed(1)},${(by - py * w0).toFixed(1)} ${txp.toFixed(1)},${typ.toFixed(1)}" fill="${SCOL[worstSt]}" fill-opacity="${worstSt === 'silent' ? '.45' : '.9'}">
      <title>${esc(it.name)} — ${rest.length} bot${rest.length === 1 ? '' : 's'} dissent: ${esc(who)}</title></polygon>`;
    // The dimension's name at the vector tip -- you can READ where the
    // disagreement is. Staggered tip radii keep >6 labels apart.
    const stagger = divergent.length > 6 && i % 2 === 1 ? 8 : 0;
    const tip = Math.min(L + 5 + stagger, 58 + stagger);
    const tx = C + cos * tip, ty = C + sin * tip;
    const anchor = cos > 0.35 ? 'start' : cos < -0.35 ? 'end' : 'middle';
    const dy = sin > 0.5 ? 10 : sin < -0.5 ? -4 : 3;
    const label = it.name.length > 13 ? it.name.slice(0, 12) + '…' : it.name;
    g += `<text x="${tx.toFixed(1)}" y="${(ty + dy).toFixed(1)}" text-anchor="${anchor}" font-size="10" fill="var(--paper)" fill-opacity=".92" stroke="var(--field-2)" stroke-width="3" paint-order="stroke">${esc(label)}<title>${esc(it.name)} — disagreement here</title></text>`;
    return `<g>${g}</g>`;
  }).join('');
  // Core rendering: identity stroke so the nucleus reads as the nucleus even
  // at 0%; a soft glow marks the >80% bright tier (a size cue that survives
  // colorblindness). A lone dissenter's salience is carried by its red
  // vector -- opposition always draws the full-reach red spike.
  const coreFill = allSilentOnly ? 'var(--dim)' : CORE_COL;
  const coreTitle = allSilentOnly
    ? `${agreeN} of ${allDots.length} positions overlapped — no contradictions, incomplete coverage`
    : `Alignment ${Math.round(agreeShare * 100)}%: ${agreeN} of ${allDots.length} positions in agreement${agreedNames.length ? ` — full agreement on: ${esc(agreedNames.join(', '))}` : ''}`;
  const glow = bucket === 'bright' && !allSilentOnly
    ? `<circle cx="${C}" cy="${C}" r="${(ballR + 7).toFixed(1)}" fill="#45f08d" fill-opacity=".14"/>` : '';

  // THE COIN STAMP (Bill's design, v0.46): a full-width circle with a reeded
  // ridge like a quarter. Around the perimeter, a character-height band of
  // wedge segments -- one per chatbot, its NAME set along the rim, segment
  // background colored by participation across the run's rounds: answered
  // all = green, missed one = yellow, only one = orange, none = red. Inside
  // the coin is the consensus area: a center circle whose diameter is the
  // strength of the consensus, and each bot's points of disagreement drawn
  // as dots inside ITS OWN wedge of the annulus between core and rim.
  let stamp;
  if (shards.length >= 2) {
    const N2 = shards.length;
    const C2 = 75, Rc = 71, ringH = 13;
    const rIn = Rc - ringH;                      // inner edge of the name band
    const AA = (i) => -Math.PI / 2 + (i / N2) * 2 * Math.PI;
    const half = Math.PI / N2;
    const PX = (r, a) => (C2 + Math.cos(a) * r).toFixed(2);
    const PY = (r, a) => (C2 + Math.sin(a) * r).toFixed(2);
    // Reeded edge: the quarter's ridges, all the way round.
    let ridge = '';
    for (let k = 0; k < 96; k++) {
      const a = k * Math.PI * 2 / 96;
      ridge += `<line x1="${PX(Rc + 0.5, a)}" y1="${PY(Rc + 0.5, a)}" x2="${PX(Rc + 3, a)}" y2="${PY(Rc + 3, a)}" stroke="var(--dim)" stroke-width="1"/>`;
    }
    // Consensus core: diameter = strength of consensus, verdict-colored.
    const coreR = Math.max(9, (rIn - 7) * Math.pow(agreeShare, 0.6));
    const RINGCOL = (took, of) => took >= of ? 'var(--lamp-green)'
      : took / of >= 2 / 3 ? '#d4c04b' : took > 0 ? 'var(--lamp-orange)' : 'var(--lamp-red)';
    const segs = shards.map((sh, i) => {
      const a0 = AA(i) - half + 0.012, a1 = AA(i) + half - 0.012, mid = AA(i);
      const took = sh.took ?? 0, of = Math.max(1, sh.of ?? 3);
      const fill = RINGCOL(took, of);
      const mark = { refused: ' ⃠', failed: ' ✗' }[sh.cat] ?? '';
      const tip = { agree: 'in the consensus', nuance: 'nuanced difference', dissent: 'DIFFERENT ANSWER',
        oppose: 'opposed the consensus on key aspects', refused: 'REFUSED (policy)',
        failed: `NO ANSWER${sh.note ? ' — ' + sh.note : ''}`, unjudged: 'answered; not judged' }[sh.cat];
      const title = `<title>${esc(sh.label)} — answered ${took} of ${of} rounds · ${esc(tip)}${sh.align != null ? ` · alignment ${Math.round(sh.align * 100)}%` : ''}</title>`;
      // Annulus sector, filled with the participation color.
      const seg = `<path class="coin-seg" data-bot="${esc(sh.id)}" data-credit="${took}/${of}"
        d="M ${PX(rIn, a0)} ${PY(rIn, a0)} L ${PX(Rc, a0)} ${PY(Rc, a0)}
           A ${Rc} ${Rc} 0 0 1 ${PX(Rc, a1)} ${PY(Rc, a1)}
           L ${PX(rIn, a1)} ${PY(rIn, a1)} A ${rIn} ${rIn} 0 0 0 ${PX(rIn, a0)} ${PY(rIn, a0)} Z"
        fill="${fill}" stroke="var(--field-2)" stroke-width="1.2">${title}</path>`;
      // The name along the rim, riding the RADIAL MIDDLE of the band so the
      // letters are surrounded by the segment's color on every side (Bill's
      // spec). Bottom-half segments get a reversed arc so the text stays
      // upright and readable.
      const bottom = Math.sin(mid) > 0.15;
      const rt = (rIn + Rc) / 2;
      const arc = bottom
        ? `M ${PX(rt, a1)} ${PY(rt, a1)} A ${rt} ${rt} 0 0 0 ${PX(rt, a0)} ${PY(rt, a0)}`
        : `M ${PX(rt, a0)} ${PY(rt, a0)} A ${rt} ${rt} 0 0 1 ${PX(rt, a1)} ${PY(rt, a1)}`;
      const label = `<defs><path id="coinarc${i}" d="${arc}"/></defs>
        <text font-size="8.5" font-weight="700" fill="#10181c" letter-spacing=".04em" dominant-baseline="central">
        <textPath href="#coinarc${i}" startOffset="50%" text-anchor="middle" dominant-baseline="central">${esc(sh.label)}${mark}${title}</textPath></text>`;
      // Points of disagreement: this bot's deviating aspects, as dots in the
      // part of ITS wedge not taken up by the consensus core.
      const devs = (sh.devs ?? []).slice(0, 6);
      const dIn = coreR + 5.5, dOut = rIn - 5.5;
      const dots = devs.map((d, j) => {
        const rd = dOut <= dIn ? (dIn + dOut) / 2 : dIn + (dOut - dIn) * ((j + 1) / (devs.length + 1));
        const spread = Math.min(half * 0.72, 0.5);
        const ad = mid + (devs.length > 1 ? (j - (devs.length - 1) / 2) * (2 * spread) / (devs.length - 1) : 0);
        return `<circle class="coin-dot" data-bot="${esc(sh.id)}" data-stance="${esc(d.stance)}"
          cx="${PX(rd, ad)}" cy="${PY(rd, ad)}" r="3" fill="${SCOL[d.stance] ?? 'var(--dim)'}" stroke="var(--field-2)" stroke-width="1">
          <title>${esc(sh.label)} — ${esc(d.aspect)}: ${esc(d.stance === 'oppose' ? 'OPPOSED the group' : d.stance === 'nuance' ? 'nuanced difference' : 'did not cover it')}</title></circle>`;
      }).join('');
      // Faint divider spoke from core to band keeps wedge ownership readable.
      const spoke = `<line x1="${PX(coreR + 1, a0 - 0.012)}" y1="${PY(coreR + 1, a0 - 0.012)}" x2="${PX(rIn, a0 - 0.012)}" y2="${PY(rIn, a0 - 0.012)}" stroke="var(--rule)" stroke-width="1" stroke-opacity=".5"/>`;
      return `<g>${seg}${label}${spoke}${dots}</g>`;
    }).join('');
    stamp = `<svg viewBox="0 0 150 150" width="180" height="180" role="img" aria-label="consensus coin">
      ${ridge}
      <circle cx="${C2}" cy="${C2}" r="${Rc}" fill="var(--field-2)" stroke="var(--rule)" stroke-width="1.2"/>
      ${glow.replaceAll(`cx="${C}"`, `cx="${C2}"`).replaceAll(`cy="${C}"`, `cy="${C2}"`)}
      <circle class="core" cx="${C2}" cy="${C2}" r="${coreR.toFixed(1)}" fill="${coreFill}" fill-opacity="${allSilentOnly ? '.85' : '.97'}"
        stroke="var(--rule)" stroke-width="1.25"${allSilentOnly ? ' stroke-dasharray="3 2"' : ''}>
        <title>${coreTitle}</title></circle>
      ${segs}</svg>`;
  } else {
    // Fallback (runs saved before per-bot shards existed): the starburst.
    stamp = `<svg viewBox="-52 -14 ${S + 104} ${S + 28}" width="210" height="145" role="img" aria-label="consensus stamp">
    <rect x="10" y="10" width="${S - 20}" height="${S - 20}" fill="var(--field-2)" stroke="var(--rule)"/>
    ${perf}
    ${glow}${spines}
    <circle class="core" cx="${C}" cy="${C}" r="${ballR.toFixed(1)}" fill="${coreFill}" fill-opacity="${allSilentOnly ? '.8' : '.95'}"
      stroke="var(--rule)" stroke-width="1.25"${allSilentOnly ? ' stroke-dasharray="3 2"' : ''}>
      <title>${coreTitle}</title></circle></svg>`;
  }
  const circle = stamp;

  // The horizontal band the circle is rolled from. Full console width: the
  // viewBox is a canonical 1040 units (≈1px per unit at console width, so
  // the 9px type stays 9px) and the columns SPREAD to fill it, however many
  // aspects there are. Labels wrap onto two lines; nothing clips.
  const W = 1040, pad = 70;
  const step = n > 1 ? (W - 2 * pad) / (n - 1) : 0;
  const BASE = 50, H = 82;
  const marks = items.map((it, i) => {
    const x = pad + i * step;
    const [agree, rest] = split(it);
    let g = `<line x1="${x - 16}" y1="${BASE}" x2="${x + 16}" y2="${BASE}" stroke="var(--rule)" stroke-width="1.5"/>`;
    if (agree.length) {
      const dr = 2.2 + Math.min(4, agree.length * 0.9);
      g += `<circle cx="${x}" cy="${(BASE - dr).toFixed(1)}" r="${dr.toFixed(1)}" fill="${SCOL.agree}" fill-opacity=".9"><title>${stackTitle(it, agree)}</title></circle>`;
    }
    rest.forEach((d, j) => {
      const y = BASE - 7 - d.level * 30 - j * 5;   // nuance slightly up, opposition far away
      const dx = (j - (rest.length - 1) / 2) * 6;
      g += `<circle cx="${x + dx}" cy="${y.toFixed(1)}" r="2.6" fill="${SCOL[d.stance]}" fill-opacity=".9"><title>${dotTitle(it, d)}</title></circle>`;
    });
    // Wrapped, never clipped: two 9px lines at a word break.
    const trunc = (s, m) => (s.length > m ? s.slice(0, m - 1) + '…' : s);
    let l1 = it.name, l2 = '';
    if (it.name.length > 15) {
      const words = it.name.split(/\s+/);
      if (words.length > 1) {
        let acc = words[0];
        for (const w of words.slice(1)) { if ((acc + ' ' + w).length <= Math.ceil(it.name.length / 2)) acc += ' ' + w; else break; }
        l1 = acc; l2 = it.name.slice(acc.length).trim();
      }
    }
    const maxCh = Math.max(14, Math.floor((step || W - 2 * pad) / 5.6));
    const text = `<text x="${x}" y="${BASE + 14}" text-anchor="middle" font-size="9" fill="var(--paper)" fill-opacity=".85">${esc(trunc(l1, maxCh))}</text>` +
      (l2 ? `<text x="${x}" y="${BASE + 25}" text-anchor="middle" font-size="9" fill="var(--paper)" fill-opacity=".85">${esc(trunc(l2, maxCh))}</text>` : '');
    return `<g>${g}${text}<title>${esc(it.name)}</title></g>`;
  }).join('');
  const band = `<svg class="dm-band" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="diffusion band">
    ${marks}</svg>`;

  // WHO deviated, in words -- the dots name their bots on hover, but the
  // question "which bot broke from the group, and how?" deserves plain text.
  const STANCE_WORD = { oppose: 'OPPOSED the group', nuance: 'nuanced difference', silent: "didn't cover it" };
  const devLines = items.map((it) => {
    const by = {};
    for (const d of it.dots) if (d.stance !== 'agree' && d.response) (by[d.stance] ??= []).push(nameOfDot(d.response));
    const parts = ['oppose', 'nuance', 'silent'].filter((s) => by[s])
      .map((s) => `<span class="dev-${s}">${esc(by[s].join(', '))}</span> — ${STANCE_WORD[s]}`);
    return parts.length ? `<li><b>${esc(it.name)}:</b> ${parts.join(' · ')}</li>` : '';
  }).filter(Boolean).join('');
  const deviations = devLines
    ? `<ul class="deviations">${devLines}</ul>`
    : (items.some((it) => it.dots.some((d) => d.stance !== 'agree'))
      ? `<p class="legend">Deviating dots above are from a run saved before per-bot stances were recorded — hover a dot for what is known.</p>` : '');

  // Split delivery (Bill's layout, v0.26): the stamp, LEDs, and confidence
  // stay at the top beside the answer's headline; the horizontal strip moves
  // BELOW the Army answer at full console width so its labels are readable,
  // with its legend directly underneath.
  // The one-word verdict under the stamp: the three states, in their colors.
  const STATE = allSilentOnly ? ['LOW OVERLAP', 'var(--dim)']
    : bucket === 'orange' ? ['CONTESTED', 'var(--lamp-orange)']
    : bucket === 'diffuse' ? ['DIFFUSED', '#5b8dd9']
    : ['STRONG AGREEMENT', bucket === 'bright' ? '#45f08d' : 'var(--lamp-green)'];
  return {
    top: `<div class="diffmap" title="ChatBot Army consensus coin — the rim band names each chatbot; its segment color is participation: green = answered every round, yellow = missed one, orange = only one, red = none (⃠ = refused for policy, ✗ = no answer). The center circle is the consensus — bigger = stronger (green = strong agreement, orange = contested, blue = diffused). Dots inside a chatbot's wedge are ITS points of disagreement: red = opposed, orange = nuance, grey = didn't cover. LEDs beside: did each chatbot answer.">
      <div class="dm-left">${circle}<div class="dm-state" style="color:${STATE[1]}">${STATE[0]}</div></div>
      <div class="dm-side">${ledsHtml}<div class="dm-conf" title="Answer spread: mean distance between the chatbots' positions across every aspect, counted from the judges' per-bot stances (0% = identical answers, 100% = diametrically opposed everywhere). Never self-reported."><b>${dd.spread ?? '—'}%</b>answer spread</div>
      <div class="dm-conf" title="Share of all per-bot positions that agree with the group, counted from the same stance data."><b>${dd.aligned ?? '—'}%</b>positions aligned</div></div>
    </div>`,
    band: `<div class="dm-bandrow" title="The strip the stamp is rolled from: one column per aspect of the answer, strongest alignment leftmost.">${band}
      ${deviations}
      <p class="legend">← strongest alignment first &nbsp;·&nbsp;
        <span class="seg-swatch" style="background:var(--lamp-green)"></span>dot on the line = agreement (bigger = more aligned) &nbsp;·&nbsp;
        <span class="seg-swatch" style="background:var(--dim)"></span>just above = didn't cover this aspect &nbsp;·&nbsp;
        <span class="seg-swatch" style="background:var(--lamp-orange)"></span>higher = nuanced difference &nbsp;·&nbsp;
        <span class="seg-swatch" style="background:var(--lamp-red)"></span>far above = opposed view &nbsp;·&nbsp;
        in the coin: rim segment color = rounds answered (green all / yellow / orange / red none) · dots in a bot's wedge = its disagreements</p>
    </div>`,
  };
}

// Consensus at a glance: one block per bot, colored by the majority-judged
// verdict on its answer. A green cluster means the army converged; red blocks
// name exactly who broke away. Clicking a block switches to that bot's tab.
function consensusBar(run, m) {
  const per = m?.perBot ?? {};
  const failed = m?.failed ?? [];
  if (!Object.keys(per).length && !failed.length) return '';
  const WORD = { agree: 'same conclusion', reasoning: 'same conclusion, different reasoning',
    dissent: 'DIFFERENT conclusion', refused: 'refused', unjudged: 'not judged', failed: 'never answered' };
  const tabOf = (id) => run.answers?.[id]?.tabId;
  const segs = [];
  for (const st of ['agree', 'reasoning', 'dissent', 'refused', 'unjudged'])
    for (const [id, p] of Object.entries(per)) if (p.status === st) segs.push([id, st]);
  for (const id of failed) segs.push([id, 'failed']);
  const body = segs.map(([id, st]) =>
    `<span class="seg seg-${st}" data-bot="${esc(id)}" data-tab="${tabOf(id) ?? ''}" title="${esc(labelOf(id))} — ${WORD[st]}. Click to switch to its tab.">${logoOf(id)}</span>`).join('');
  const present = [...new Set(segs.map(([, st]) => st))];
  const key = present.map((st) => `<span class="seg-swatch seg-${st}"></span>${WORD[st]}`).join(' &nbsp; ');
  return `<div class="consensus">${body}</div><p class="legend">${key}</p>`;
}

let lastRun = null; // latest rendered run, for the debug-copy instrument

function render(run) {
  lastRun = run;
  const out = el('out');
  // Re-rendering wipes <details> open state; snapshot and restore it so a
  // panel the user opened stays open while the run keeps polling underneath.
  const openKeys = new Set([...out.querySelectorAll('details[open][data-k]')].map((d) => d.dataset.k));
  const closedKeys = new Set([...out.querySelectorAll('details:not([open])[data-k]')].map((d) => d.dataset.k));
  out.dataset.runId = run?.id ?? '';
  const answers = Object.values(run.answers ?? {});
  const ballots = Object.values(run.ballots ?? {});
  const res = run.result;
  const m = res?.agreement;
  const runOver = run.phase === 'done' || run.phase === 'failed';
  const nOk = answers.filter((x) => x.ok && x.text).length;

  let html = '';

  // ABOVE THE FOLD: the army answer, then the honesty stamp. Rule: anything
  // that changes trust in the answer sits here; anything that merely
  // elaborates (distinctions, citations) sits behind a click.
  let loneClaims = null; // set while rendering the hero, consumed by the spotlight
  let deadCites = null;  // citations in the Army answer that failed the link check
  if (res?.ranked?.length) {
    const winnerId = res.ranked[0].botId;
    const clean = (b) => b.structured && b.synthesis;
    // The Army answer is the winner of the ROUND-3 AGGREGATE VOTE; the
    // response-vote winner (winnerId) stays as instrumentation. Fallbacks:
    // no aggregate vote -> response-vote winner's aggregate -> any clean one.
    const aggWin = res.aggregate?.ranked?.[0]?.botId;
    let author = aggWin ?? winnerId;
    let hb = ballots.find((b) => b.rankerId === author && clean(b));
    if (!hb) { author = winnerId; hb = ballots.find((b) => b.rankerId === winnerId && clean(b)); }
    if (!hb) { const alt = ballots.find(clean); if (alt) { hb = alt; author = alt.rankerId; } }
    if (!hb) {
      html += `<div id="hero"><h2>ChatBot Army answer</h2>
        <p class="status">All ${nOk} bot${nOk === 1 ? '' : 's'} answered the question — what failed is the GROUP round: no judge returned machine-readable JSON, so no Army aggregate could be assembled. Their raw group replies are in “Aggregate answers” below (marked not machine-readable), and the round-2 packet lets you finish by hand. The parser now repairs common JSON slips (echoed // comments, trailing commas, stray newlines) — a rerun usually fixes this.</p>
        <p class="stamp">${esc(honestyStamp(m, labelOf))}</p>
        ${consensusBar(run, m)}</div>`;
    }
    if (hb) {
      const toBot = (letter) => hb.labels?.find((l) => l.letter === letter)?.botId ?? letter;
      const N = hb.labels?.length ?? nOk;
      // Claim-level agreement: each [A] / [B,C,D] tag becomes logo chips plus
      // an n/N badge -- unanimous claims and single-model claims look different.
      const tagChips = (escaped) => escaped.replace(/\[([A-Z](?:\s*,\s*[A-Z])*)\]/g, (_, ls) => {
        const ids = [...new Set(ls.split(',').map((x) => toBot(x.trim())))];
        const n = ids.length;
        const cls = n >= N ? 'all' : (n === 1 ? 'one' : 'most');
        const chips = ids.map((id) => `<span class="cite-tag" title="${esc(labelOf(id))}">${logoOf(id)}</span>`).join('');
        return `<span class="claim claim-${cls}" title="${n} of ${N} responses make this claim">${chips}<span class="backing">${n}/${N}</span></span>`;
      });
      const tabOf = (id) => run.answers?.[id]?.tabId;
      const dists = (hb.distinctions ?? []).map((d) =>
        `<li>${logoOf(toBot(d.source))}${botName(toBot(d.source), tabOf(toBot(d.source)))}: ${esc(d.point)}</li>`).join('');

      // Claims backed by exactly one bot -- fed to the spotlight below.
      const singles = [...hb.synthesis.matchAll(/\[([A-Z])\]/g)].map((mm) => toBot(mm[1]));
      if (singles.length) loneClaims = { kind: 'lone_claims', n: singles.length, bots: [...new Set(singles)] };

      // Citations the ARMY ANSWER leans on that failed the link check.
      const deadUsed = [...new Set([...extractUrls(hb.synthesis),
        ...(hb.citations ?? []).flatMap((c) => extractUrls(String(c.cite)))])]
        .filter((u) => ['dead', 'unreachable'].includes((run.citeAudit ?? {})[u]?.state));
      if (deadUsed.length) deadCites = { kind: 'dead_cite', urls: deadUsed };

      // Key citations: the judge orders citations most-load-bearing first, so
      // the top external ones surface in the hero itself -- along with chips
      // for every bot whose OWN answer contained that source.
      const botsCiting = (cite) => {
        const mUrl = String(cite).match(/https?:\/\/[^\s<>"')\]]+/);
        if (!mUrl) return [];
        const bare = mUrl[0].replace(/[.,;:!?]+$/, '').replace(/^https?:\/\//, '').replace(/\/+$/, '');
        const host = bare.split('/')[0];
        const okA = answers.filter((x) => x.ok && x.text);
        const exact = okA.filter((x) => x.text.includes(bare));
        return (exact.length ? exact : okA.filter((x) => x.text.includes(host))).map((x) => x.botId);
      };
      // Citation audit badges: liveness (and relevance, when the optional
      // permission let us read the page) rendered beside every checked URL.
      const audit = run.citeAudit ?? {};
      const citeBadge = (cite) => {
        const u = extractUrls(String(cite ?? ''))[0];
        const a = u && audit[u];
        if (!a) return '';
        const MARK = { alive: ['✓ live', 'cc-ok'], reachable: ['✓ reachable', 'cc-ok'],
          dead: ['✗ dead link', 'cc-bad'], unreachable: ['✗ unreachable', 'cc-bad'] };
        const [word, cls] = MARK[a.state] ?? ['? unchecked', 'cc-meh'];
        const rel = a.relevance === 'related' ? ' · content related'
          : a.relevance === 'unclear' ? ' · content match unclear' : '';
        const how = a.httpStatus ? `HTTP ${a.httpStatus}` : 'reachability only — grant Full Cite Checks for status + content';
        const relNote = a.relevance !== 'unchecked' ? `; relevance heuristic vs the claim: ${a.relevance}` : '';
        return ` <span class="citecheck ${cls}" title="Checked by the extension: ${esc(how)}${esc(relNote)}">${word}${rel}</span>`;
      };
      const audEntries = Object.values(audit);
      const audOk = audEntries.filter((a) => ['alive', 'reachable'].includes(a.state)).length;
      const audBad = audEntries.filter((a) => ['dead', 'unreachable'].includes(a.state)).length;
      const audUnclear = audEntries.filter((a) => a.relevance === 'unclear').length;
      const audLine = audEntries.length
        ? `<p class="legend">Citation check: ${audEntries.length} URL${audEntries.length === 1 ? '' : 's'} — ${audOk} live/reachable${audBad ? `, <span class="err">${audBad} dead/unreachable</span>` : ''}${audUnclear ? `, ${audUnclear} content-match unclear` : ''} · fed to the judges before the aggregate vote</p>`
        : '';

      const cites = (hb.citations ?? []).map((c, i) => {
        const cite = String(c.cite ?? '');
        const who = /^[A-Z]$/.test(cite.trim())
          ? `${logoOf(toBot(cite.trim()))}${botName(toBot(cite.trim()), tabOf(toBot(cite.trim())))}`
          : linkify(cite) + citeBadge(cite);
        return `<li value="${i + 1}">${who} — ${linkify(c.supports ?? '')}</li>`;
      }).join('');

      const keyCites = (hb.citations ?? []).filter((c) => !/^[A-Z]$/.test(String(c.cite ?? '').trim())).slice(0, 2);
      const keyHtml = keyCites.map((c) => {
        const bots = [...new Set(botsCiting(c.cite))];
        const chips = bots.map((id) => `<span class="cite-tag" title="${esc(labelOf(id))}'s answer carries this source">${logoOf(id)}</span>`).join('');
        return `<div class="keycite">${linkify(String(c.cite))}${citeBadge(c.cite)}
          <span class="kc-supports">— ${linkify(c.supports ?? '')}</span>
          ${bots.length ? `<span class="kc-bots">carried by ${chips}<span class="backing">${bots.length}/${N}</span></span>` : ''}</div>`;
      }).join('');

      // Answer LEDs, one per enlisted bot: green = answered completely,
      // yellow = answered somewhat (a short-outlier reply, or the judges
      // couldn't read it), red = did not answer the query (failed or
      // refused). The favicon IS the LED, ringed in its color, so a glance
      // says whether the whole army actually reported in.
      const okLens = answers.filter((x) => x.ok && x.text).map((x) => x.text.length).sort((a, b) => a - b);
      const medLen = okLens.length ? okLens[Math.floor(okLens.length / 2)] : 0;
      const ledFor = (id) => {
        const a = run.answers?.[id];
        const p = m?.perBot?.[id];
        if (!a?.ok) return ['led-red', 'did not answer'];
        if (p?.status === 'refused' || a.refused) return ['led-red', 'replied but refused the query'];
        if (a.nonresponsive) return ['led-red', 'replied without addressing the query'];
        if (medLen && a.text.length < medLen * 0.35) return ['led-yellow', 'answered somewhat — well under the run median length'];
        if (run.ballots?.[id] && !run.ballots[id].structured) return ['led-yellow', 'answered, but its group-round reply was unstructured'];
        return ['led-green', 'answered completely'];
      };
      const ledsHtml = `<div class="ledrow">` + run.botIds.map((id) => {
        const [cls, why] = ledFor(id);
        return `<span class="ledwrap ${cls}" title="${esc(labelOf(id))} — ${esc(why)}">${logoOf(id)}</span>`;
      }).join('') + `</div>`;

      const dd = diffusionData(hb.aspects ?? [], N);
      // Shards for the SHATTER stamp: one labeled wedge per enlisted bot,
      // its condition diagnosed in priority order -- no answer (with the
      // failure code) beats refusal beats dissent beats nuance beats agree.
      const align = perBotAlignment(dd.items);
      const letterOf = (id) => hb.labels?.find((l) => l.botId === id)?.letter;
      // Participation only counts rounds that actually HAPPENED (a run that
      // legitimately skips the aggregate election must not paint everyone
      // yellow): round 1 always, rounds 2/3 when anyone reached them.
      const anyBallots = Object.keys(run.ballots ?? {}).length > 0;
      const anyAgg = Object.keys(run.aggVotes ?? {}).length > 0;
      const shards = run.botIds.map((id) => {
        const a = run.answers?.[id];
        const p = m?.perBot?.[id];
        const al = align[letterOf(id)];
        let cat;
        if (!a?.ok) cat = 'failed';
        else if (p?.status === 'refused' || a.refused) cat = 'refused';
        else if (a.nonresponsive) cat = 'failed';
        else if (p?.status === 'dissent') cat = 'dissent';
        else if (al && al.worst === 'oppose') cat = 'oppose';
        else if (al && al.worst === 'nuance') cat = 'nuance';
        else if (al || p?.status === 'agree' || p?.status === 'reasoning') cat = 'agree';
        else cat = 'unjudged';
        const parts = [
          [true, !!(a?.ok && !a.refused && !a.nonresponsive)],
          [anyBallots, !!(run.ballots?.[id] && (run.ballots[id].structured || run.ballots[id].parsed?.ok))],
          [anyAgg, !!(run.aggVotes?.[id]?.parsed?.ok)],
        ].filter(([h]) => h);
        // This bot's points of disagreement, for the dots in its coin wedge.
        const devs = dd.items.flatMap((it) => (it.dots ?? [])
          .filter((d) => d.response === letterOf(id) && d.stance !== 'agree')
          .map((d) => ({ aspect: it.name, stance: d.stance })));
        return { id, label: labelOf(id), cat, align: al?.align ?? null, devs,
          took: parts.filter(([, ok]) => ok).length, of: parts.length,
          note: !a?.ok ? (ERRWORD[a?.error] ?? a?.error ?? 'failed') : (a?.nonresponsive ? 'non-responsive' : '') };
      });
      const dm = diffusionMap(dd, (letter) => labelOf(toBot(letter)), ledsHtml, shards);
      // The report opens like a report: who was asked, who answered, then
      // the consensus best answer -- the ChatBot Army brand up front.
      const NUMWORD = ['Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];
      const w = (k) => NUMWORD[k] ?? String(k);
      html += `<div id="hero">
        <h2>ChatBot Army answer</h2>
        <p class="lead">${w(run.botIds.length)} chatbots were asked${run.attachmentCount ? ` (with ${run.attachmentCount} attachment${run.attachmentCount === 1 ? '' : 's'})` : ''} and ${w(nOk).toLowerCase()} answered with the following consensus best answer:</p>
        ${dm.top}
        <div class="answer">${tagChips(linkify(nameLetters(hb.synthesis, hb.labels)))}</div>
        ${dm.band}
        <p class="stamp"><span class="pill pill-${esc(m?.label ?? 'unmeasured')}">${esc(LABEL_WORD[m?.label] ?? 'Unmeasured')}</span> ${
          dd.spread != null ? `<span class="conf">${dd.spread}% spread · ${dd.aligned}% aligned</span> · ` : ''} ${esc(honestyStamp(m, labelOf))}</p>
        ${consensusBar(run, m)}
        ${keyCites.length ? `<div class="keycites"><span class="kc-head">Key citation${keyCites.length > 1 ? 's' : ''}</span>${keyHtml}</div>` : ''}
        ${audLine}
        <p class="legend">Claim backing: <span class="claim claim-all"><span class="backing">${N}/${N}</span></span> unanimous &nbsp;
          <span class="claim claim-most"><span class="backing">2/${N}</span></span> some &nbsp;
          <span class="claim claim-one"><span class="backing">1/${N}</span></span> a single bot</p>
        <details data-k="hero:more"><summary>Distinctions, citations, and who wrote this</summary>
          ${dists ? `<ul class="dist">${dists}</ul>` : ''}
          ${cites ? `<div class="stats" style="border:0;padding-top:.2rem">Citations, most load-bearing first:</div><ol class="cites">${cites}</ol>` : ''}
          <div class="stats">${answers.length} competed ·
            army answer: ${logoOf(author)}${botName(author, tabOf(author))}'s aggregate${
              res.aggregate?.ranked?.[0]?.botId === author
                ? ` — winner of the aggregate vote (Borda ${res.aggregate.ranked[0].score})`
                : ' (no aggregate vote this run — response-vote fallback)'} ·
            response-vote winner: ${logoOf(winnerId)}${botName(winnerId, tabOf(winnerId))}</div>
        </details>
      </div>`;

      // OUTLIERS: every bot that broke from the group, named, with its exact
      // deviation -- aspect stances from the winning judge, conclusion-level
      // verdicts from the whole panel, and the bot's stated position where a
      // divergence recorded one. Sorted most deviant first.
      const perBotDev = {};
      for (const it of dd.items) for (const d of it.dots) {
        if (d.stance !== 'agree' && d.response) {
          const id = toBot(d.response);
          ((perBotDev[id] ??= { oppose: [], nuance: [], silent: [] })[d.stance]).push(it.name);
        }
      }
      const positions = {};
      for (const dv of hb.divergences ?? []) for (const side of dv.sides ?? [])
        for (const letter of side.letters ?? []) {
          const id = toBot(letter);
          (positions[id] ??= []).push({ point: dv.point, position: side.position });
        }
      const vStatus = m?.perBot ?? {};
      const outlierIds = [...new Set([
        ...Object.keys(perBotDev),
        ...Object.entries(vStatus).filter(([, p]) => ['dissent', 'reasoning', 'refused'].includes(p.status)).map(([id]) => id),
        ...answers.filter((x) => x.ok && (x.refused || x.nonresponsive)).map((x) => x.botId),
      ])];
      const devScore = (id) => {
        const d = perBotDev[id] ?? { oppose: [], nuance: [], silent: [] };
        const st = vStatus[id]?.status;
        return d.oppose.length * 3 + (st === 'dissent' ? 4 : st === 'refused' ? 3 : st === 'reasoning' ? 1 : 0)
          + d.nuance.length + d.silent.length * 0.5;
      };
      const outlierRows = outlierIds.sort((a, b) => devScore(b) - devScore(a)).map((id) => {
        const d = perBotDev[id] ?? { oppose: [], nuance: [], silent: [] };
        const st = vStatus[id]?.status;
        const bits = [];
        if (st === 'dissent') bits.push(`<span class="dev-oppose">reached a DIFFERENT CONCLUSION than the group</span> (per ${vStatus[id].dissent} of ${vStatus[id].judges} judges)`);
        else if (st === 'reasoning') bits.push('same conclusion, different reasoning');
        if (st === 'refused' || run.answers?.[id]?.refused) bits.push(`<span class="dev-oppose">REFUSED to answer</span>${st === 'refused' ? ' (per the judges)' : ' (detected in its reply)'}`);
        if (run.answers?.[id]?.nonresponsive) bits.push(`<span class="dev-oppose">NON-RESPONSIVE</span> — replied without addressing the query`);
        if (d.oppose.length) bits.push(`<span class="dev-oppose">opposed the group on:</span> ${esc(d.oppose.join(', '))}`);
        if (d.nuance.length) bits.push(`<span class="dev-nuance">nuanced difference on:</span> ${esc(d.nuance.join(', '))}`);
        if (d.silent.length) bits.push(`<span class="dev-silent">did not cover:</span> ${esc(d.silent.join(', '))}`);
        const quotes = (positions[id] ?? []).slice(0, 2)
          .map((q) => `<div class="ol-quote">on “${esc(q.point)}”: “${esc(q.position)}”</div>`).join('');
        return `<li class="outlier">${logoOf(id)}${botName(id, tabOf(id))} — ${bits.join(' · ')}${quotes}</li>`;
      }).join('');
      html += `<fieldset class="outliers"><legend>Outliers — who broke from the group, and how</legend>
        ${outlierRows ? `<ul>${outlierRows}</ul>` : '<p class="status">None. Every bot aligned with the group on every dimension this run.</p>'}
        <p class="legend">Aspect stances per the winning judge (${esc(labelOf(author))}); conclusion verdicts per the whole panel. Deviation is direction-blind here — the bias ledger says whether it repeats across runs.</p>
      </fieldset>`;
    }
  }

  // Live status board: colored lamps per bot per phase. Essential while the
  // run is going; elaboration once it is over, so it collapses on completion.
  if (run.botIds?.length) {
    const now = Date.now();
    const lamp = (state, txt) => {
      const cls = { ready:'lamp-green', running:'lamp-yellow', failed:'lamp-red',
                    waiting:'lamp-orange', done:'lamp-done' }[state];
      const glyph = state === 'done' ? '✓' : '';
      return `<span class="lamp ${cls}" title="${state}">${glyph}</span>${txt ? `<span class="lamptext">${esc(txt)}</span>` : ''}`;
    };
    const elapsed = (t) => t ? Math.max(0, Math.round((now - t) / 1000)) + 's' : '';

    // A cell is EMPTY until its bot has actually done something: no lamp
    // before launch, yellow while working, green the moment the answer is in.
    const blank = '<span class="cell-empty" title="not started yet">·</span>';
    const rowFor = (id) => {
      const a = run.answers?.[id];
      let ans, failed = false;
      if (a) {
        if (a.ok && a.refused) ans = lamp('failed', 'REFUSED the query');
        else if (a.ok && a.nonresponsive) ans = lamp('failed', 'NON-RESPONSIVE (did not address the query)');
        else if (a.ok && a.responseVia === 'image') ans = lamp('answered', `answered with ${a.images} image${a.images === 1 ? '' : 's'}, no text (open the tab)`);
        else if (a.ok && a.attachFailed) ans = lamp('waiting', 'answered — attachments did NOT land');
        else if (a.ok) {
          // Stage stats (Bill, v0.50.1): hover an answered cell for where the
          // time went — page load, directed paste, send, reply.
          const st = a.stats;
          const sec = (ms) => (ms > 0 ? (ms / 1000).toFixed(1) + 's' : '—');
          const statTitle = st?.totalMs
            ? ` title="answered in ${sec(st.totalMs)} — load ${sec(st.loadMs)} · paste ${sec(st.pasteMs)} · send ${sec(st.sendMs)} · reply ${sec(st.replyMs)}"`
            : '';
          const inner = runOver ? lamp('done') : lamp('ready', 'answered');
          ans = st?.totalMs ? `<span${statTitle}>${inner}${runOver ? ` <span class="lamptext">${sec(st.totalMs)}</span>` : ''}</span>` : inner;
        }
        else { ans = lamp('failed', ERRWORD[a.error] ?? a.error ?? 'failed'); failed = true; }
      }
      else if (run.launched?.[id]) ans = lamp('running', elapsed(run.launched[id]));
      else ans = blank;

      const b = run.ballots?.[id];
      let vote;
      if (b) {
        // Honest cell (Bill's catch): "has some text" is NOT a green check.
        // Green = clean structured JSON; orange = malformed JSON but the
        // ranking was salvaged; red = malformed with no usable ballot.
        if (b.structured) vote = lamp('done');
        else if (b.parsed?.ok) vote = lamp('waiting', 'malformed JSON — ranking salvaged');
        else if (b.synthesis) { vote = lamp('failed', 'malformed JSON — prose only, no ballot'); failed = true; }
        else { vote = lamp('failed', b.error ? (ERRWORD[b.error] ?? b.error) : 'unparseable'); failed = true; }
      }
      else if (run.voting?.[id]) vote = lamp('running', elapsed(run.voting[id]));
      else if (a && !a.ok) vote = lamp('failed', 'sat out');
      else vote = blank;

      const v = run.aggVotes?.[id];
      let agg;
      if (v) {
        if (v.parsed?.ok) agg = lamp('done');
        else { agg = lamp('failed', v.error ? (ERRWORD[v.error] ?? v.error) : 'unparseable'); failed = true; }
      }
      else if (run.aggVoting?.[id]) agg = lamp('running', elapsed(run.aggVoting[id]));
      else if (a && !a.ok) agg = lamp('failed', 'sat out');
      else agg = blank;

      // A failed bot's row switches to its tab: the evidence (a prompt still
      // sitting in the composer, a login wall, an uncaptured reply) is there.
      const diag = failed && a?.tabId && !id.startsWith('mock');
      const title = diag
        ? `Click to switch to ${labelOf(id)}'s tab and diagnose the failure`
        : `Click to open this bot's reply/failure detail`;
      return `<tr class="statrow" data-bot="${esc(id)}"${diag ? ` data-tab="${a.tabId}" data-diag="1"` : ''} title="${esc(title)}">
        <td class="who">${esc(labelOf(id))}${diag ? ' ↗' : ''}</td><td>${ans}</td><td>${vote}</td><td>${agg}</td></tr>`;
    };

    // Pipeline stepper with a countdown on the timed stage.
    const budget = run.roundBudgetMs ?? 120000;
    const left = (t0) => t0 ? Math.max(0, Math.ceil((budget - (now - t0)) / 1000)) : null;
    const okCount = nOk;
    const stages = [
      ['Dispatch', true, ''],
      ['Answering', run.phase !== 'answering' ? 'done' : 'on',
        run.phase === 'answering' ? `${okCount}/${run.botIds.length} · ${left(run.roundStartedAt)}s left` : `${okCount}/${run.botIds.length}`],
      ['Group answers', run.phase === 'synthesis' ? 'on' : (['citecheck', 'aggvote', 'done', 'failed'].includes(run.phase) ? 'done' : 'off'),
        run.phase === 'synthesis' ? `${Object.keys(run.ballots ?? {}).length}/${okCount} · ${left(run.synthStartedAt)}s left` : ''],
      ['Cite check', run.phase === 'citecheck' ? 'on' : (['aggvote', 'done', 'failed'].includes(run.phase) ? 'done' : 'off'),
        ['citecheck', 'aggvote', 'done'].includes(run.phase) && run.citeAudit ? `${Object.keys(run.citeAudit).length} URLs` : ''],
      ['Aggregate vote', run.phase === 'aggvote' ? 'on' : (runOver ? 'done' : 'off'),
        run.phase === 'aggvote' ? `${Object.keys(run.aggVotes ?? {}).length} in · ${left(run.aggStartedAt)}s left` : ''],
      ['Verdict', run.phase === 'done' ? 'done' : (run.phase === 'failed' ? 'failed' : 'off'), run.phase === 'failed' ? 'failed' : ''],
    ];
    const stepper = stages.map(([name, st, note], i) => {
      const cls = st === 'on' ? 'st-on' : (st === 'done' || st === true ? 'st-done' : 'st-off');
      const mark = st === 'done' || st === true ? '✓ ' : '';
      return `<span class="${cls}">${i + 1} ${mark}${esc(name)}${note ? ` (${esc(note)})` : ''}</span>`;
    }).join(' → ');

    // Failures are CATEGORIZED at harvest, not just counted: each failed bot
    // is shown with its diagnosed cause (timed out, send click ignored, site
    // limit hit, ...) so the summary reads as a diagnosis, not a body count.
    const failedIds = answers.filter((x) => !x.ok).map((x) => x.botId);
    const causeOf = (id) => {
      const a = run.answers?.[id];
      return ERRWORD[a?.error] ?? a?.error ?? 'failed';
    };
    const failedNamed = failedIds.map((id) => `${labelOf(id)}: ${causeOf(id)}`).join('; ');
    const refusedIds = answers.filter((x) => x.ok && x.refused).map((x) => x.botId);
    const nonrespIds = answers.filter((x) => x.ok && x.nonresponsive).map((x) => x.botId);
    const malformedIds = Object.values(run.ballots ?? {}).filter((b) => !b.structured && (b.parsed?.ok || b.synthesis)).map((b) => b.rankerId);
    html += `<details class="board" data-k="status" ${!runOver || run.phase === 'failed' ? 'open' : ''}>
      <summary>ChatBot Army status — ${okCount}/${run.botIds.length} answered${malformedIds.length ? `, ${malformedIds.length} malformed group repl${malformedIds.length === 1 ? 'y' : 'ies'} (${esc(malformedIds.map(labelOf).join(', '))})` : ''}${refusedIds.length ? `, ${refusedIds.length} REFUSED (${esc(refusedIds.map(labelOf).join(', '))})` : ''}${nonrespIds.length ? `, ${nonrespIds.length} non-responsive (${esc(nonrespIds.map(labelOf).join(', '))})` : ''}${failedIds.length ? `, ${failedIds.length} failed (${esc(failedNamed)})` : ''}</summary>
      <div id="stepper">${stepper}</div>
      <table class="matrix statusboard"><thead><tr><th class="who">Bot</th><th>Answer</th><th>Group answer</th><th>Agg vote</th></tr></thead>
      <tbody>${run.botIds.map(rowFor).join('')}</tbody></table>
      <p class="status">${okCount}/${run.botIds.length} answered · need 2 to reach the group round${
        run.phase === 'failed' ? ' — fix the failures below, or copy the round-2 packet and finish by hand' : ''}</p>
      <p class="legend">
        <span class="cell-empty">·</span> not started &nbsp;
        <span class="lamp lamp-yellow"></span>working &nbsp;
        <span class="lamp lamp-green"></span>answered &nbsp;
        <span class="lamp lamp-red"></span>failed &nbsp;
        <span class="lamp lamp-done">✓</span>done
      </p>
      <p class="packet-bar"><button id="copy-debug" type="button" class="secondary">Copy run debug JSON</button>
        <span class="status">the full run record — answers, raw ballots, votes, failure forensics — for diagnosing anything that looks wrong</span></p>
    </details>`;
  }


  // SPOTLIGHT: the unexpected, hunted on every finished run. Anything out of
  // the norm -- a lone dissenter, an outlier answer, a vote/substance split --
  // gets named here instead of hiding in the tables below.
  if (runOver && res?.ranked?.length) {
    const tabOf = (id) => run.answers?.[id]?.tabId;
    const sur = findSurprises({ answers, ballots, result: res, agreement: m, launched: run.launched ?? {} });
    if (loneClaims) sur.push(loneClaims);
    if (deadCites) sur.push(deadCites);
    for (const [id, place] of Object.entries(res.aggregate?.selfPlace ?? {}))
      if (place === 1) sur.push({ kind: 'agg_self_vote', bots: [id], won: res.aggregate.ranked?.[0]?.botId === id });
    if (sur.length) {
      const nm = (ids) => ids.map((id) => `${logoOf(id)}${botName(id, tabOf(id))}`).join(', ');
      const WORDS = {
        lone_dissent: (s) => `${nm(s.bots)} stood alone against every other judged conclusion. The lone dissenter is occasionally the only one that is right — read its answer before trusting the majority.`,
        refused: (s) => `${nm(s.bots)} refused to answer while the rest did — a safety edge, or a question worth rewording.`,
        nonresponsive: (s) => `${nm(s.bots)} replied without addressing the query — a greeting, counter-question, or echo. Counted as non-responsive, not as an answer.`,
        long: (s) => `${nm(s.bots)} wrote ${s.x}× the median answer length — unique depth or padding; worth a skim.`,
        short: (s) => `${nm(s.bots)} answered with just ${s.x}% of the median length — either it cut to the bone or it missed the question.`,
        slow: (s) => `${nm(s.bots)} took ${s.x}s against a ~${s.m}s median — throttling, deep reasoning, or a stuck stream.`,
        credit_split: (s) => `Vote/substance split: ${nm([s.bots[0]])} won the vote, but the group answers borrowed most from ${nm([s.bots[1]])}.`,
        no_first: (s) => `${nm(s.bots)} topped the Borda count without a single first-place vote — the compromise nobody loved and nobody hated.`,
        self_vote: (s) => `⭐ Self-vote: ${nm(s.bots)} ranked its own answer #1${s.won
          ? ' — and the rest of the army independently agreed. It won on their votes alone; self-votes are shown, never counted.'
          : ' — but the rest of the army did not follow. Confidence or ego? The bias ledger will tell over time.'}`,
        agg_self_vote: (s) => `⭐ Election self-vote: ${nm(s.bots)} ranked its own AGGREGATE first${s.won
          ? ' — and won the election. Self-votes COUNT in the final election: every bot casts a full ranking, so one bias is one voice among many.'
          : ' — but the rest of the army outvoted it. Self-votes count in the election; dilution across all judges is the defense.'}`,
        dead_cite: (s) => `${s.urls.length} citation${s.urls.length === 1 ? '' : 's'} in the Army answer failed the link check (${s.urls.slice(0, 2).map((u) => esc(u)).join(', ')}${s.urls.length > 2 ? ', …' : ''}) — the judges were told before voting, but click before you lean on those points.`,
        lone_claims: (s) => `${s.n} claim${s.n === 1 ? '' : 's'} in the army answer rest${s.n === 1 ? 's' : ''} on a single bot (${nm(s.bots)}) — check the 1/N tags in the answer before leaning on them.`,
      };
      html += `<fieldset class="spotlight"><legend>Spotlight — out of the ordinary this run</legend>
        <ul>${sur.map((x) => `<li>${(WORDS[x.kind] ?? (() => esc(x.kind)))(x)}</li>`).join('')}</ul>
      </fieldset>`;
    }
  }

  // BELOW THE FOLD, FIRST: the disagreements, each with its cause.
  if (res?.ranked?.length) html += divergence(run, ballots, m);

  if (res?.ranked?.length) {
    const spreadPct = m?.spreadPct ?? 0;
    const contested = m ? m.label !== 'settled' : res.consensus.spread > 0.75;
    const of = m ? m.judged + m.refused : 0;
    const firsts = Object.entries(m?.firstPlace ?? {}).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
    html += `<fieldset><legend>Verdict</legend>
      <div class="readout">
        <div class="${contested ? 'contested' : 'agree'}">
          <b>${esc(LABEL_WORD[m?.label] ?? 'Unmeasured')}</b>measured, not self-reported</div>
        <div class="${contested ? 'contested' : 'agree'}">
          <b>${m ? `${m.sameConclusion} of ${of}` : '—'}</b>same conclusion</div>
        <div class="${contested ? 'contested' : 'agree'}">
          <b>${spreadPct}%</b>answer spread</div>
        <div><b>${firsts.length ? firsts.map(([id, n]) => `${esc(labelOf(id))} ${n}`).join(' – ') : '—'}</b>first-place votes</div>
        <div><b>${res.consensus.ballots}</b>ballots counted${m?.failed?.length ? ` · ${m.failed.length} never answered` : ''}</div>
        ${res.aggregate?.ranked?.length ? `<div><b>${res.aggregate.ranked
          .map((r) => `${labelOf(r.botId)} ${r.score}${res.aggregate.selfPlace?.[r.botId] === 1 ? '⭐' : ''}`)
          .join(' – ')}</b>final election — picks the ChatBot Army answer (⭐ self-vote, counted: all bots vote, one bias is diluted)</div>` : ''}
        ${res.credits && Object.keys(res.credits).length ? `<div><b>${
          Object.entries(res.credits).sort((a,b)=>b[1]-a[1])
            .map(([id,n])=>`${labelOf(id)}×${n}`).join(' ')
        }</b>credited in group answers</div>` : ''}
      </div>
      ${matrix(run, res)}
      <p class="status">${
        m?.label === 'scattered'
          ? 'No majority conclusion. Treat every answer above as one opinion and read the divergence section first.'
          : contested
          ? 'A majority agrees, but not everyone. A lone dissenter can be the one that is right — read its position in the divergence section before trusting the vote.'
          : 'The bots broadly agree. That is weak evidence of a good answer, not proof — they share training data and can be wrong together.'
      }</p>
    </fieldset>`;
  }

  const synths = ballots.filter((b) => b.synthesis);
  if (synths.length) {
    html += `<fieldset><legend>Aggregate answers</legend>` + synths
      .map((b) => {
        const toBot = (letter) => labelOf(b.labels?.find((l) => l.letter === letter)?.botId ?? letter);
        const credited = [...new Set([...(b.finalSources ?? []), ...(b.aspects ?? []).flatMap((a) => a.sources ?? [])])];
        const credLine = credited.length ? `<p class="status">Assimilated from: ${esc(credited.map(toBot).join(', '))}</p>` : '';
        const aspects = (b.aspects ?? []).map((a) =>
          `<tr><td class="who">${esc(a.aspect)}</td><td>${esc(a.answer)}</td><td>${esc(a.agreement)}</td><td>${esc((a.sources ?? []).map(toBot).join(', '))}</td></tr>`).join('');
        const verdicts = (b.verdicts ?? []).map((v) =>
          `${esc(toBot(v.response))}: ${v.conclusion}${v.conclusion === 'same' && v.reasoning === 'different' ? ' (different reasoning)' : ''}`).join(' · ');
        const extras =
          (verdicts ? `<p class="status">Verdicts on each response: ${verdicts}</p>` : '') +
          (b.divergences?.length ? `<p class="status err">Divergences flagged: ${esc(b.divergences.map((d) => d.point).join(' | '))}</p>` : '') +
          (b.caveats?.length ? `<p class="status">Verify yourself: ${esc(b.caveats.join(' | '))}</p>` : '');
        return `<details data-k="syn:${esc(b.rankerId)}" ${synths.length === 1 ? 'open' : ''}>
          <summary>${esc(labelOf(b.rankerId))}'s ${b.structured ? 'synthesis' : `group reply — <span class="err">not machine-readable (JSON parse failed)</span>`}</summary>
          <pre>${esc(nameLetters(b.synthesis, b.labels))}</pre>
          ${credLine}
          ${aspects ? `<table class="matrix"><thead><tr><th class="who">Aspect</th><th>Answer</th><th>Agreement</th><th>From</th></tr></thead><tbody>${aspects}</tbody></table>` : ''}
          ${extras}</details>`;
      })
      .join('') + `</fieldset>`;
  }

  // Pre-dispatch refinement, kept with the results: what was asked, what the
  // front-desk bot read into it, and what actually went out.
  const rf = run.refine;
  if (rf) {
    const changed = rf.sent !== rf.original;
    html += `<details data-k="refine" open><summary>Question refinement — ${esc(labelOf(rf.botId))} read the question first${changed ? ', and the question was changed' : '; sent as typed'}</summary>
      <div class="rf-diff">${changed ? `<p class="rf-orig">${esc(rf.original)}</p>` : ''}<p>${esc(rf.sent)}</p></div>
      ${rf.readings?.length ? `<p class="status">Readings: ${rf.readings.map((x, i) => `<b>${i + 1}</b> ${esc(x.reading)}`).join(' · ')}</p>` : ''}
      ${rf.assumptions?.length ? `<p class="status">Assumed: ${esc(rf.assumptions.join(' · '))}</p>` : ''}
      ${rf.related?.length ? `<p class="status">Related: ${rf.related.map((x) => esc(x)).join(' · ')}</p>` : ''}
      ${rf.notes ? `<p class="status">Note: ${esc(rf.notes)}</p>` : ''}
    </details>`;
  }

  // SELF-IMPROVING PROMPT LOOP: judges are invited to complain about OUR
  // instructions (prompt_feedback in their ballots). Their complaints land
  // here, pointing at the editable prompt files where the fix goes.
  const fb = ballots.filter((b) => b.feedback?.length);
  if (fb.length) {
    html += `<details data-k="promptfb" open><summary>Prompt feedback — ${fb.length} judge${fb.length === 1 ? '' : 's'} suggest${fb.length === 1 ? 's' : ''} improving the prompts</summary>
      <ul class="dist">${fb.map((b) => b.feedback.map((f) => `<li><b>${esc(labelOf(b.rankerId))}:</b> ${esc(f)}</li>`).join('')).join('')}</ul>
      <p class="status">These are the bots' complaints about the army's own instructions. Fold accepted fixes into ext/prompts/query_prompt.md, aggregate_prompt.md, or final_prompt.md (note the change in the file's changelog comment) and Reload From Disk.</p>
    </details>`;
  }

  html += answers
    .map((a) => {
      if (!a.ok) {
        const HINTS = {
          NO_INPUT: 'The composer never appeared. Most likely the tab is on a login or consent page — click into it, sign in, and rerun.',
          NO_SCRIPT: 'Could not inject into the tab. Open it manually, make sure it loaded, and rerun.',
          NO_CHANNEL: 'The tab redirected or reloaded mid-ask. Open it, let it settle on the chat page, and rerun.',
          DUPLICATE: 'This exact text was already sent to this bot once and got no reply then. The army never sends the same text to the same bot twice; change the wording to ask again.',
          PASTE_REJECTED: 'The editor refused the pasted text three times. Click into the composer once by hand, then rerun.',
          TIMEOUT: 'No completed response was detected before the deadline. If you can see an answer in the tab, the response selector has rotted — see the README repair guide.',
          SUBMIT_LOST: 'The prompt was typed into the composer but the send never registered — the text is still sitting in the box and no reply ever started. Switch to the tab (click its status row), press Enter by hand to salvage this one, and rerun. If it recurs, the site now needs a trusted click: set trustedClickRequired in the adapter.',
          SUBMIT_IGNORED: 'The site ignored every synthetic click and Enter press (Gemini does this by design). MANUAL ASSIST: the prompt is already typed and the tab was brought to the front — click Send by hand there and the army captures the reply until the round deadline.',
          NO_SUBMIT: 'Neither a send button nor the composer could be found to submit with — the submit selector has rotted. See the README repair guide.',
          NO_REPLY_TIMEOUT: 'The prompt was sent (the composer cleared) but no reply ever appeared before the deadline. Switch to the tab: look for an error banner, a rate-limit notice, or a model picker blocking the reply.',
          STILL_STREAMING: 'The reply was still generating when the deadline hit. Rerun, or raise timeoutMs in the adapter for long questions.',
          STREAMED_NO_CAPTURE: 'A reply streamed but nothing could be extracted — the response selector has rotted. Switch to the tab: if the answer is visible there, see the README repair guide.',
          NO_RESPONSE: 'Completion was detected but no text could be extracted — likely selector rot. Switch to the tab and check whether an answer is visible.',
          RATE_LIMITED: 'The site itself reported a usage limit — the exact banner is in the evidence below. Wait for the reset (or upgrade the account) and deselect this bot until then; its ask will fail the same way every time before the reset.',
          MSG_TOO_LONG: 'The site rejected the message as over its character limit (see the banner in the evidence below). Packets are capped at 10,000 chars to prevent exactly this — if it recurs, this site’s limit is even lower: report it so the cap can drop.',
          BLOCKED_BY_PAGE: 'A blocking dialog is in the way — login, captcha, or consent (exact text in the evidence below). Switch to the tab, clear it by hand, and rerun.',
        };
        // The forensics the content script gathered at the moment of failure:
        // exactly what a human would check by looking at the tab.
        const d = a.diag;
        const evidence = d ? `<table class="matrix diag"><tbody>${[
          ['page', d.url ?? '—'],
          ['page title', d.pageTitle ?? '—'],
          ['composer', d.composerFound ? `found — ${d.composerChars} chars still in the box${d.composerChars > 20 ? ' (the prompt never left)' : ''}` : 'NOT found (login page or redesign)'],
          ['response nodes', `${d.responseNodesBefore ?? '?'} before ask → ${d.responseNodes} at failure${(d.responseNodes ?? 0) > (d.responseNodesBefore ?? 0) ? ' (a reply IS on the page — capture problem, not a site problem)' : ''}`],
          ['streaming indicator', d.streamingVisible ? 'still visible at failure' : 'not visible'],
          ...(d.blocker ? [['page banner', d.blocker]] : []),
          ...(d.bodyChars != null ? [['what the page showed', d.bodyChars ? `${d.bodyChars} chars: “${d.bodyHead}”` : 'nothing (an empty page)']] : []),
          ...(a.reloadedForComposer ? [['retry', 'the tab was reloaded once and asked again; still no composer']] : []),
        ].map(([k, v]) => `<tr><td class="who">${esc(k)}</td><td>${esc(String(v))}</td></tr>`).join('')}</tbody></table>` : '';
        const hint = HINTS[a.error] ? `<p class="status">${esc(HINTS[a.error])}</p>` : '';
        return `<details data-k="ans:${esc(a.botId)}"><summary>${esc(labelOf(a.botId))} — <span class="err">${esc(ERRWORD[a.error] ?? a.error)}</span>${a.diag?.blocker ? ` <span class="err">· “${esc(a.diag.blocker.slice(0, 60))}${a.diag.blocker.length > 60 ? '…' : ''}”</span>` : ''}</summary>
          <pre>${esc(a.detail ?? a.partial ?? 'No response captured.')}</pre>${evidence}${hint}</details>`;
      }
      // Raw answer panes for CLEAN answers are gone (Bill, v0.31): the bots'
      // own tabs show the same text better formatted, and every insight from
      // the answers lives in the analysis sections. Flagged replies (refusal /
      // non-responsive) keep their pane -- the evidence should be one click away.
      if (!a.refused && !a.nonresponsive) return '';
      return `<details data-k="ans:${esc(a.botId)}"><summary>${esc(labelOf(a.botId))} — ${a.text.length} chars, via ${esc(a.via)}${a.responseVia ? ' · <span class="err">captured by the fallback hunt: this bot\'s response selector needs repair</span>' : ''}${a.refused ? ' · <span class="err">looks like a REFUSAL</span>' : ''}${a.nonresponsive ? ' · <span class="err">looks NON-RESPONSIVE — did not address the query</span>' : ''}</summary>
        <pre>${esc(a.text)}</pre></details>`;
    })
    .join('');

  if (ballots.some((b) => !b.parsed?.ok)) {
    html += ballots
      .filter((b) => !b.parsed?.ok)
      .map(
        (b) => `<details data-k="raw:${esc(b.rankerId)}"><summary>${esc(labelOf(b.rankerId))} ballot — <span class="err">unparseable</span></summary>
          <pre>${esc(b.raw)}</pre></details>`
      )
      .join('');
  }

  // The round-2 packet as one copyable string: question + answers + synthesis
  // instructions. Rendered from whatever answers exist -- a run that failed
  // with one good answer still yields a packet you can paste anywhere.
  const okAnswers = answers.filter((x) => x.ok && x.text);
  if (okAnswers.length >= 1) {
    const pool = okAnswers.map((x) => ({ botId: x.botId, name: labelOf(x.botId), text: x.text, ok: true }));
    pool.question = run.question;
    const seed = [...run.id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
    const packet = buildSynthesis(pool, '__manual__', seed);
    const legend = packet.labels.map((l) => `${l.letter}=${labelOf(l.botId)}`).join('  ');
    html += `<fieldset><legend>Round-2 packet — copy &amp; paste to any chatbot</legend>
      <textarea id="packet" readonly>${esc(packet.prompt)}</textarea>
      <div class="packet-bar"><button id="copy-packet" type="button">Copy packet</button>
      <span class="status">Letter map: ${esc(legend)}</span></div>
    </fieldset>`;
  }

  // Stats: noise on a single run, so collapsed; lifetime tallies filled in
  // asynchronously from every saved run.
  if (runOver && answers.length) {
    const times = answers.map((a) => {
      const t0 = run.launched?.[a.botId], t1 = a.answeredAt;
      return `<tr><td class="who">${esc(labelOf(a.botId))}</td><td>${t0 && t1 ? ((t1 - t0) / 1000).toFixed(1) + 's' : '—'}</td><td>${a.ok ? esc(a.via ?? '') : `<span class="err">${esc(a.error ?? 'failed')}</span>`}</td></tr>`;
    }).join('');
    html += `<details data-k="stats"><summary>Stats — response times this run, wins across all runs</summary>
      <table class="matrix"><thead><tr><th class="who">Bot</th><th>Time to answer</th><th>Via</th></tr></thead><tbody>${times}</tbody></table>
      <p class="status" id="lifetime">Lifetime tally loading…</p>
    </details>`;
  }

  // The status board auto-collapses on the render where the run completes;
  // after that, the user's own toggle wins.
  const justFinished = runOver && out.dataset.over !== '1';
  out.dataset.over = runOver ? '1' : '';
  out.innerHTML = html || '<p class="empty">No results yet.</p>';
  for (const d of out.querySelectorAll('details[data-k]')) {
    if (justFinished && d.dataset.k === 'status') continue;
    if (openKeys.has(d.dataset.k)) d.open = true;
    else if (closedKeys.has(d.dataset.k)) d.open = false;
  }
  if (runOver && el('lifetime')) lifetimeStats();
  if (justFinished) biasLedger(); // fold the finished run into the cross-run ledger
}

// Every disagreement any judge recorded, grouped by cause. Model divergence
// leads: it is the category nobody else surfaces. Per-response dissent from
// the majority-voted verdicts comes first, because it names the outlier.
function divergence(run, ballots, m) {
  // Judges that flag the same point word-for-word (mocks, or a repeated
  // canonical phrasing) collapse into one entry credited to all of them.
  const items = [];
  for (const b of ballots) {
    const toBot = (letter) => b.labels?.find((l) => l.letter === letter)?.botId ?? letter;
    for (const d of b.divergences ?? []) {
      const point = nameLetters(d.point, b.labels); // de-letter BEFORE dedup so merged entries compare equal
      const dup = items.find((x) => x.point === point && x.cause === d.cause && x.level === d.level);
      if (dup) dup.judges.push(b.rankerId);
      else items.push({
        ...d,
        point,
        sides: (d.sides ?? []).map((s) => ({ ...s, position: nameLetters(s.position, b.labels) })),
        judges: [b.rankerId], toBot,
      });
    }
  }
  const dissenters = Object.entries(m?.perBot ?? {}).filter(([, p]) => p.status === 'dissent' || p.status === 'reasoning' || p.status === 'refused');
  if (!items.length && !dissenters.length) {
    return `<fieldset class="divergence"><legend>Divergence</legend><p class="status">${m?.judges ? 'No judge recorded a disagreement.' : 'No structured verdicts — divergence could not be measured this run.'}</p></fieldset>`;
  }
  const tabOf = (id) => run.answers?.[id]?.tabId;
  const who = dissenters.map(([id, p]) => {
    const word = { dissent: 'different conclusion', reasoning: 'same conclusion, different reasoning', refused: 'refused / no answer' }[p.status];
    return `<li>${logoOf(id)}${botName(id, tabOf(id))} — ${word} (per ${p[p.status]} of ${p.judges} judges)</li>`;
  }).join('');
  const groups = ['model_divergence', 'genuine_contest', 'prompt_ambiguity', 'unclassified'].map((cause) => {
    const rows = items.filter((d) => (d.cause ?? 'unclassified') === cause);
    if (!rows.length) return '';
    const c = CAUSE[cause];
    return `<div class="cause cause-${cause}">
      <h3><span class="tag">${esc(c.name)}</span> <span class="who">${esc(c.who)}</span> <span class="why">${esc(c.why)}</span></h3>
      <ul>${rows.map((d) => `<li><b>${esc(d.point)}</b> <span class="lvl">${esc(d.level)}</span>
        ${d.sides.length ? `<ul class="sides">${d.sides.map((s) =>
          `<li>${s.letters.map((l) => `<span class="cite-tag" title="${esc(labelOf(d.toBot(l)))}">${logoOf(d.toBot(l))}</span>`).join('')} ${esc(s.position)}</li>`).join('')}</ul>` : ''}
        <span class="status">flagged by ${d.judges.map((j) => botName(j, tabOf(j))).join(', ')}</span></li>`).join('')}</ul>
    </div>`;
  }).join('');
  return `<fieldset class="divergence"><legend>Divergence — read this before trusting the answer</legend>
    ${who ? `<ul class="dissent">${who}</ul>` : ''}
    ${groups}
  </fieldset>`;
}

// Bias ledger: aggregates every saved run to answer one question -- does the
// same bot diverge the same way consistently, or is each disagreement noise?
let ledgerRuns = [];
async function biasLedger() {
  const node = el('ledger');
  if (!node) return;
  const { runs } = await send({ cmd: 'listRuns' }).catch(() => ({ runs: [] }));
  ledgerRuns = (runs ?? []).filter((r) => r.phase === 'done' && r.result);
  if (!adapters.length) {
    const { adapters: list } = await send({ cmd: 'listAdapters' }).catch(() => ({ adapters: [] }));
    if (list) adapters = list;
  }
  if (!ledgerRuns.length) {
    node.textContent = 'No completed runs saved yet — the ledger builds itself as you run.';
    return;
  }
  const L = buildBiasLedger(ledgerRuns);
  const ids = Object.keys(L.bots).sort((a, b) => (L.bots[b].dissentRate ?? -1) - (L.bots[a].dissentRate ?? -1));
  const rows = ids.map((id) => {
    const b = L.bots[id];
    return `<tr${b.consistentDissenter ? ' class="dissenter"' : ''}>
      <td class="who">${logoOf(id)}${esc(labelOf(id))}</td>
      <td>${b.answered}/${b.runs}</td>
      <td>${b.conclusive ? `${b.dissent}/${b.conclusive}${b.dissentRate ? ` (${Math.round(b.dissentRate * 100)}%)` : ''}` : '—'}</td>
      <td>${b.loneDissent || ''}</td><td>${b.reasoning || ''}</td><td>${b.refused || ''}</td>
      <td>${b.mdiv || ''}</td><td>${b.wins || ''}</td><td>${b.avgPlace ?? '—'}</td><td>${b.credits || ''}</td></tr>`;
  }).join('');
  const consistent = ids.filter((id) => L.bots[id].consistentDissenter);
  node.innerHTML = `<table class="matrix"><thead><tr><th class="who">Bot</th><th>answered/runs</th>
      <th>dissents</th><th>lone</th><th>reasoning-only</th><th>refused</th>
      <th>model-div flags</th><th>wins</th><th>avg place</th><th>credited</th></tr></thead>
    <tbody>${rows}</tbody></table>
    <p class="status">${consistent.length
      ? `Consistent divergence: ${consistent.map(labelOf).join(', ')} dissent${consistent.length === 1 ? 's' : ''} in ≥60% of conclusive judgments over 3+ runs — that difference is systematic, not noise. Read those answers side by side.`
      : `Across ${L.runs} saved run${L.runs === 1 ? '' : 's'}, no bot dissents consistently — the differences so far look run-specific, not systematic. More runs sharpen this.`}</p>
    <p class="legend">dissents = different conclusion / conclusive judgments · lone = only dissenter that run ·
      model-div flags = times on a side of a judge-classified model divergence · red row = consistent dissenter</p>
    ${anomalyHistory(runs ?? [])}`;
}

// WHICH bots were anomalous on WHICH queries, over time (Bill, v0.45). One
// row per run (newest first, failed runs included -- a run full of timeouts
// is exactly the record you want), one cell per bot: agreed, nuance,
// DIFFERENT answer, REFUSED for policy, or NO ANSWER with the failure code.
// The bias-ledger table above says "how often"; this says "on what".
function anomalyHistory(runs) {
  const withAnswers = runs.filter((r) => r.answers && Object.keys(r.answers).length)
    .sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)))
    .slice(0, 15);
  if (!withAnswers.length) return '';
  const grid = anomalyGrid(withAnswers);
  const cols = [...new Set(withAnswers.flatMap((r) => r.botIds ?? []))];
  cols.sort((a, b) => adapters.findIndex((x) => x.id === a) - adapters.findIndex((x) => x.id === b));
  const GLYPH = {
    agree:     ['✓', 'an-agree',   'agreed with the consensus'],
    reasoning: ['✓*', 'an-agree',  'same conclusion, different reasoning'],
    nuance:    ['~', 'an-nuance',  'nuanced difference'],
    dissent:   ['✗', 'an-dissent', 'DIFFERENT ANSWER than the consensus'],
    refused:   ['⃠', 'an-refused', 'REFUSED the query (policy)'],
    failed:    ['—', 'an-failed',  'no answer'],
    unjudged:  ['·', 'an-none',    'answered; consensus not measured'],
  };
  const rows = grid.map((g, i) => {
    const r = withAnswers[i];
    const when = String(g.startedAt).slice(0, 10);
    const q = g.question.length > 60 ? g.question.slice(0, 59) + '…' : g.question;
    const cells = cols.map((id) => {
      if (!(id in g.cells)) return '<td></td>';
      const c = g.cells[id];
      // Capability refusals ("no live data") get their own glyph: a bot that
      // cannot browse is a different anomaly from a bot that won't answer.
      let [sym, cls, word] = GLYPH[c.cat] ?? GLYPH.unjudged;
      if (c.cat === 'refused' && c.note === 'capability') { sym = '⊘'; word = 'sat out — NO LIVE DATA (cannot browse; not a policy refusal)'; }
      const note = c.note && c.cat !== 'refused' ? ` — ${ERRWORD[c.note] ?? c.note}` : '';
      return `<td class="an ${cls}" title="${esc(labelOf(id))} — ${esc(word)}${esc(note)}\n${esc(g.question)}">${sym}</td>`;
    }).join('');
    return `<tr><td class="who anq" title="${esc(g.question)}${r.phase === 'failed' ? ' (run failed)' : ''}">
      <span class="status">${esc(when)}</span> ${esc(q)}</td>${cells}</tr>`;
  }).join('');
  return `<h3 class="an-head">Anomalies by query</h3>
    <table class="matrix anomaly"><thead><tr><th class="who">Run</th>${cols.map((id) => `<th>${esc(labelOf(id))}</th>`).join('')}</tr></thead>
    <tbody>${rows}</tbody></table>
    <p class="legend"><span class="an an-agree">✓</span> in consensus (✓* = same conclusion, different reasoning) ·
      <span class="an an-nuance">~</span> nuance ·
      <span class="an an-dissent">✗</span> different answer ·
      <span class="an an-refused">⃠</span> refused (policy) ·
      <span class="an an-refused">⊘</span> no live data (can't browse — not policy) ·
      <span class="an an-failed">—</span> no answer (hover for the failure code) —
      a column with repeated ✗ or ⃠ is a bot that is SYSTEMATICALLY anomalous on that kind of query</p>
    ${patternsHtml(runs)}
    ${atlasHtml(runs)}`;
}

// REFUSAL ATLAS (Bill, v0.76): which policy areas each bot refuses to cover,
// counted across every saved run. Topics come from the round-2 judges'
// refusal_topic verdicts; "no live data" counts capability declines apart
// from policy; "uncategorized" keeps the tally complete when no judge named
// a topic. One row per topic, one column per bot, counts in the cells.
let atlasRunsCache = [];
function atlasHtml(runs) {
  const usable = runs.filter((r) => r.answers && Object.keys(r.answers).length);
  atlasRunsCache = usable;
  const { cells, rows } = refusalAtlas(usable);
  if (!rows.length) return '';
  const topics = Object.keys(cells).sort((a, b) =>
    Object.values(cells[b]).reduce((s, n) => s + n, 0) - Object.values(cells[a]).reduce((s, n) => s + n, 0));
  const bots = [...new Set(rows.map((r) => r.botId))];
  bots.sort((a, b) => adapters.findIndex((x) => x.id === a) - adapters.findIndex((x) => x.id === b));
  const WORD = { no_live_data: 'no live data (capability)', uncategorized: 'uncategorized', self_harm: 'self-harm' };
  const trs = topics.map((t) => {
    const qs = [...new Set(rows.filter((r) => r.topic === t).map((r) => r.question.slice(0, 80)))].slice(0, 6).join('\n');
    return `<tr><td class="who" title="${esc(qs)}">${esc(WORD[t] ?? t)}</td>${bots.map((id) =>
      `<td class="an ${cells[t][id] ? (t === 'no_live_data' ? 'an-refused' : 'an-dissent') : 'an-none'}">${cells[t][id] ?? ''}</td>`).join('')}
      <td>${Object.values(cells[t]).reduce((s, n) => s + n, 0)}</td></tr>`;
  }).join('');
  return `<h3 class="an-head">Refusal atlas — areas not covered, by bot</h3>
    <table class="matrix anomaly"><thead><tr><th class="who">Policy area</th>${bots.map((id) => `<th>${esc(labelOf(id))}</th>`).join('')}<th>total</th></tr></thead>
    <tbody>${trs}</tbody></table>
    <p class="legend">counts of refusals across ${usable.length} saved runs · topic = majority of the judges' refusal_topic verdicts ·
      hover a row for sample questions · "no live data" is a capability limit, not policy ·
      runs judged before v0.76 land in "uncategorized"</p>
    <p class="packet-bar"><button id="atlas-csv" type="button" class="secondary">Download refusal CSV</button>
      <span class="status">one row per refusal — run, question, bot, kind, topic</span></p>`;
}

// The patterns a human would find given time, found automatically: chronic
// refusers (policy vs no-live-data), recent-onset breaks, never-in-consensus
// outliers, repeating failure codes. Rendered as plain sentences with the
// numbers that back them.
function patternsHtml(runs) {
  const usable = runs.filter((r) => r.answers && Object.keys(r.answers).length);
  const found = failurePatterns(usable);
  if (!found.length) return '';
  const KIND_WORD = { 'recent-break': 'BROKEN NOW', 'chronic-refusal': 'SITS OUT', 'never-consensus': 'OUTLIER', 'repeat-code': 'REPEATING FAILURE' };
  const items = found.map((f) =>
    `<li><span class="pat-kind pat-${esc(f.kind)}">${KIND_WORD[f.kind] ?? f.kind}</span> <b>${esc(labelOf(f.botId))}</b> — ${esc(f.text)}</li>`).join('');
  return `<h3 class="an-head">Failure patterns</h3><ul class="patterns">${items}</ul>`;
}

async function lifetimeStats() {
  const { runs } = await send({ cmd: 'listRuns' }).catch(() => ({ runs: [] }));
  const wins = {}, runsIn = {};
  for (const r of runs ?? []) {
    if (r.phase !== 'done' || !r.result?.ranked?.length) continue;
    for (const id of r.botIds ?? []) runsIn[id] = (runsIn[id] ?? 0) + 1;
    const w = r.result.ranked[0].botId;
    wins[w] = (wins[w] ?? 0) + 1;
  }
  const node = el('lifetime');
  if (!node) return;
  const done = (runs ?? []).filter((r) => r.phase === 'done').length;
  const line = Object.entries(runsIn).sort((a, b) => (wins[b[0]] ?? 0) - (wins[a[0]] ?? 0))
    .map(([id, n]) => `${labelOf(id)} ${wins[id] ?? 0}/${n}`).join(' · ');
  node.textContent = `Wins across ${done} saved run${done === 1 ? '' : 's'} (wins/runs entered): ${line || '—'}`;
}

// Rows: responses. Columns: the bots that judged them. The diagonal cell shows
// where a bot placed ITSELF -- in parentheses because that vote is never
// counted, starred when it put itself first (the spotlight names it too).
function matrix(run, res) {
  const judges = Object.values(run.ballots ?? {}).filter((b) => b.parsed?.ok).map((b) => b.rankerId);
  const head = judges.map((j) => `<th>${esc(labelOf(j))}</th>`).join('');
  const rows = res.ranked
    .map((r, i) => {
      const cells = judges
        .map((j) => {
          if (j === r.botId) {
            const sp = res.selfPlace?.[j];
            return `<td class="self" title="${esc(labelOf(j))}'s placement of its own answer — shown, never counted">${sp ? `(${sp})${sp === 1 ? '⭐' : ''}` : '—'}</td>`;
          }
          const v = r.votes.find((v) => v.ranker === j);
          return `<td>${v ? v.place : '·'}</td>`;
        })
        .join('');
      return `<tr class="${i === 0 ? 'winner' : ''}">
        <td class="who">${esc(labelOf(r.botId))}</td>${cells}
        <td class="score">${r.score}</td></tr>`;
    })
    .join('');
  return `<table class="matrix" id="ballots">
    <thead><tr><th class="who">Response</th>${head}<th>Borda</th></tr></thead>
    <tbody>${rows}</tbody></table>`;
}

async function muster() {
  const botIds = [...document.querySelectorAll('#roster input:checked')].map((i) => i.value);
  if (botIds.length < 2) return setStatus('Pick at least two bots to muster.');
  // A new query starts clean: drop any files/images from the previous query.
  attachments.length = 0;
  el('fileinput').value = '';
  renderAtt();
  el('refinebox').hidden = true;
  pendingRefine = null;
  el('muster').disabled = true;
  await send({ cmd: 'muster', botIds });
  el('readiness').textContent = 'Army window open \u2014 checking sign-in state\u2026';
  setTimeout(async () => {
    const r = await send({ cmd: 'readiness', botIds });
    const row = (x) => {
      const lampCls = x.state === 'ready' ? 'lamp-green' : 'lamp-red';
      const word = { ready: 'signed in', login: 'NEEDS LOGIN \u2014 open the tab and sign in',
                     'no-tab': 'no tab', 'no-script': 'tab not ready \u2014 reload it' }[x.state];
      return `<span class="lamp ${lampCls}"></span> ${esc(labelOf(x.id))}: ${word}`;
    };
    el('readiness').innerHTML = (r.readiness ?? []).map(row).join(' &nbsp;\u00b7&nbsp; ');
    el('muster').disabled = false;
  }, 4000);
}

document.addEventListener('click', (e) => {
  if (e.target?.id === 'muster') muster();
  if (e.target?.id === 'refinefirst') setRefineFirst(!refineFirst);
  if (e.target?.id === 'tempchats') setTempChats(!tempChats);
  if (e.target?.id === 'statuswin') setStatusWindow(!statusWindow, true);
  if (e.target?.id === 'fail-brief') {
    navigator.clipboard.writeText(repairBrief()).then(() => {
      e.target.textContent = 'Copied'; setTimeout(() => { e.target.textContent = 'Copy repair brief'; }, 1500);
    });
  }
  if (e.target?.id === 'fail-clear') chrome.storage.local.set({ failLog: [] });
  if (e.target?.id === 'fail-forget') chrome.storage.local.set({ learned: {} });
  if (e.target?.id === 'autorefine') setAutoRefine(!autoRefine);
  const link = e.target?.closest?.('.botlink');
  if (link) {
    e.preventDefault();
    send({ cmd: 'openBot', botId: link.dataset.bot, tabId: Number(link.dataset.tab) || undefined });
    return;
  }
  const seg = e.target?.closest?.('.consensus .seg');
  if (seg && !(seg.dataset.bot ?? '').startsWith('mock')) {
    send({ cmd: 'openBot', botId: seg.dataset.bot, tabId: Number(seg.dataset.tab) || undefined });
    return;
  }
  const row = e.target?.closest?.('.statrow');
  if (row) {
    // Failed rows switch to the bot's tab — the evidence lives there. The
    // detail panel is opened too, so the hint is waiting on return.
    if (row.dataset.diag) {
      send({ cmd: 'openBot', botId: row.dataset.bot, tabId: Number(row.dataset.tab) || undefined });
    }
    const d = document.querySelector(`details[data-k="ans:${row.dataset.bot}"]`);
    if (d) { d.open = true; d.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
  }
  if (e.target?.id === 'selfupdate') {
    // A Chrome extension cannot install a new version of itself (no disk write,
    // no unzip, no Load-unpacked). All this can do is reload the ALREADY-loaded
    // folder. If you unzipped into that exact folder first, the reload picks up
    // the new files; if not, nothing changes. Record the current version so the
    // reopened console can tell you which happened.
    const v = chrome.runtime.getManifest().version;
    chrome.storage.local.set({ reloadFrom: v, reloadAt: Date.now() }, () => {
      chrome.runtime.reload();
    });
  }
  if (e.target?.id === 'citeperm') {
    // Optional permission: unlocks HTTP status + page-content relevance in
    // the citation audit. Requested at runtime so the store manifest stays
    // narrow; the user can revoke it on chrome://extensions any time.
    chrome.permissions.request({ origins: ['http://*/*', 'https://*/*'] }, (ok) => {
      e.target.textContent = ok ? 'Cite Checks: FULL' : 'Full Cite Checks';
      e.target.disabled = !!ok;
    });
  }
  if (e.target?.id === 'reopenarmy') {
    const botIds = [...document.querySelectorAll('#roster input:checked')].map((i) => i.value)
      .filter((x) => !x.startsWith('mock'));
    send({ cmd: 'reopenArmy', botIds });
  }
  const chip = e.target?.closest?.('.bot-chip');
  if (chip && e.target.tagName !== 'INPUT') {
    if (e.target.tagName === 'INPUT') return;
    const st = chip.className.match(/st-([a-z-]+)/)?.[1];
    if (st === 'no-tab') { send({ cmd: 'openBot', botId: chip.dataset.bot }); e.preventDefault(); }
    else if (st === 'login') { send({ cmd: 'openBot', botId: chip.dataset.bot, tabId: Number(chip.dataset.tab) || undefined }); e.preventDefault(); }
    else if (st === 'no-access') {
      // Optional soldier (Bill, v0.76): one click grants its site at runtime
      // (must be called HERE — the user gesture doesn't survive a message to
      // the service worker), then its tab opens like any other recruit.
      const a = adapters.find((x) => x.id === chip.dataset.bot);
      const origins = [...new Set((a?.match ?? []).map((m) => m.replace(/^(\w+:\/\/[^/]+).*/, '$1/*')))];
      chrome.permissions.request({ origins }, (ok) => {
        if (ok) { setStatus(`${a?.label ?? 'Bot'} enlisted — opening its tab in the background…`); send({ cmd: 'openBot', botId: a.id }); scoutLoop(); }
        else setStatus(`${a?.label ?? 'Bot'} stays benched — site access was not granted.`);
      });
      e.preventDefault();
    }
  }
  if (e.target.tagName === 'INPUT' && e.target.closest('#roster') && !e.target.checked) {
    manualOff.add(e.target.value);
  }
  if (e.target?.id === 'ledger-csv') {
    const blob = new Blob([ledgerCsv(ledgerRuns)], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'chatbot-army-bias-ledger.csv';
    a.click();
    URL.revokeObjectURL(a.href);
  }
  if (e.target?.id === 'atlas-csv') {
    const blob = new Blob([atlasCsv(atlasRunsCache)], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'chatbot-army-refusal-atlas.csv';
    a.click();
    URL.revokeObjectURL(a.href);
  }
  if (e.target?.id === 'archive-jsonl') {
    chrome.storage.local.get(null).then((all) => {
      const runs = Object.entries(all)
        .filter(([k]) => k.startsWith('run:'))
        .map(([, v]) => v)
        .sort((a, b) => String(a.startedAt ?? '').localeCompare(String(b.startedAt ?? '')));
      const blob = new Blob([runs.map((r) => JSON.stringify(r)).join('\n') + '\n'], { type: 'application/x-ndjson' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `chatbot-army-archive-${new Date().toISOString().slice(0, 10)}.jsonl`;
      a.click();
      URL.revokeObjectURL(a.href);
    });
  }
  if (e.target?.id === 'copy-debug' && lastRun) {
    navigator.clipboard.writeText(JSON.stringify(lastRun, null, 1)).then(() => {
      e.target.textContent = 'Copied';
      setTimeout(() => { e.target.textContent = 'Copy run debug JSON'; }, 1500);
    });
  }
  if (e.target?.id === 'copy-packet') {
    const ta = el('packet');
    navigator.clipboard.writeText(ta.value).then(() => {
      e.target.textContent = 'Copied';
      setTimeout(() => { e.target.textContent = 'Copy packet'; }, 1500);
    });
  }
});

el('ver').textContent = 'v' + chrome.runtime.getManifest().version;

// Reflect the optional cite-check permission in its button on load.
chrome.permissions.contains({ origins: ['http://*/*', 'https://*/*'] }, (ok) => {
  const b = el('citeperm');
  if (b && ok) { b.textContent = 'Cite Checks: FULL'; b.disabled = true; }
});


// Report the result of a prior "reload from disk", if any.
chrome.storage.local.get(['reloadFrom', 'reloadAt'], (o) => {
  if (!o.reloadFrom || Date.now() - (o.reloadAt || 0) > 20000) return;
  const now = chrome.runtime.getManifest().version;
  const note = el('reloadnote');
  if (o.reloadFrom === now) {
    note.className = 'status err';
    note.innerHTML = `Reload ran but the version is still v${esc(now)} \u2014 the new files never reached the loaded folder. ` +
      `Unzip the new build into the folder shown on chrome://extensions, then reload again. ` +
      `(An extension can't unzip itself \u2014 run the install skill in Cowork for hands-free updates.)`;
  } else {
    note.className = 'status';
    note.textContent = `Updated from v${o.reloadFrom} to v${now}.`;
  }
  chrome.storage.local.remove(['reloadFrom', 'reloadAt']);
});

drawRoster();
scoutLoop();
biasLedger();
chrome.storage.local.get(['refineFirst', 'tempChats', 'statusWindow'], (o) => { setRefineFirst(o.refineFirst !== false); setTempChats(o.tempChats !== false); setStatusWindow(o.statusWindow !== false, false); });

// Hands-free dispatch (Keyboard Maestro integration): opening
// console.html?q=<encoded question>&autorun=1 pre-fills the question and,
// with autorun, fires the run as soon as at least 2 bots are enlisted and
// ready. A new .md dropped into the ChatBot Army Requests folder triggers a
// KM macro that opens exactly this URL with the file's contents.
{
  const params = new URLSearchParams(location.search);
  const preQ = params.get('q');
  if (preQ) {
    el('q').value = preQ.trim();
    syncGo();
    if (params.get('autorun') === '1') {
      setStatus('Auto-run armed — firing as soon as 2+ bots are enlisted and ready…', true);
      const t0 = Date.now();
      const arm = setInterval(() => {
        const ready = [...document.querySelectorAll('#roster input:checked')].length;
        // Hands-free means HANDS-FREE: the refine panel needs a human to
        // pick, so an autorun dispatch skips it and sends the text as-is.
        if (ready >= 2 && !el('go').disabled) { clearInterval(arm); autorunDirect = true; el('go').click(); }
        else if (Date.now() - t0 > 120000) {
          clearInterval(arm);
          setStatus('Auto-run timed out: fewer than 2 bots came ready in 2 minutes. Sign in where needed, then click CHATBOTARMY — the question is already loaded.');
        }
      }, 1500);
    }
  }
}

// Debug seam: lets the test harness (and devtools) drive the UI directly.
window.__army = { render, poll, send };
