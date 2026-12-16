import { failureCategory } from './lib/rank.js';
import { buildSynthesis, parseSynthesis, buildAggregateVote, buildAggregateVoteStaged, parseBallotReply, aggregate, measureAgreement, extractUrls, relevanceOf, looksRefusal, looksNonResponsive, looksStanceDecline, refusalKind, overruleRefusals, DEFAULT_QUERY_ADDIN, buildRefine, parseRefine, jsonCandidates, repairJson, completeJson } from './lib/rank.js';

// User-editable prompt files (ext/prompts/*.md) — THE standard place to
// optimize what the army says to the chatbots (Bill's self-improving prompt
// loop). HTML comments are editor guidance and get stripped; a missing or
// unreadable file falls back to the built-in defaults in rank.js.
let promptCache = null;
async function armyPrompts() {
  if (promptCache) return promptCache;
  const grab = (f) => fetch(chrome.runtime.getURL('prompts/' + f))
    .then((r) => (r.ok ? r.text() : null))
    .then((t) => (t ? t.replace(/<!--[\s\S]*?-->/g, '').trim() || null : null))
    .catch(() => null);
  const [query, aggregate2, final2, refine] = await Promise.all([
    grab('query_prompt.md'), grab('aggregate_prompt.md'), grab('final_prompt.md'), grab('refine_prompt.md')]);
  promptCache = { query, aggregate: aggregate2, final: final2, refine };
  return promptCache;
}

// Citation liveness probe. With the OPTIONAL host permission granted (the
// console's "Full Cite Checks" button), a normal fetch reads the HTTP status
// and page text for the relevance heuristic. Without it, a no-cors probe can
// only prove the host answered -- 'reachable', never a status. A thrown
// fetch both ways means dead DNS or a refused connection: 'unreachable'.
async function probeUrl(url) {
  const strip = (h) => h.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<[^>]+>/g, ' ');
  // Error-log hygiene: a CORS-mode fetch WITHOUT host permission is blocked
  // by Chrome and logged as a red error on chrome://extensions -- one per
  // cited URL, every run. So check the Full Cite Checks grant FIRST: with it,
  // host permission makes the full fetch CORS-exempt (no error); without it,
  // skip straight to the opaque no-cors reachability probe, which never logs.
  const full = await chrome.permissions.contains({ origins: ['http://*/*', 'https://*/*'] }).catch(() => false);
  if (full) {
    try {
      const r = await fetch(url, { method: 'GET', redirect: 'follow', signal: AbortSignal.timeout(8000) });
      let text = '';
      try { text = strip((await r.text()).slice(0, 120000)); } catch { /* body unreadable; status still counts */ }
      return { state: r.ok ? 'alive' : 'dead', httpStatus: r.status, text };
    } catch { /* network failure; fall through to the reachability probe */ }
  }
  try {
    await fetch(url, { method: 'GET', mode: 'no-cors', signal: AbortSignal.timeout(8000) });
    return { state: 'reachable', httpStatus: null, text: '' };
  } catch {
    return { state: 'unreachable', httpStatus: null, text: '' };
  }
}

// The sentence-sized neighborhood of a URL inside an answer: the claim the
// citation is supposed to support, for the relevance heuristic.
const contextAround = (text, url) => {
  const i = text.indexOf(url);
  if (i === -1) return '';
  return text.slice(Math.max(0, i - 180), i) + ' ' + text.slice(i + url.length, i + url.length + 80);
};

// MV3 kills this worker after ~30s idle. Nothing lives in memory between
// steps: every step reads state, does one thing, writes state back.
const KEY = (id) => `run:${id}`;
const load = async (id) => (await chrome.storage.local.get(KEY(id)))[KEY(id)];
const save = async (run) => chrome.storage.local.set({ [KEY(run.id)]: run });

async function adapters() {
  const idx = await fetch(chrome.runtime.getURL('adapters/index.json')).then((r) => r.json());
  return Promise.all(
    idx.adapters.map((f) => fetch(chrome.runtime.getURL('adapters/' + f)).then((r) => r.json()))
  );
}

const globToRe = (g) =>
  new RegExp('^' + g.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$');

// State hygiene (hard rule): the army only ever messages tabs IT created, and
// every RUN starts a fresh conversation by navigating that tab to the
// service's new-chat URL (`home` in the adapter); rounds 2+ then continue in
// that same conversation. A user's existing tab is never adopted -- adopting
// one hijacked an unrelated working conversation on claude.ai, and context
// inherited from OUTSIDE the run makes the comparison meaningless.
// Owned tab ids live in storage because this worker dies between steps.
// The army window is THE window holding the console tab (v0.47, Bill's
// rule): every bot tab the army touches lives there, and tabs of the same
// service in any other window are invisible to it. The console stamps its
// window id on every message it sends; if that window is gone, the newest
// console tab anywhere re-anchors the army.
async function armyWindowId() {
  const { armyWindowId: id } = await chrome.storage.local.get('armyWindowId');
  if (id && (await chrome.windows.get(id).catch(() => null))) return id;
  const [console_] = await chrome.tabs.query({ url: chrome.runtime.getURL('ui/console.html') + '*' });
  if (!console_) return null;
  await chrome.storage.local.set({ armyWindowId: console_.windowId });
  return console_.windowId;
}

// An owned tab counts only while it sits in the army window. Dragged out (or
// left behind in a closed window), it is disowned and a new tab is created
// in the army window instead.
async function inArmyWindow(tab) {
  const wid = await armyWindowId();
  return !wid || tab.windowId === wid;
}

async function ownedTabs() {
  return (await chrome.storage.local.get('ownedTabs')).ownedTabs ?? {};
}
// Writes are serialized: a round prepares every bot's tab in parallel, and
// concurrent read-modify-writes of one storage key would drop entries.
let ownChain = Promise.resolve();
function own(adapterId, tabId) {
  ownChain = ownChain.then(async () => {
    const o = await ownedTabs();
    o[adapterId] = tabId;
    await chrome.storage.local.set({ ownedTabs: o });
  });
  return ownChain;
}

// Resolves when the tab reports status 'complete'. Guards both ways a bare
// onUpdated wait hangs: the load finished before we listened (checked once
// the navigation has had a moment to start), and a load that never completes.
const loaded = (tabId, timeoutMs = 20000) => new Promise((done) => {
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    chrome.tabs.onUpdated.removeListener(onUpd);
    clearTimeout(guard);
    done();
  };
  const onUpd = (id, info) => { if (id === tabId && info.status === 'complete') finish(); };
  chrome.tabs.onUpdated.addListener(onUpd);
  const guard = setTimeout(finish, timeoutMs);
  setTimeout(() => chrome.tabs.get(tabId).then((t) => { if (t?.status === 'complete') finish(); }).catch(finish), 500);
});

