// STATUS WINDOW (Bill, v0.73): one row per chatbot for the latest run, in a
// small window of its own, so the Army's state stays visible while the army
// window flips through the bot tabs. Read-only: it polls the same run record
// the console renders.
import { failureCategory, FAILURE_CATEGORIES } from '../lib/rank.js';
const send = (msg) => chrome.runtime.sendMessage(msg);
const el = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]));
let labels = {};
// SAFETY NET (v0.76.2): whatever path a "context invalidated" rejection
// leaks from — the load-time adapter fetch, a race inside a tick already in
// flight when the reload lands, anything — it is swallowed HERE and the
// window retires instead of logging an uncaught error every second.
const deadContext = (r) => String(r?.message ?? r ?? '').toLowerCase().includes('context invalidated');
addEventListener('unhandledrejection', (e) => { if (deadContext(e.reason)) { e.preventDefault(); retire(); } });
addEventListener('error', (e) => { if (deadContext(e.error ?? e.message)) { e.preventDefault(); retire(); } });
send({ cmd: 'listAdapters' }).then((r) => { labels = Object.fromEntries((r?.adapters ?? []).map((a) => [a.id, a.label ?? a.id])); }).catch(() => {});

const PHASE = { answering: '1 of 3 · bots are answering', synthesis: '2 of 3 · bots are judging each other', citecheck: 'checking citations', aggvote: '3 of 3 · final vote', voting: '3 of 3 · final vote', done: 'finished', failed: 'stopped' };
const secs = (t) => Math.max(0, Math.round((Date.now() - t) / 1000)) + 's';
const cell = (cls, text, why) => `<span class="lamp ${cls}"></span>${esc(text)}${why ? `<span class="why">${esc(why)}</span>` : ''}`;

function answerCell(run, id) {
  const a = run.answers?.[id];
  if (!a) return run.launched?.[id] ? cell('working', 'working ' + secs(run.launched[id])) : cell('', 'waiting');
  const cat = failureCategory(a);
  if (a.ok && !cat) return cell('ok', a.responseVia === 'image' ? `answered with ${a.images} image${a.images === 1 ? '' : 's'}` : 'answered');
  if (a.ok && (cat === 'SELECTOR_DRIFT' || cat === 'STANCE_DECLINED')) return cell('ok', 'answered', FAILURE_CATEGORIES[cat].label);
  return cell('bad', FAILURE_CATEGORIES[cat]?.label ?? 'failed', a.diag?.blocker || a.diag?.bodyHead || (a.ok ? String(a.text).slice(0, 90) : a.error));
}
function roundCell(rec, startedAt, okOf) {
  if (!rec) return startedAt ? cell('working', 'working ' + secs(startedAt)) : cell('', '·');
  if (okOf(rec)) return cell('ok', 'done');
  const cat = rec.error ? failureCategory({ ok: false, error: rec.error }) : null;
  return cell('bad', cat ? FAILURE_CATEGORIES[cat].label : 'reply not usable', rec.error ?? 'no machine-readable ranking');
}
async function tick() {
  // RELOAD FROM DISK orphans this window: its extension context dies but the
  // 1s poll lives on, throwing "Extension context invalidated" on every
  // storage call (Bill's error-log screenshot, v0.76.1). Detect the dead
  // context, stop polling, and say what happened instead of erroring.
  if (!chrome.runtime?.id) return retire();
  let lastRunId, got;
  try {
    ({ lastRunId } = await chrome.storage.local.get('lastRunId'));
    if (!lastRunId) return;
    got = (await send({ cmd: 'getRun', runId: lastRunId })) ?? {};
  } catch (e) {
    if (String(e?.message ?? e).includes('context invalidated')) return retire();
    return; // transient (service worker waking); next tick retries
  }
  const { run } = got;
  if (!run) return;
  el('q').textContent = run.question;
  el('q').title = run.question;
  const n = Object.values(run.answers ?? {}).filter((a) => a.ok).length;
  el('phase').textContent = `${PHASE[run.phase] ?? run.phase} · ${n}/${run.botIds.length} answered · started ${new Date(run.startedAt).toLocaleTimeString()}${run.error ? ' · ' + run.error : ''}`;
  el('rows').innerHTML = run.botIds.map((id) => `<tr><td>${esc(labels[id] ?? id)}</td>
    <td>${answerCell(run, id)}</td>
    <td>${run.answers?.[id]?.ok === false ? cell('', 'sat out') : roundCell(run.ballots?.[id], run.voting?.[id], (b) => b.parsed?.ok || b.structured)}</td>
    <td>${run.answers?.[id]?.ok === false ? cell('', 'sat out') : roundCell(run.aggVotes?.[id], run.aggVoting?.[id], (v) => v.parsed?.ok)}</td></tr>`).join('');
  document.title = `${n}/${run.botIds.length} · ChatBot Army status`;
}
// The extension behind this window was reloaded or updated: stop the poll
// for good and tell the user; the next run opens a fresh status window.
let timer;
function retire() {
  if (timer) clearInterval(timer);
  timer = null;
  el('phase').textContent = 'The extension was reloaded — this window is from the old version. Close it; the next run opens a fresh one.';
  document.title = 'ChatBot Army status — stale, close me';
}
tick();
timer = setInterval(tick, 1000);