async function tabFor(adapter) {
  const ownedId = (await ownedTabs())[adapter.id];
  if (ownedId !== undefined) {
    const owned = await chrome.tabs.get(ownedId).catch(() => null);
    if (owned && (await inArmyWindow(owned))) return { tab: owned, created: false };
  }
  const windowId = await armyWindowId();
  const tab = await chrome.tabs.create({ url: adapter.home, active: false, ...(windowId ? { windowId } : {}) })
    .catch(() => chrome.tabs.create({ url: adapter.home, active: false }));
  await loaded(tab.id);
  await own(adapter.id, tab.id);
  return { tab, created: true };
}

// Fresh conversation: navigate the owned tab to the new-chat URL and let the
// SPA settle (claude.ai/new redirects right after load and would destroy an
// early-injected script). Called ONCE per run, before round 1 -- each run is
// one fresh conversation per bot; later rounds continue in it (Bill's rule).
// Temporary chats (v0.72): a bot's account memory leaks one chat into the
// next. Field case: ChatGPT, fed the army's refine asks, answered a plain
// question in the refiner's JSON format in a brand-new chat. An adapter may
// name a memory-free new-chat URL (tempHome); while the "Temp chats" switch
// is on (default) the army starts every conversation there.
async function homeOf(adapter) {
  if (!adapter.tempHome) return adapter.home;
  const { tempChats } = await chrome.storage.local.get('tempChats');
  return tempChats === false ? adapter.home : adapter.tempHome;
}
async function freshChat(adapter) {
  const { tab, created } = await tabFor(adapter);
  const url = await homeOf(adapter);
  if (!created || url !== adapter.home) {
    // tabs.update to the URL the tab is ALREADY at is a silent no-op -- the
    // page does not reload and the "fresh chat" isn't fresh (found by the
    // retry e2e, v0.76). An explicit reload covers that case.
    const cur = (await chrome.tabs.get(tab.id).catch(() => null))?.url ?? '';
    if (cur.split('#')[0] === url.split('#')[0]) await chrome.tabs.reload(tab.id).catch(() => {});
    else await chrome.tabs.update(tab.id, { url }).catch(() => {});
    await loaded(tab.id);
  }
  await sleep(2500);
  return tab;
}

// All bots in a round get their fresh chat at once, in parallel, so the
// settle time is paid once per round rather than once per bot in the
// staggered launch loop. Returns botId -> tab (null when the tab could not
// be prepared; the launch reports that as NO_SCRIPT).
async function prepareRound(adaptersList) {
  const tabs = {};
  await Promise.all(adaptersList.map(async (a) => {
    tabs[a.id] = await freshChat(a).catch(() => null);
  }));
  return tabs;
}

// Keep the bot's existing tab AND its current conversation -- skip the
// new-chat navigation freshChat does. Used ONLY by follow-up auto-refine asks
// on the same question (v0.68: the "Reuse tab" toggle is gone; every run and
// every new question starts a fresh chat). A bot with no owned tab yet is
// still created (at home, a naturally fresh chat) and given the same settle
// time before injection.
async function reuseChat(adapter) {
  const { tab, created } = await tabFor(adapter);
  if (created) await sleep(2500);
  return tab;
}

// Rounds 2+ (Bill's rule, v0.40): CONTINUE in each bot's run conversation.
// The run STARTS fresh (round 1, prepareRound); from there the bot keeps its
// own context across assimilation, aggregation, and voting, and one tab
// holds its entire run -- question, judging packet, election ballot -- for
// review. Self-recognition is a non-issue by design: answers are named, and
// the election counts every vote with dilution as the defense.
async function keepRound(adaptersList) {
  const tabs = {};
  await Promise.all(adaptersList.map(async (a) => {
    tabs[a.id] = await tabFor(a).then(({ tab }) => tab).catch(() => null);
  }));
  return tabs;
}

// A tab open from before the extension installed has no content script in it.
// Origin patterns for a runtime permission grant, derived from the
// adapter's match globs: scheme + host, path widened to /*.
const originsOf = (a) => [...new Set((a.match ?? []).map((m) => m.replace(/^(\w+:\/\/[^/]+).*/, '$1/*')))];

async function ensureScript(tabId) {
  try {
    const pong = await chrome.tabs.sendMessage(tabId, { cmd: 'ping' });
    if (pong?.ok) return true;
  } catch { /* not injected yet */ }
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
    return true;
  } catch {
    return false;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Staggered launch: bring the tab to front, dispatch the ask, and return the
// pending promise WITHOUT awaiting it. The caller dwells, rotates focus to the
// next bot, and the completions overlap in the background. Foreground focus at
// paste time is what fragile editors and throttled background tabs care about;
// they do not care who is focused while the model streams.
// NEVER SEND THE SAME TEXT TO THE SAME BOT TWICE (Bill's rule, after the
// Gemini rate-limit). Every ask is logged by bot + text hash; a repeat is
// answered from the stored reply (marked cached) or refused as DUPLICATE
// when the first attempt got no reply. Attachments are part of the key.
const SENT_MAX = 600;
let sentChain = Promise.resolve();
async function sentLog() { return (await chrome.storage.local.get('sentLog')).sentLog ?? {}; }
function sentKey(adapter, text, attachments) {
  return `${adapter.id}:${hash(text + '\u0000' + (attachments ?? []).map((a) => a?.name ?? a?.hash ?? '').join('|'))}`;
}
function forgetSent(k) {
  sentChain = sentChain.then(async () => { const log = await sentLog(); delete log[k]; await chrome.storage.local.set({ sentLog: log }); });
  return sentChain;
}
function recordSent(k, entry) {
  sentChain = sentChain.then(async () => {
    const log = await sentLog();
    log[k] = { ...(log[k] ?? {}), ...entry };
    const keys = Object.keys(log);
    if (keys.length > SENT_MAX) for (const old of keys.sort((a, b) => (log[a].at ?? 0) - (log[b].at ?? 0)).slice(0, keys.length - SENT_MAX)) delete log[old];
    await chrome.storage.local.set({ sentLog: log });
  });
  return sentChain;
}

// Prompt log (v0.68, Bill: "show the prompt being sent to the chatbot"):
// every text the army actually hands to a bot's tab, newest last, capped.
// The console's "Prompts sent" panel renders it live from storage.onChanged.
const PROMPT_LOG_MAX = 40;
let promptChain = Promise.resolve();
function logPrompt(entry) {
  promptChain = promptChain.then(async () => {
    const log = (await chrome.storage.local.get('promptLog')).promptLog ?? [];
    log.push(entry);
    await chrome.storage.local.set({ promptLog: log.slice(-PROMPT_LOG_MAX) });
  });
  return promptChain;
}

// FAILURE LOG (Bill, v0.73): every ask that did not produce a clean answer,
// with its category (rank.js failureCategory) and the evidence gathered on
// the page, newest last, capped. The console's Failure tracker and the
// repair brief are built from it.
const FAIL_LOG_MAX = 300;
let failChain = Promise.resolve();
function recordOutcome(run, id, res, round) {
  const cat = failureCategory(res);
  if (!cat) return;
  const d = res.diag ?? {};
  const entry = {
    at: Date.now(), runId: run.id, round, botId: id, cat, error: res.error ?? null,
    question: String(run.question ?? '').slice(0, 120),
    evidence: {
      url: d.url ?? null, pageTitle: d.pageTitle ?? null, bodyHead: d.bodyHead ?? null, blocker: d.blocker ?? null,
      composerFound: d.composerFound ?? null, responseNodes: d.responseNodes ?? null,
      composerVia: res.composerVia ?? null, responseVia: res.responseVia ?? null,
      reloaded: res.reloadedForComposer === true, via: res.via ?? null,
      text: String(res.text ?? res.partial ?? '').slice(0, 240),
    },
  };
  failChain = failChain.then(async () => {
    const log = (await chrome.storage.local.get('failLog')).failLog ?? [];
    log.push(entry);
    await chrome.storage.local.set({ failLog: log.slice(-FAIL_LOG_MAX) });
  });
}
// Round 2/3 replies carry no refusal flags; derive them for the log.
function judgeOutcome(res, parsedOk) {
  if (!res.ok || parsedOk) return res;
  const out = { ...res };
  if (looksRefusal(res.text)) { out.refused = true; out.refusedKind = refusalKind(res.text); }
  else out.judgeUnparsed = true;
  return out;
}
function amendOutcome(run, id, round, cat) {
  failChain = failChain.then(async () => {
    const log = (await chrome.storage.local.get('failLog')).failLog ?? [];
    const keep = log.filter((f) => !(f.runId === run.id && f.botId === id && f.round === round && f.cat !== cat));
    if (keep.length !== log.length) await chrome.storage.local.set({ failLog: keep });
  });
}
// STATUS WINDOW (Bill, v0.73): a small separate window with one row per
// chatbot, so there is something to watch while the army window flips
// through the bot tabs. Opened at dispatch unless switched off.
async function ensureStatusWindow() {
  const { statusWindow } = await chrome.storage.local.get('statusWindow');
  if (statusWindow === false) return;
  const url = chrome.runtime.getURL('ui/status.html');
  const [t] = await chrome.tabs.query({ url }).catch(() => []);
  if (t) return;
  await chrome.windows.create({ url, type: 'popup', width: 620, height: 430, focused: false }).catch(() => {});
}

// Submit-took signals from content scripts (cmd 'askSent'), keyed by tab:
// launchAsk returns a `sent` promise that resolves on the signal or when the
// ask itself settles, whichever first; staggerRound rotates on it.
const sentWaiters = new Map();
async function launchAsk(adapter, tab, text, budgetMs, attachments = [], preMessages = [], quiet = false, dedupText = text, kind = 'Prompt') {
  const fail = (error) => ({ promise: Promise.resolve({ botId: adapter.id, ok: false, error }) });
  if (budgetMs !== undefined && budgetMs <= 0) return fail('SKIPPED_BUDGET');
  const k = sentKey(adapter, dedupText, attachments);
  const seen = (await sentLog())[k];
  if (seen) {
    if (seen.text) return { promise: Promise.resolve({ botId: adapter.id, tabId: tab?.id, ok: true, text: seen.text, cached: true, firstSentAt: seen.at }) };
    return fail('DUPLICATE');
  }
  await recordSent(k, { at: Date.now(), bot: adapter.id });
  if (!tab) return fail('NO_SCRIPT');
  if (!quiet) {
    await chrome.tabs.update(tab.id, { active: true }).catch(() => {});
    await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
  }
  if (!(await ensureScript(tab.id))) return fail('NO_SCRIPT');
  logPrompt({ at: Date.now(), kind, botId: adapter.id, text: [...preMessages, text].join('\n\n\u2014\u2014\u2014\n\n'), attachments: attachments.length });
  const timeoutMs = budgetMs !== undefined
    ? Math.min(budgetMs, adapter.timeoutMs || 180000)
    : undefined;

  const sendOnce = () =>
    chrome.tabs.sendMessage(tab.id, { cmd: 'ask', text, timeoutMs, attachments, preMessages })
      .then((res) => ({ botId: adapter.id, tabId: tab.id, ...res }));

  // For sites that ignore synthetic clicks: let the content script paste and
  // report SUBMIT_IGNORED, then fall back to manual assist.
  // No debugger permission (Chrome refuses it as optional, and the store
  // hates it as required). Sites that ignore synthetic sends (Gemini) get a
  // MANUAL-ASSIST rescue instead: the prompt is typed and the tab is front —
  // if the user clicks Send by hand, the army keeps listening for the reply
  // until the round deadline and captures it like any other answer.
  const sendWithManualRescue = async () => {
    const first = await sendOnce();
    if (first.error !== 'SUBMIT_IGNORED' || !adapter.trustedClickRequired) return first;
    await chrome.tabs.update(tab.id, { active: true }).catch(() => {});
    const done = await chrome.tabs.sendMessage(tab.id, { cmd: 'awaitOnly', timeoutMs, text })
      .catch(() => ({ ok: false, error: 'NO_CHANNEL' }));
    if (done.ok) return { botId: adapter.id, tabId: tab.id, ...done, via: 'manual-send' };
    return { ...first, error: 'SUBMIT_IGNORED', manualRescueTried: true };
  };

  const askPromise = sendWithManualRescue()
    .catch(async () => {
      await sleep(3000);
      if (!(await ensureScript(tab.id)))
        return { botId: adapter.id, ok: false, error: 'NO_SCRIPT' };
      return sendOnce().catch((e) =>
        ({ botId: adapter.id, ok: false, error: 'NO_CHANNEL', detail: String(e) }));
    })
    .then(async (res) => {
      // No composer on a site that has one (Grok, 2026-11-16: the same page
      // loads fine by hand): the tab's load went wrong. The prompt never left,
      // so reload the tab once and ask again (v0.71). A login wall is named
      // LOGIN_REQUIRED and is not retried.
      if (!res.ok && res.error === 'NO_INPUT') {
        try {
          await chrome.tabs.reload(tab.id);
          await loaded(tab.id);
          await sleep(3000);
          if (await ensureScript(tab.id)) {
            const again = await sendOnce().catch(() => null);
            if (again) return { ...again, reloadedForComposer: true };
          }
        } catch { /* keep the original failure */ }
      }
      // Gemini has been seen streaming a reply that never renders; a reload
      // repaints it from history. Only try this when a stream was actually
      // observed but no text was captured.
      if (!res.ok && ['TIMEOUT', 'STREAMED_NO_CAPTURE'].includes(res.error) && (res.sawStream || res.grewEmpty)) {
        try {
          await chrome.tabs.reload(tab.id);
          await new Promise((done) => {
            const onUpd = (id, info) => {
              if (id === tab.id && info.status === 'complete') {
                chrome.tabs.onUpdated.removeListener(onUpd); done();
              }
            };
            chrome.tabs.onUpdated.addListener(onUpd);
          });
          await sleep(3000);
          if (await ensureScript(tab.id)) {
            const ex = await chrome.tabs.sendMessage(tab.id, { cmd: 'extract', text });
            if (ex?.text) return { botId: adapter.id, tabId: tab.id, ok: true, text: ex.text, via: 'reload-recovery' };
          }
        } catch { /* keep the original failure */ }
      }
      return res;
    });
  // The reply, once it lands, is what a repeat of this exact ask gets back.
  const promise = askPromise.then((res) => {
    if (res?.ok && res.text) recordSent(k, { text: String(res.text).slice(0, 20000), repliedAt: Date.now() });
    return res;
  });
  const sent = new Promise((resolve) => {
    sentWaiters.set(tab.id, resolve);
    const done = () => { resolve(); if (sentWaiters.get(tab.id) === resolve) sentWaiters.delete(tab.id); };
    promise.then(done, done);
  });
  return { promise, sent };
}

// Round-1 questions carry a sourcing request; most chatbots only produce
// URLs and named references when asked. Kept separate from run.question so
// the round-2 packet quotes the user's words, not ours.
// Round-1 add-in now lives in ext/prompts/query_prompt.md (armyPrompts).

// Round budget 120s -> 180s (Bill, v0.49): real failure data showed answers
// culled while sites were still thinking/streaming. Three minutes per round;
// finished bots end a round early anyway, so slow runs pay, fast ones don't.
export async function startRun({ question, botIds, roundBudgetMs = 180000, focusDwellMs = 10000, mockAnswers = {}, attachments = [], refine = null }) {
  const all = await adapters();
  const chosen = all.filter((a) => botIds.includes(a.id));
  const run = {
    id: `r${Date.now()}`,
    question,
    refine,        // pre-dispatch refinement record (original, readings, what was sent), or null
    botIds: chosen.map((a) => a.id),
    phase: 'answering',
    roundBudgetMs,
    focusDwellMs,
    mockAnswers,
    answers: {},   // botId -> result. Keyed, not pushed: no lost-update race.
    ballots: {},   // rankerId -> ballot
    aggVotes: {},  // rankerId -> round-3 ranking of the aggregates
    result: null,
    startedAt: new Date().toISOString(),
    attachmentCount: attachments.length,
  };
  // Attachments live under their own key, written once -- the run object is
  // re-saved constantly and must not drag megabytes of base64 with it.
  if (attachments.length) await chrome.storage.local.set({ ['att:' + run.id]: attachments });
  await save(run);
  await chrome.storage.local.set({ lastRunId: run.id });
  ensureStatusWindow();
  resetIcon();
  step(run.id);
  return run.id;
}

async function step(runId) {
  let run = await load(runId);
  if (!run || run.phase === 'done' || run.phase === 'failed') return;
  const all = await adapters();
  const byId = Object.fromEntries(all.map((a) => [a.id, a]));

  // Saves are serialized through a chain: parallel bots share one run object,
  // and interleaved storage writes of the same key must not reorder.
  let chain = Promise.resolve();
  const enqueueSave = () => (chain = chain.then(() => save(run)));

  if (run.phase === 'answering') {
    run.roundStartedAt = Date.now();
    // Injected answers (mock control group): recorded as-is, no tab involved.
    for (const [id, text] of Object.entries(run.mockAnswers ?? {})) {
      if (run.botIds.includes(id) && !run.answers[id] && text?.trim()) {
        run.answers[id] = { botId: id, ok: true, text: text.trim(), via: 'injected' };
      }
    }
    await save(run);
    const askers = run.botIds.filter((id) => !run.answers[id]);
    const tabs = await prepareRound(askers.map((id) => byId[id]));
    // Round-1 only: hand every bot the user's attachments with the question.
    const P = await armyPrompts();
    // Prompt A/B: tag the run with which wording of each prompt file it used
    // (null = built-in default). tests/prompt-ab/score.mjs groups runs by it.
    run.promptTags ??= Object.fromEntries(['query', 'aggregate', 'final']
      .map((k) => [k, P[k] ? hash(P[k]).toString(36) : null]));
    const atts = run.attachmentCount
      ? (await chrome.storage.local.get('att:' + run.id))['att:' + run.id] ?? [] : [];
    const settleAnswer = async (id, res, retried) => {
      run.answers[id] = { ...res, answeredAt: Date.now(), ...(retried ? { retried: true } : {}) };
      // Refusal / non-responsiveness heuristics at capture time: on
      // sensitive queries you want to know a bot declined -- and a greeting
      // or counter-question is not an answer -- even if the group round
      // never happens.
      // A stance decline ("I won't take sides on this; supporters say ...")
      // is checked first: it often opens with refusal words but keeps
      // answering, and it stays in the answer pool (v0.74, e2e finding).
      if (res.ok && looksStanceDecline(res.text)) run.answers[id].stanceDeclined = true;
      else if (res.ok && looksRefusal(res.text)) {
        run.answers[id].refused = true;
        // Policy refusal vs "I have no live data": different anomalies,
        // recorded apart so the ledger can tell a censor from a bot that
        // simply cannot browse.
        run.answers[id].refusedKind = refusalKind(res.text);
      }
      else if (res.ok && looksNonResponsive(res.text, run.question)) run.answers[id].nonresponsive = true;
      if (res.tabId) paintTab(res.tabId, res.ok ? 'green' : 'red', res.ok ? '\u2713' : '\u2717');
      recordOutcome(run, id, run.answers[id], 1);
      await enqueueSave();
    };
    run.answeringMs = await staggerRound(run, askers, (id, left) => {
      (run.launched ??= {})[id] = Date.now();
      enqueueSave(); // persist NOW so the console's poll shows the lamp go yellow at launch
      return launchAsk(byId[id], tabs[id], run.question + '\n\n' + (P.query ?? DEFAULT_QUERY_ADDIN), left, atts, [], false, undefined, 'Round 1 \u2014 question');
    }, (id, res) => settleAnswer(id, res, false));
    await chain;
    // ONE SECOND CHANCE (Bill, v0.76): a transient failure must not cost a
    // soldier the whole run. Retryable codes get ONE more ask in a fresh
    // chat, inside their own retry window. Hard walls (login, rate limit,
    // message-too-long, policy) are not retried -- they would fail the same
    // way or worse.
    const retry1 = askers.filter((id) => run.answers[id] && !run.answers[id].ok && RETRYABLE.has(run.answers[id].error));
    if (retry1.length) {
      const tabs2 = await prepareRound(retry1.map((id) => byId[id]));
      await staggerRound({ roundBudgetMs: RETRY_BUDGET_MS, focusDwellMs: run.focusDwellMs }, retry1, (id, left) => {
        (run.launched ??= {})[id] = Date.now();
        enqueueSave();
        // The failed first attempt already burned the dedup key; the retry
        // declares itself with its own key instead of being read as DUPLICATE.
        const text2 = run.question + '\n\n' + (P.query ?? DEFAULT_QUERY_ADDIN);
        return launchAsk(byId[id], tabs2[id], text2, left, atts, [], false, text2 + '\u0000retry', 'Round 1 \u2014 question (retry)');
      }, (id, res) => settleAnswer(id, res, true));
      await chain;
    }
    run.phase = 'synthesis';
    await enqueueSave();
    await chain;
  }

  if (run.phase === 'synthesis') {
    const ok = Object.values(run.answers).filter((a) => a.ok && a.text);
    if (ok.length < 2) {
      run.phase = 'failed';
      run.error = 'NEED_TWO_ANSWERS';
      await save(run);
      surfaceConsole();
      return;
    }
    const nameOf = Object.fromEntries(all.map((a) => [a.id, a.label ?? a.id]));
    const pool = ok.map((a) => ({ botId: a.botId, name: nameOf[a.botId], text: a.text, ok: true }));
    pool.question = run.question;

    // Injected mocks answer but never vote: there is no model behind them to
    // judge with, and canned preferences would contaminate the measurement.
    const voters = run.botIds.filter((id) =>
      ok.some((a) => a.botId === id) && !(run.mockAnswers?.[id]?.trim()));
    const tabs = await keepRound(voters.map((id) => byId[id]));
    const P2 = await armyPrompts();
    run.synthStartedAt = Date.now();
    await save(run);
    const launchBallot = (tabmap, note, retryKey = '') => (id, left) => {
      (run.voting ??= {})[id] = Date.now();
      enqueueSave(); // live status: judge shows "working" the moment it is asked
      const b = buildSynthesis(pool, id, hash(id + run.id), P2.aggregate, byId[id].maxPromptChars);
      return launchAsk(byId[id], tabmap[id], b.prompt, left, [], [], false, retryKey ? b.prompt + retryKey : undefined, note).then(({ promise, sent }) => ({
        sent, promise: promise.then((res) => ({ res, labels: b.labels })),
      }));
    };
    const settleBallot = (retried) => async (id, { res, labels }) => {
      const syn = res.ok
        ? parseSynthesis(res.text, labels)
        : { ok: false, ranking: { ok: false, error: res.error }, synthesis: '',
            verdicts: [], divergences: [], aspects: [], finalSources: [], distinctions: [], citations: [], caveats: [] };
      if (res.tabId) paintTab(res.tabId, res.ok ? 'green' : 'red', res.ok ? '\u2713\u2713' : '\u2717');
      // A judge that replied but would not judge (no machine-readable
      // ballot) is classified like a round-1 answer: refusal, non-answer,
      // or a reply in the wrong format (v0.74).
      recordOutcome(run, id, judgeOutcome(res, syn.structured === true || syn.ranking?.ok === true), 2);
      run.ballots[id] = {
        rankerId: id, labels, raw: res.text ?? '', error: res.ok ? undefined : res.error,
        parsed: syn.ranking, synthesis: syn.synthesis,
        verdicts: syn.verdicts, divergences: syn.divergences,
        aspects: syn.aspects, finalSources: syn.finalSources ?? [], distinctions: syn.distinctions ?? [], citations: syn.citations ?? [],
        caveats: syn.caveats, structured: syn.structured === true, feedback: syn.promptFeedback ?? [],
        ...(retried ? { retried: true } : {}),
      };
      await enqueueSave();
    };
    run.synthesisMs = await staggerRound(run, voters, launchBallot(tabs, 'Round 2 \u2014 judging packet'), settleBallot(false));
    await chain;
    // Dropout rescue (Bill, v0.76): a judge whose ballot ask failed on a
    // transient code gets ONE nudge before the round closes.
    const retry2 = voters.filter((id) => run.ballots[id]?.error && RETRYABLE.has(run.ballots[id].error));
    if (retry2.length) {
      const tabs2 = await keepRound(retry2.map((id) => byId[id]));
      await staggerRound({ roundBudgetMs: RETRY_BUDGET_MS, focusDwellMs: run.focusDwellMs }, retry2,
        launchBallot(tabs2, 'Round 2 \u2014 judging packet (retry)', '\u0000retry'), settleBallot(true));
      await chain;
    }
    // The judges have now read every reply in full: let a majority overrule
    // capture-time refusal flags that were heuristic false positives.
    // Judges acquitted a capture-time refusal: the failure log must say so,
    // or it keeps a false GUARDRAIL entry (v0.74, e2e-failures finding).
    for (const id of overruleRefusals(run.answers, run.ballots)) amendOutcome(run, id, 1, failureCategory(run.answers[id]));
    run.phase = 'citecheck';
    await save(run);
  }

  // Citation audit: every URL the answers and aggregates cite gets a
  // liveness probe (and, with the optional permission, status + relevance).
  // No tabs, no bots, all fetches in parallel -- seconds, not a round. The
  // results are stored on the run AND handed to the round-3 judges.
  if (run.phase === 'citecheck') {
    const claims = {};
    const add = (url, claim) => { if (claims[url] === undefined) claims[url] = claim ?? ''; };
    for (const a of Object.values(run.answers)) {
      if (a.ok && a.text) for (const u of extractUrls(a.text)) add(u, contextAround(a.text, u));
    }
    for (const b of Object.values(run.ballots)) {
      for (const c of b.citations ?? []) for (const u of extractUrls(String(c.cite))) add(u, c.supports || '');
      if (b.synthesis) for (const u of extractUrls(b.synthesis)) add(u, contextAround(b.synthesis, u));
    }
    const urls = Object.keys(claims).slice(0, 20); // cap: an audit, not a crawl
    run.citeStartedAt = Date.now();
    await save(run);
    const audit = {};
    await Promise.allSettled(urls.map(async (u) => {
      const p = await probeUrl(u);
      audit[u] = {
        state: p.state, httpStatus: p.httpStatus,
        relevance: relevanceOf(claims[u], p.text),
        claim: String(claims[u] ?? '').slice(0, 160),
      };
    }));
    run.citeAudit = audit;
    run.citeCheckMs = Date.now() - run.citeStartedAt;
    run.phase = 'aggvote';
    await save(run);
  }

  // Round 3: the aggregate vote. The judges rank the ROUND-2 AGGREGATES on
  // strength (points the argument depends on, reputable citations); the
  // winner's aggregate is the ChatBot Army answer. Skipped gracefully when
  // fewer than two clean aggregates exist -- the hero then falls back to the
  // response-vote winner's aggregate, as before.
  if (run.phase === 'aggvote') {
    const nameOf = Object.fromEntries(all.map((a) => [a.id, a.label ?? a.id]));
    const aggs = Object.values(run.ballots)
      .filter((b) => b.structured && b.synthesis)
      .map((b) => ({ botId: b.rankerId, name: nameOf[b.rankerId], text: b.synthesis }));
    aggs.question = run.question;
    const voters = run.botIds.filter((id) =>
      run.ballots[id] && run.answers[id]?.ok && !(run.mockAnswers?.[id]?.trim()));
    if (aggs.length >= 2 && voters.length >= 1) {
      const tabs = await keepRound(voters.map((id) => byId[id]));
      run.aggStartedAt = Date.now();
      await save(run);
      const P3 = await armyPrompts();
      const launchVote = (tabmap, note, retryKey = '') => (id, left) => {
        (run.aggVoting ??= {})[id] = Date.now();
        enqueueSave(); // live status: elector shows "working" the moment its packet goes out
        // Staged when oversized (Bill's design): each aggregate as its own
        // message in the judge's conversation, then the ranking ask -- no
        // truncation unless a single aggregate alone exceeds the composer.
        const b = buildAggregateVoteStaged(aggs, id, run.citeAudit, P3.final, byId[id].maxPromptChars);
        return launchAsk(byId[id], tabmap[id], b.messages[b.messages.length - 1], left, [], b.messages.slice(0, -1), false, retryKey ? b.messages[b.messages.length - 1] + retryKey : undefined, note).then(({ promise, sent }) => ({
          sent, promise: promise.then((res) => ({ res, labels: b.labels })),
        }));
      };
      const settleVote = (retried) => async (id, { res, labels }) => {
        (run.aggVotes ??= {})[id] = {
          rankerId: id, labels, raw: res.text ?? '', error: res.ok ? undefined : res.error,
          parsed: res.ok ? parseBallotReply(res.text, labels) : { ok: false, error: res.error },
          ...(retried ? { retried: true } : {}),
        };
        if (res.tabId) paintTab(res.tabId, res.ok ? 'green' : 'red', res.ok ? '✓✓✓' : '✗');
        recordOutcome(run, id, judgeOutcome(res, run.aggVotes[id].parsed?.ok === true), 3);
        await enqueueSave();
      };
      run.aggVoteMs = await staggerRound(run, voters, launchVote(tabs, 'Round 3 \u2014 election ballot'), settleVote(false));
      await chain;
      // Dropout rescue, round 3 (Bill, v0.76): one nudge for a failed
      // election ballot too, same transient-codes-only rule.
      const retry3 = voters.filter((id) => run.aggVotes?.[id]?.error && RETRYABLE.has(run.aggVotes[id].error));
      if (retry3.length) {
        const tabs2 = await keepRound(retry3.map((id) => byId[id]));
        await staggerRound({ roundBudgetMs: RETRY_BUDGET_MS, focusDwellMs: run.focusDwellMs }, retry3,
          launchVote(tabs2, 'Round 3 \u2014 election ballot (retry)', '\u0000retry'), settleVote(true));
        await chain;
      }
    }

    const ballots = Object.values(run.ballots);
    run.result = aggregate(ballots);
    run.result.agreement = measureAgreement({
      ballots, answers: Object.values(run.answers),
      ranked: run.result.ranked, spread: run.result.consensus.spread,
    });
    const aggBallots = Object.values(run.aggVotes ?? {});
    // The round-3 ELECTION counts every judge's full ranking, self-vote
    // included (Bill's rule): all bots vote, so one bias is diluted, and
    // censoring self-votes would distort the tally it was built to protect.
    run.result.aggregate = aggBallots.some((b) => b.parsed?.ok) ? aggregate(aggBallots, { countSelf: true }) : null;
    // The base64 attachments served their round; free the storage.
    if (run.attachmentCount) chrome.storage.local.remove('att:' + run.id).catch(() => {});
    run.phase = 'done';
    run.finishedAt = new Date().toISOString();
    await save(run);
    setVerdictIcon(run.result.agreement);
    surfaceConsole();
  }
}

// The microwave ding: when the run ends -- and ONLY then, never mid-run, the
// focus rotation owns the stage while bots stream -- the console tab comes to
// the front so a glance says "all done".
async function surfaceConsole() {
  try {
    const [t] = await chrome.tabs.query({ url: chrome.runtime.getURL('ui/console.html') });
    if (!t) return;
    await chrome.tabs.update(t.id, { active: true });
    await chrome.windows.update(t.windowId, { focused: true });
  } catch { /* console closed; the toolbar icon still reports */ }
}

// Toolbar icon, drawn per run. One bit of meaning: tight cluster = the army
// converged, scattered dots = it did not. Colour (green/amber/red) says the
// same thing again because colour reads before shape at 16px. The percentage
// lives in the badge, never in the picture.
const ICON_COLOR = { settled: '#5fb87a', contested: '#e8a33d', scattered: '#d95f5a', unmeasured: '#7e97a3' };
function drawVerdict(size, m) {
  const c = new OffscreenCanvas(size, size);
  const g = c.getContext('2d');
  g.clearRect(0, 0, size, size);
  const n = Math.max(2, Math.min(9, m.answered || 2));
  const r = size / 2, dot = size / 9;
  // Radius of the ring the dots sit on: 0 when everyone agrees, the full
  // face when nobody does.
  const disagree = m.judged ? 1 - m.sameConclusion / (m.judged + m.refused) : (m.label === 'unmeasured' ? 0.5 : 0);
  const ring = r * 0.72 * disagree + dot * 0.6;
  g.fillStyle = ICON_COLOR[m.label] ?? ICON_COLOR.unmeasured;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 - Math.PI / 2;
    g.beginPath();
    g.arc(r + Math.cos(a) * ring, r + Math.sin(a) * ring, dot, 0, Math.PI * 2);
    g.fill();
  }
  return g.getImageData(0, 0, size, size);
}
async function setVerdictIcon(m) {
  try {
    await chrome.action.setIcon({ imageData: { 16: drawVerdict(16, m), 32: drawVerdict(32, m) } });
    const of = m.judged + m.refused;
    await chrome.action.setBadgeBackgroundColor({ color: ICON_COLOR[m.label] ?? ICON_COLOR.unmeasured });
    await chrome.action.setBadgeText({ text: of ? `${Math.round((100 * m.sameConclusion) / of)}%` : '' });
  } catch { /* icon is decoration; the console has the numbers */ }
}
async function resetIcon() {
  try {
    await chrome.action.setIcon({ path: { 16: 'icons/16.png', 32: 'icons/32.png', 48: 'icons/48.png', 128: 'icons/128.png' } });
    await chrome.action.setBadgeText({ text: '' });
  } catch { /* ignore */ }
}

// Launch each bot in the foreground, then rotate to the next as soon as its
// submit took (the content script's 'askSent' signal) plus a short grace, or
// after focusDwellMs at most -- foreground focus matters at paste time, not
// while the model streams. Earlier bots keep streaming in the background.
// Wall-clock budget applies to the whole round; a bot launched with no
// budget left is culled.
const SENT_GRACE_MS = 750;
// Failure codes worth ONE automatic second attempt: transient transport
// trouble, not hard walls. LOGIN_REQUIRED, RATE_LIMITED, MSG_TOO_LONG and
// policy refusals are excluded -- a retry hits the same wall.
const RETRYABLE = new Set(['SUBMIT_LOST', 'SUBMIT_IGNORED', 'NO_SUBMIT', 'NO_REPLY_TIMEOUT',
  'PASTE_REJECTED', 'NO_RESPONSE', 'STREAMED_NO_CAPTURE', 'NO_CHANNEL', 'TIMEOUT', 'STILL_STREAMING', 'NO_INPUT']);
const RETRY_BUDGET_MS = 90000;

async function staggerRound(run, ids, launch, settle) {
  const start = Date.now();
  const pending = [];
  const todo = ids.filter((id, i) => ids.indexOf(id) === i);
  for (let i = 0; i < todo.length; i++) {
    const id = todo[i];
    const left = run.roundBudgetMs - (Date.now() - start);
    const { promise, sent } = await launch(id, left);
    pending.push(promise.then((res) => settle(id, res)));
    if (i < todo.length - 1) {
      await Promise.race([(sent ?? promise).then(() => sleep(SENT_GRACE_MS)), sleep(run.focusDwellMs)]);
    }
  }
  // Bill (v0.49): 5s after the LAST launch of the round, bring the console
  // back to front so the evaluation is visible while the bots stream.
  // (Distinct from the openBot no-auto-return rule, which still holds for
  // deliberate check-the-bot clicks.)
  focusConsoleAfter(RETURN_TO_CONSOLE_MS);
  await Promise.allSettled(pending);
  return Date.now() - start;
}

const RETURN_TO_CONSOLE_MS = 5000;
async function focusConsole() {
  const url = chrome.runtime.getURL('ui/console.html');
  const tabs = await chrome.tabs.query({ url: url + '*' }).catch(() => []);
  const wid = await armyWindowId();
  const t = tabs.find((x) => !wid || x.windowId === wid) || tabs[0];
  if (!t) return;
  await chrome.tabs.update(t.id, { active: true }).catch(() => {});
  await chrome.windows.update(t.windowId, { focused: true }).catch(() => {});
}
function focusConsoleAfter(ms) {
  setTimeout(() => { focusConsole().catch(() => {}); }, ms);
}

// Chrome has no per-tab color API; a one-tab colored GROUP is the visible
// substitute. Green ring = answered, red ring = failed, yellow = working.
async function paintTab(tabId, color, title) {
  try {
    const [t] = await chrome.tabs.query({}).then((ts) => ts.filter((x) => x.id === tabId));
    if (!t) return;
    const gid = t.groupId && t.groupId > 0 ? t.groupId : await chrome.tabs.group({ tabIds: tabId });
    await chrome.tabGroups.update(gid, { color, title });
  } catch { /* tab groups unavailable; title marks still apply */ }
}


// Tabs opened by windows.create carry no adapter id; match them back by URL
// so the army owns them (and never touches any other tab of that service).
async function ownWindowTabs(windowId, chosen) {
  const tabs = await chrome.tabs.query({ windowId });
  for (const a of chosen) {
    const t = tabs.find((x) => (x.pendingUrl || x.url) === a.home);
    if (t) await own(a.id, t.id);
  }
}

const hash = (s) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
};

chrome.runtime.onMessage.addListener((msg, _s, respond) => {
  if (msg?.cmd === 'askSent') { sentWaiters.get(_s?.tab?.id)?.(); respond({ ok: true }); return false; }
  // Whichever window the console speaks from IS the army window.
  if (_s?.tab?.windowId && (_s.tab.url ?? '').startsWith(chrome.runtime.getURL('ui/console.html'))) {
    chrome.storage.local.get('armyWindowId').then(({ armyWindowId: id }) => {
      if (id !== _s.tab.windowId) chrome.storage.local.set({ armyWindowId: _s.tab.windowId });
    });
  }
  if (msg?.cmd === 'startRun') {
    startRun(msg).then((id) => respond({ ok: true, runId: id }));
    return true;
  }
  if (msg?.cmd === 'getRun') {
    load(msg.runId).then((run) => respond({ ok: true, run }));
    return true;
  }
  if (msg?.cmd === 'resume') {
    step(msg.runId).then(() => respond({ ok: true }));
    return true;
  }
  if (msg?.cmd === 'listRuns') {
    chrome.storage.local.get(null).then((all) => {
      const runs = Object.entries(all)
        .filter(([k]) => k.startsWith('run:'))
        .map(([, v]) => v)
        .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
      respond({ ok: true, runs });
    });
    return true;
  }
  if (msg?.cmd === 'scout') {
    (async () => {
      const all = await adapters();
      // Army window only: a Gemini tab in some other window is not ours and
      // must never light a roster chip (it was the tab Bill kept landing in).
      // The owned tab wins when present; otherwise any tab of that service
      // in the army window (a sign-in tab the user opened by hand).
      const wid = await armyWindowId();
      const tabs = await chrome.tabs.query(wid ? { windowId: wid } : {});
      const owned = await ownedTabs();
      const out = [];
      for (const a of all) {
        // Optional soldiers (Bill, v0.76): Perplexity/Copilot/Mistral ship
        // without host access to keep the store manifest narrow. Until the
        // user grants their origin (one roster click, runtime permission
        // under optional_host_permissions), they report no-access; after the
        // grant, ensureScript injects on demand like any other bot.
        if (a.optional && !(await chrome.permissions.contains({ origins: originsOf(a) }).catch(() => false))) {
          out.push({ id: a.id, state: 'no-access' });
          continue;
        }
        const hit = tabs.find((t) => t.id === owned[a.id])
          ?? tabs.find((t) => t.url && a.match.some((mm) => globToRe(mm).test(t.url)));
        if (!hit) { out.push({ id: a.id, state: 'no-tab' }); continue; }
        let state = 'login';
        if (await ensureScript(hit.id)) {
          try {
            const r = await chrome.tabs.sendMessage(hit.id, { cmd: 'ready' });
            state = r?.input ? 'ready' : 'login';
          } catch { state = 'login'; }
        }
        out.push({ id: a.id, state, tabId: hit.id });
      }
      respond({ ok: true, scout: out });
    })();
    return true;
  }
  if (msg?.cmd === 'openBot') {
    (async () => {
      const all = await adapters();
      const a = all.find((x) => x.id === msg.botId);
      if (!a) return respond({ ok: false });
      if (msg.tabId) {
        const t = await chrome.tabs.get(msg.tabId).catch(() => null);
        if (t && (await inArmyWindow(t))) {
          await chrome.tabs.update(t.id, { active: true }).catch(() => {});
          await chrome.windows.update(t.windowId, { focused: true }).catch(() => {});
          // No auto-return (Bill, v0.47.1): the user clicked to CHECK the
          // bot's work, which takes as long as it takes. They switch back
          // themselves when done.
          return respond({ ok: true, focused: true });
        }
        // Tab is gone — fall through and open a fresh one.
      }
      // Open WITHOUT stealing focus: the tab loads in the background (in the
      // army window when one exists) and the console stays in front. The
      // roster chip lights up when the scout sees it; a login-state chip
      // click (the tabId path above) is the deliberate "take me there".
      const windowId = await armyWindowId();
      const tab = await chrome.tabs.create({ url: a.home, active: false, ...(windowId ? { windowId } : {}) })
        .catch(() => chrome.tabs.create({ url: a.home, active: false }));
      await own(a.id, tab.id); // the army will reuse this tab (fresh chat each round)
      respond({ ok: true, tabId: tab.id });
    })();
    return true;
  }
  if (msg?.cmd === 'reopenArmy') {
    (async () => {
      const old = await armyWindowId();
      if (old) { try { await chrome.windows.remove(old); } catch { /* already gone */ } }
      // A SPAWN is a clean slate: abandon every previously owned tab so the
      // new army never reuses a stale conversation from the old one.
      await chrome.storage.local.remove(['armyWindowId', 'ownedTabs']);
      const all = await adapters();
      const chosen = all.filter((a) => msg.botIds.includes(a.id));
      const win = await chrome.windows.create({
        url: [chrome.runtime.getURL('ui/console.html'), ...chosen.map((a) => a.home)],
        focused: true,
      });
      await chrome.storage.local.set({ armyWindowId: win.id });
      await ownWindowTabs(win.id, chosen);
      respond({ ok: true, windowId: win.id });
    })();
    return true;
  }
  if (msg?.cmd === 'muster') {
    (async () => {
      const all = await adapters();
      const chosen = all.filter((a) => msg.botIds.includes(a.id));
      let wid = await armyWindowId();
      if (!wid) {
        const win = await chrome.windows.create({
          url: [chrome.runtime.getURL('ui/console.html'), ...chosen.map((a) => a.home)],
          focused: true,
        });
        wid = win.id;
        await chrome.storage.local.set({ armyWindowId: wid });
        await ownWindowTabs(wid, chosen);
      } else {
        for (const a of chosen) await tabFor(a); // fill any missing tabs into the window
        await chrome.windows.update(wid, { focused: true }).catch(() => {});
      }
      respond({ ok: true, windowId: wid });
    })();
    return true;
  }
  if (msg?.cmd === 'readiness') {
    (async () => {
      const all = await adapters();
      const out = [];
      for (const a of all.filter((x) => msg.botIds.includes(x.id))) {
        const { tab } = await tabFor(a);
        let state = 'no-tab';
        if (tab && (await ensureScript(tab.id))) {
          try {
            const r = await chrome.tabs.sendMessage(tab.id, { cmd: 'ready' });
            state = r?.input ? 'ready' : 'login';
          } catch { state = 'no-script'; }
        }
        out.push({ id: a.id, state, tabId: tab?.id });
      }
      respond({ ok: true, readiness: out });
    })();
    return true;
  }
  // Pre-dispatch refinement: one bot, one ask, in that bot's own tab -- a fresh
  // chat, except a follow-up auto-refine on the SAME question (msg.reuseTab),
  // which continues its refine chat. Round 1 of the run that follows starts
  // its own fresh chat, so the refine exchange never leaks into the answers.
  if (msg?.cmd === 'refine') {
    (async () => {
      const all = await adapters();
      const a = all.find((x) => x.id === msg.botId);
      if (!a) return respond({ ok: false, error: 'NO_ADAPTER' });
      const P = await armyPrompts();
      const tab = await (msg.reuseTab ? reuseChat(a) : freshChat(a)).catch(() => null);
      // quiet: the auto-refine ask (console, 5 s typing pause) runs in the
      // bot's tab without activating it, so the user stays on the console.
      const prompt = buildRefine(msg.question, P.refine, msg.intent, null, msg.path ?? []);
      const { promise } = await launchAsk(a, tab, prompt, 120000, [], [], !!msg.quiet, undefined, 'Refine \u2014 intent and idea tree');
      const res = await promise;
      if (!res.ok) return respond({ ok: false, error: res.error, botId: a.id, tabId: res.tabId });
      const parsed = parseRefine(res.text);
      respond({ ok: parsed.ok, error: parsed.ok ? undefined : 'UNPARSED', botId: a.id, tabId: res.tabId, raw: res.text, prompt, cached: res.cached === true, ...parsed });
    })().catch((e) => respond({ ok: false, error: 'REFINE_THREW', detail: String(e) }));
    return true;
  }
  if (msg?.cmd === 'listAdapters') {
    adapters().then((a) => respond({ ok: true, adapters: a }));
    return true;
  }
});
chrome.action.onClicked.addListener(() => chrome.runtime.openOptionsPage());
