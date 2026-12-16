// ChatBot Army - content script.
// One generic engine; every site-specific fact lives in adapters/*.json.

(() => {
  if (window.__chatbotArmyLoaded) return;
  window.__chatbotArmyLoaded = true;

  let adapter = null;

  const globToRe = (g) =>
    new RegExp('^' + g.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$');

  async function loadAdapter() {
    const idx = await fetch(chrome.runtime.getURL('adapters/index.json')).then((r) => r.json());
    for (const file of idx.adapters) {
      const a = await fetch(chrome.runtime.getURL('adapters/' + file)).then((r) => r.json());
      if (a.match.some((m) => globToRe(m).test(location.href))) return withLearned(a);
    }
    return null;
  }

  // SELF-REPAIR (Bill, v0.73): when the adapter's selector fails and the
  // generic hunt finds the question box or the reply instead, the selector
  // that worked is remembered per bot (storage key `learned`) and tried
  // FIRST from then on, ahead of the adapter's own. The console lists what
  // was learned and can forget it.
  async function withLearned(a) {
    try {
      const { learned = {} } = await chrome.storage.local.get('learned');
      const L = learned[a.id];
      if (L?.input) a.input.selector = L.input + ', ' + a.input.selector;
      if (L?.response) a.response.selector = L.response + ', ' + a.response.selector;
      if (L) a.learned = { input: L.input ?? null, response: L.response ?? null };
    } catch { /* storage unavailable: the adapter as shipped */ }
    return a;
  }
  async function learn(kind, sel) {
    if (!sel || !adapter) return;
    try {
      const { learned = {} } = await chrome.storage.local.get('learned');
      const L = (learned[adapter.id] ??= {});
      if (L[kind] === sel) return;
      L[kind] = sel; L[kind + 'At'] = Date.now();
      await chrome.storage.local.set({ learned });
      // ...and use it at once: this page's adapter is cached, so without
      // this the later rounds in the same tab hunted again (v0.74).
      if (!adapter[kind].selector.split(',').map((x) => x.trim()).includes(sel)) adapter[kind].selector = sel + ', ' + adapter[kind].selector;
    } catch { /* best effort */ }
  }
  // A selector for one element that is stable across page loads: an id that
  // is not generated, a test id, an aria-label or placeholder, or two plain
  // class names. Only returned when it matches that element and nothing else.
  function selectorFor(el) {
    const tag = el.tagName.toLowerCase();
    const q = (v) => String(v).replace(/["\\]/g, '\\$&');
    const ce = el.getAttribute('contenteditable') === 'true' ? '[contenteditable="true"]' : '';
    const aria = el.getAttribute('aria-label'), ph = el.getAttribute('placeholder'), tid = el.getAttribute('data-testid');
    const tries = [];
    if (el.id && !/\d{3,}|:/.test(el.id)) tries.push('#' + CSS.escape(el.id));
    if (tid) tries.push(`${tag}[data-testid="${q(tid)}"]`);
    if (aria) tries.push(`${tag}${ce}[aria-label="${q(aria)}"]`);
    if (ph) tries.push(`${tag}[placeholder="${q(ph)}"]`);
    const cls = [...el.classList].filter((c) => /^[A-Za-z][A-Za-z-]{2,23}$/.test(c)).slice(0, 2);
    if (cls.length) tries.push(tag + ce + cls.map((c) => '.' + CSS.escape(c)).join(''));
    if (ce) tries.push(tag + ce);
    for (const s of tries) {
      try { const m = document.querySelectorAll(s); if (m.length === 1 && m[0] === el) return s; } catch { /* next */ }
    }
    return null;
  }

  const $ = (sel) => (sel ? document.querySelector(sel) : null);
  const $$ = (sel) => (sel ? Array.from(document.querySelectorAll(sel)) : []);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  async function waitFor(sel, ms) {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
      const el = $(sel);
      if (el) return el;
      await sleep(150);
    }
    return null;
  }

  // React and ProseMirror both ignore a plain `.value =` assignment, for
  // different reasons. Handle each on its own terms.
  function setText(el, text, kind) {
    el.focus();
    const isTextarea = el.tagName === 'TEXTAREA' || el.tagName === 'INPUT';
    const useTextarea = kind === 'textarea' || (kind === 'auto' && isTextarea);

    if (useTextarea) {
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement : HTMLInputElement;
      const setter = Object.getOwnPropertyDescriptor(proto.prototype, 'value').set;
      setter.call(el, text);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    }

    // contenteditable: execCommand keeps the editor's own model in sync.
    // A node the site has since swapped out (claude.ai re-renders its
    // composer) can't take a selection -- the caller re-finds it and retries.
    if (!el.isConnected) return false;
    const sel = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(el);
    sel.removeAllRanges();
    sel.addRange(range);
    const ok = document.execCommand('insertText', false, text);
    if (!ok) {
      el.textContent = text;
      el.dispatchEvent(new InputEvent('input', { bubbles: true, data: text }));
    }
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }

  async function clickSubmit(a) {
    const btn = await waitFor(a.submit.selector, 5000);
    if (btn && !btn.disabled) {
      btn.click();
      return true;
    }
    // Fallback: Enter on the composer. Some composers only bind keydown.
    const input = $(a.input.selector);
    if (!input) return false;
    input.focus();
    for (const type of ['keydown', 'keypress', 'keyup']) {
      input.dispatchEvent(
        new KeyboardEvent(type, {
          key: 'Enter', code: 'Enter', keyCode: 13, which: 13,
          bubbles: true, cancelable: true,
        })
      );
    }
    return true;
  }

  const normText = (s) => String(s ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
  function extractResponse(a, sentText, baseCount) {
    const nodes = $$(a.response.selector);
    if (!nodes.length) return '';
    if (a.response.pick === 'first') return (nodes[0].innerText || '').trim();
    // Generic selectors sometimes snag a tiny counter/label as the "last"
    // node; the real reply is the longest of the trailing few. And the
    // user's OWN message can match the selector too -- Grok did this in the
    // field, so the captured "answer" was the prompt echoed back. Anything
    // that begins with the text we just typed is the echo, never the reply.
    // In a REUSED conversation an older, longer reply sits in that tail and
    // would win -- so when the node count before the ask is known, only the
    // nodes added since are candidates (v0.66.1).
    const sentKey = sentText ? normText(sentText).slice(0, 100) : null;
    const fresh = Number.isInteger(baseCount) && nodes.length > baseCount ? nodes.slice(baseCount) : nodes.slice(-4);
    const tail = fresh.map((n) => (n.innerText || n.textContent || '').trim())
      .filter((t) => !sentKey || !normText(t).startsWith(sentKey));
    return tail.reduce((a2, b2) => (b2.length > a2.length ? b2 : a2), '');
  }

  // Response discovery, second tier (v0.71): when a redesign rots the
  // adapter's response selector, a reply can be on screen while nothing is
  // captured (ChatGPT, 2026-11-16: data-message-author-role was removed).
  // Hunt generically, the way huntComposer does for the input: containers
  // that sites use for an assistant reply. Anything holding the text we just
  // typed is the echo or a wrapper around the whole conversation, never the
  // reply. Of what is left, the LAST outermost container is the newest reply.
  const HUNT_RESPONSE_SEL = '[data-message-author-role="assistant"],[data-content-search-unit-key$=":assistant"],[data-role="assistant"],' +
    '[class*="assistant" i],.markdown,.prose,[class*="markdown" i],[class*="response-content" i],message-content,model-response';
  function huntResponse(sentText) {
    const sentKey = sentText ? normText(sentText).slice(0, 100) : null;
    const cands = [...document.querySelectorAll(HUNT_RESPONSE_SEL)]
      .filter((n) => isVisible(n) && !n.closest('form, nav, aside, header, footer, textarea, [contenteditable="true"]'))
      .map((n) => ({ n, t: (n.innerText || '').trim() }))
      .filter(({ t }) => t.length >= 20 && !(sentKey && normText(t).includes(sentKey)));
    const outer = cands.filter(({ n }) => !cands.some((o) => o.n !== n && o.n.contains(n)));
    if (!outer.length) return { t: '', sel: null };
    const hit = outer[outer.length - 1];
    // which of the generic patterns matched: that is the selector to learn
    return { t: hit.t, sel: HUNT_RESPONSE_SEL.split(',').find((p) => { try { return hit.n.matches(p); } catch { return false; } }) ?? null };
  }

  // Image replies (v0.72): asked for a picture, Gemini and Grok answer with a
  // generated image and little or no text. Text capture alone read that as
  // an empty or non-responsive reply. Count the large images on the page
  // outside the site chrome; new ones since the ask are the bot's.
  function bigImages() {
    return [...document.querySelectorAll('img')].filter((im) => im.naturalWidth >= 200 && im.naturalHeight >= 200
      && isVisible(im) && !im.closest('nav, aside, header, footer, form')).length;
  }

  // A stop-generating control is often hidden rather than removed, so mere
  // presence in the DOM proves nothing -- it has to actually be on screen.
  function isVisible(el) {
    if (!el) return false;
    const s = getComputedStyle(el);
    if (s.display === 'none' || s.visibility === 'hidden' || s.opacity === '0') return false;
    return el.offsetWidth > 0 || el.offsetHeight > 0 || s.position === 'fixed';
  }
  const streamingNow = (a) => !!(a.streaming?.selector && isVisible($(a.streaming.selector)));

  // Generic activity (v0.50): reasoning models (DeepSeek R1, o-series) can
  // "think" for minutes behind UI the adapter's streaming selector never
  // matched -- which read as "sent, reply never came". These signals say the
  // page is WORKING even when the adapter selector misses: a stop control or
  // a visible thinking/reasoning badge. Used ONLY to arm the wait-longer
  // grace and to classify STILL_STREAMING -- never as a completion blocker,
  // so a false positive cannot hang a finished reply.
  function genericBusy() {
    const stop = [...document.querySelectorAll('button[aria-label*="stop" i],[data-testid*="stop" i]')].find(isVisible);
    if (stop) return 'stop-control';
    const badge = [...document.querySelectorAll('[class*="thinking" i],[class*="reasoning" i],[aria-label*="thinking" i]')]
      .find((el2) => isVisible(el2) && (el2.innerText || '').length < 200);
    return badge ? 'thinking-badge' : '';
  }
  const activityNow = (a) => streamingNow(a) || !!genericBusy();

  // Composer discovery, two tiers (v0.50): the adapter's selector first; when
  // a redesign breaks it, hunt generically -- the LARGEST visible editable
  // field in the lower half of the viewport (that's where chat composers
  // live; search boxes sit at the top). The tier used is reported in diag.
  function huntComposer() {
    const score = ({ r }) => (r.width * Math.max(20, r.height)) * (1 + r.top / Math.max(1, innerHeight));
    const cands = [...document.querySelectorAll('textarea, [contenteditable="true"], div[role="textbox"]')]
      .filter((el2) => isVisible(el2) && el2.type !== 'search' && !el2.readOnly
        && !/search/i.test((el2.getAttribute('aria-label') || '') + (el2.getAttribute('placeholder') || '')))
      .map((el2) => ({ el: el2, r: el2.getBoundingClientRect() }))
      .filter(({ r }) => r.width >= 240);
    // Bigger wins; lower on the page wins (chat composers live at the
    // bottom, search boxes at the top) -- but position only RANKS a
    // candidate, it never excludes one.
    cands.sort((x, y) => score(y) - score(x));
    return cands[0]?.el ?? null;
  }
  // The adapter selector can match MORE than one element on a redesigned
  // page -- and the first match is often the site's own search bar, which is
  // exactly where a misdirected paste ends up. So: take ALL matches, drop
  // search-ish ones, and rank like the hunt does (bigger + lower wins).
  function bestAdapterMatch(sel) {
    const all = [...document.querySelectorAll(sel)].filter((el2) => isVisible(el2)
      && el2.type !== 'search'
      && !/search/i.test((el2.getAttribute('aria-label') || '') + (el2.getAttribute('placeholder') || '')));
    if (all.length <= 1) return all[0] ?? null;
    const score = (el2) => { const r = el2.getBoundingClientRect();
      return (r.width * Math.max(20, r.height)) * (1 + r.top / Math.max(1, innerHeight)); };
    return all.sort((x, y) => score(y) - score(x))[0];
  }
  async function findComposer(a, ms) {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
      const el2 = bestAdapterMatch(a.input.selector);
      if (el2) return { el: el2, via: 'adapter' };
      const alt = huntComposer();
      if (alt) return { el: alt, via: 'fallback-hunt' };
      await sleep(200);
    }
    return null;
  }

  // A real login wall, named as one: a visible password field, or a lone
  // prominent Log in / Sign up control with no composer anywhere. Beats
  // the old guess-in-parentheses ("no composer (login?)").
  function looksLoginWall() {
    if ([...document.querySelectorAll('input[type="password"]')].some(isVisible)) return true;
    const btn = [...document.querySelectorAll('button, a, [role="button"]')]
      .filter(isVisible)
      .map((el2) => (el2.innerText || '').replace(/\s+/g, ' ').trim().toLowerCase())
      .filter((t2) => /^(log ?in|sign ?in|sign ?up|get started|create account)$/.test(t2));
    return btn.length >= 1 && !huntComposer();
  }

  // ---- Failure forensics ----------------------------------------------------
  // When an ask fails, gather the on-page evidence a human would look for:
  // the URL, whether the prompt is still sitting in the composer, response
  // node counts, and any visible blocker banner. Field cases this catches:
  // Mistral's "Messages limit reached ... reset in 9 hours", Perplexity's
  // upgrade wall, Copilot's "Message exceeds 10240 characters".
  //
  // STRONG patterns are unambiguous limit language, safe to match anywhere on
  // the page. SOFT patterns ("upgrade", "sign in") only count inside a
  // visible dialog/alert -- sites like Perplexity keep a permanent "Upgrade
  // plan" chip in their chrome, and matching that body-wide would cry
  // RATE_LIMITED on every failure.
  const STRONG_RE = /(message limit|limit reached|reached your .{0,24}limit|rate limit|too many (requests|messages)|quota (reached|exceeded)|exceeds [\d,]+ characters|message is too long|character limit)/i;
  const SOFT_RE = /(upgrade (to|your|now|plan)|subscribe to continue|sign in to continue|log ?in to (continue|unlock)|verify (you are|you're) human|unusual activity|captcha)/i;
  function blockerText() {
    const boxes = [...document.querySelectorAll(
      '[role="dialog"],[role="alertdialog"],[role="alert"],[class*="modal" i],[class*="dialog" i],[class*="paywall" i],[class*="upsell" i],[class*="limit" i]')]
      .filter(isVisible);
    for (const el of boxes) {
      const t = (el.innerText || '').replace(/\s+/g, ' ').trim();
      if (t && (STRONG_RE.test(t) || SOFT_RE.test(t))) return t.slice(0, 240);
    }
    const line = (document.body?.innerText || '').split('\n')
      .map((s) => s.replace(/\s+/g, ' ').trim())
      .find((s) => s && STRONG_RE.test(s));
    return line ? line.slice(0, 240) : '';
  }
  // A blocker banner can NAME the failure better than our event evidence can.
  const classifyBlocker = (b) => !b ? null
    : /exceeds [\d,]+ characters|message is too long|character limit/i.test(b) ? 'MSG_TOO_LONG'
    : STRONG_RE.test(b) ? 'RATE_LIMITED'
    : 'BLOCKED_BY_PAGE';
  // Unexpected dialogs (v0.47.1): "you're logged out" nags, tour popups,
  // cookie banners, "are you still there?" checks -- they cover the composer,
  // steal focus, and eat clicks, and they are a top cause of silent
  // non-answers. Dismissal is ALLOWLIST-ONLY: neutral phrases a human clicks
  // to make a box go away. If the box smells consequential (delete, payment,
  // upgrade, clear chat), only explicitly-declining buttons are allowed. If
  // no safe button exists, Escape -- the universal dialog closer -- and
  // nothing else. Every dismissal is counted into diag for the status board.
  const DISMISS_SAFE_RE = /^(stay logged out|no,? thanks?|not now|maybe later|dismiss|close|got it|okay|ok|continue|skip( for now)?|remind me later|reject all|x|✕|×)$/i;
  const DISMISS_DECLINE_RE = /^(stay logged out|no,? thanks?|not now|maybe later|cancel|dismiss|close|skip( for now)?|reject all|x|✕|×)$/i;
  const DANGER_RE = /(delete|remove|clear (chat|conversation|history)|payment|purchase|billing|upgrade|subscribe)/i;
  let dialogsDismissed = 0;
  function dismissBlockers() {
    const boxes = [...document.querySelectorAll(
      '[role="dialog"],[role="alertdialog"],[aria-modal="true"],[class*="modal" i],[class*="popup" i],[class*="overlay" i]')]
      .filter(isVisible);
    let hit = false;
    for (const box of boxes) {
      const boxText = (box.innerText || '').slice(0, 400);
      const re = DANGER_RE.test(boxText) ? DISMISS_DECLINE_RE : DISMISS_SAFE_RE;
      const btns = [...box.querySelectorAll('button,[role="button"]')].filter(isVisible);
      const label = (b) => ((b.getAttribute('aria-label') || b.innerText || b.textContent || '')).replace(/\s+/g, ' ').trim();
      const b = btns.find((x) => re.test(label(x)));
      if (b) { b.click(); dialogsDismissed++; hit = true; }
    }
    if (boxes.length && !hit) {
      const esc = new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, which: 27, bubbles: true, cancelable: true });
      document.body?.dispatchEvent(esc);
      dialogsDismissed++;
    }
    return hit || boxes.length > 0;
  }
  function diagnostics(a, input, countBefore) {
    const blocker = blockerText();
    return {
      url: location.href,
      pageTitle: document.title.replace(/^[✓✗] /, '').slice(0, 80),
      composerFound: !!input,
      composerChars: input ? composerText(input).trim().length : 0,
      responseNodesBefore: countBefore ?? null,
      responseNodes: a ? $$(a.response.selector).length : 0,
      streamingVisible: a ? streamingNow(a) : false,
      ...(blocker ? { blocker } : {}),
      ...(dialogsDismissed ? { dialogsDismissed } : {}),
      // no composer: record what the page DID show, so the console can tell an
      // empty or error page from a login wall or a redesign (v0.71)
      ...(!input ? { bodyChars: (document.body?.innerText || '').trim().length,
                     bodyHead: (document.body?.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 160) } : {}),
    };
  }

  // Completion detection, field-hardened. We only watch the RESPONSE: its node
  // count and its text length. Ambient page animations (Gemini and Perplexity
  // home screens mutate constantly) previously kept a body-wide
  // MutationObserver "busy" forever and every ask timed out. What the page
  // does elsewhere is none of our business.
  async function awaitCompletion(a, timeoutMs, baseCount, sentText, imgBase) {
    let imgSeenAt = 0;
    const deadline = Date.now() + (timeoutMs || a.timeoutMs || 180000);
    const settleMs = a.settleMs || 1500;
    // Streaming grace (Bill, v0.49; widened v0.50): a page VISIBLY working at
    // the deadline gets extra time instead of being culled. "Working" is the
    // adapter's streaming selector OR the generic signals (a stop control, a
    // thinking/reasoning badge) -- reasoning models think for minutes behind
    // UI the adapter selector never matched. Grace arms only while activity
    // is actually observed, so a dead page still times out on schedule.
    const GRACE_MS = 120000;
    let sawStream = false, started = false, lastLen = -1, lastChange = Date.now();
    let hardEnd = deadline;
    while (Date.now() < hardEnd) {
      const streaming = streamingNow(a);
      if (streaming) { sawStream = true; started = true; }
      if (streaming || activityNow(a)) {
        // Push the end out far enough to let the work finish AND settle,
        // never past deadline + grace.
        hardEnd = Math.max(hardEnd, Math.min(deadline + GRACE_MS, Date.now() + settleMs + 5000));
      }
      const grew = $$(a.response.selector).length > baseCount;
      if (grew) {
        const len = extractResponse(a, sentText, baseCount).length;
        if (len !== lastLen) { lastLen = len; lastChange = Date.now(); started = true; }
      }
      const quiet = Date.now() - lastChange > settleMs;
      if (started && grew && lastLen > 0 && !streaming && quiet) {
        return { ok: true, reason: sawStream ? 'stop-control' : 'settle' };
      }
      // An image-only reply: a response node arrived, it holds no text, and a
      // new large image is on the page. Done once that has held for two
      // settle periods (text that follows an image gets its chance first).
      if (grew && lastLen <= 0 && Number.isInteger(imgBase) && bigImages() > imgBase) {
        if (!imgSeenAt) imgSeenAt = Date.now();
        if (!streaming && Date.now() - imgSeenAt > settleMs * 2) return { ok: true, reason: 'image' };
      } else imgSeenAt = 0;
      // A dialog can appear MID-WAIT ("still there?", session nags) and
      // pause or hide the reply. Sweep for one every ~6s, never while the
      // reply is actively streaming (no clicks near a live answer).
      if (!streaming && !started && Date.now() - lastChange > 6000 && Math.floor((Date.now() - lastChange) / 6000) !== Math.floor((Date.now() - lastChange - 150) / 6000)) {
        dismissBlockers();
      }
      await sleep(150);
    }
    return { ok: false, reason: 'timeout', sawStream, grewEmpty: $$(a.response.selector).length > baseCount && lastLen <= 0 };
  }

  const composerText = (el) =>
    (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT' ? el.value : el.innerText) || '';

  // Hand the user's attachments to the page the way a person would: fill a
  // file input if the composer area has one (most reliable), else synthesize
  // a paste, else a drop, on the composer. Best-effort by nature -- a site
  // that demands OS-trusted events ignores synthetic ones -- so the method
  // used (or the failure) is reported for the console to surface.
  async function attachFiles(a, input, atts) {
    try {
      const dt = new DataTransfer();
      for (const f of atts) {
        const bin = Uint8Array.from(atob(f.b64), (ch) => ch.charCodeAt(0));
        dt.items.add(new File([bin], f.name, { type: f.type }));
      }
      const fi = [...document.querySelectorAll('input[type="file"]')]
        .find((el2) => !el2.disabled && (el2.accept === '' || atts.some((f) => !el2.accept || el2.accept.split(',').some((acc) => f.type.startsWith(acc.trim().replace('*', ''))))));
      if (fi) {
        fi.files = dt.files;
        fi.dispatchEvent(new Event('change', { bubbles: true }));
        await sleep(2500); // let uploads/previews start
        return { via: 'file-input' };
      }
      input.focus();
      input.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt }));
      input.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
      await sleep(2500);
      return { via: 'paste/drop' };
    } catch (e) {
      return { failed: true, detail: String(e) };
    }
  }

  async function ask(text, timeoutMs, atts = [], preMessages = []) {
    const a = adapter || (adapter = await loadAdapter());
    if (!a) return { ok: false, error: 'NO_ADAPTER', url: location.href };

    // FULL LOAD FIRST (Bill, v0.50.1): on a fresh tab the site parks the
    // cursor in its own search bar and keeps hydrating. Pasting early races
    // all of that. So: wait for the document to FULLY load, then one settle
    // second, and only then start. Every stage is timed into `stats`.
    const t0 = Date.now();
    while (document.readyState !== 'complete' && Date.now() - t0 < 20000) await sleep(200);
    await sleep(1000);
    const stats = { loadMs: Date.now() - t0 };

    // Clear any dialog squatting over the page BEFORE hunting the composer:
    // a nag box is the difference between "no composer" and a clean ask.
    dismissBlockers();
    let found = await findComposer(a, 10000);
    if (!found) {
      // Second chance: a dialog may have appeared while we waited.
      if (dismissBlockers()) await sleep(600);
      found = await findComposer(a, 12000);
    }
    if (!found) {
      const diag = diagnostics(a, null);
      // Name the failure for what it IS: a login wall is not a missing
      // composer, and the fix (sign in) is the user's, not the army's.
      const error = classifyBlocker(diag.blocker) ?? (looksLoginWall() ? 'LOGIN_REQUIRED' : 'NO_INPUT');
      return { ok: false, error, selector: a.input.selector, diag };
    }
    let input = found.el;
    const composerVia = found.via;

    // DIRECTED PASTE: take focus away from wherever the site parked it (its
    // search bar, usually) and hand it to the composer we verified, visibly.
    try { if (document.activeElement && document.activeElement !== input) document.activeElement.blur(); } catch { /* focus is best-effort */ }
    input.scrollIntoView?.({ block: 'center' });
    try { input.click(); } catch { /* some editors reject synthetic clicks */ }
    input.focus();
    await sleep(150);

    // Attachments first, text second -- the order a person uses.
    let attach = null;
    if (atts.length) attach = await attachFiles(a, input, atts);

    // Staged delivery (v0.42): earlier messages in this same conversation --
    // one aggregate per message, each pasted, sent, and acknowledged --
    // before the final ask below. Their short "received k of n" replies are
    // awaited but never captured as the answer.
    for (const pre of preMessages) {
      const cb = $$(a.response.selector).length;
      let landed2 = false;
      for (let i = 0; i < 3 && !landed2; i++) {
        if (i) await sleep(700);
        if (!input.isConnected) input = $(a.input.selector) ?? input;
        setText(input, pre, a.input.kind || 'auto');
        await sleep(250);
        landed2 = composerText(input).trim().length >= 20;
      }
      if (!landed2) return { ok: false, error: 'PASTE_REJECTED', stage: 'staged-chunk', diag: diagnostics(a, input, cb) };
      if (!(await clickSubmit(a))) return { ok: false, error: 'NO_SUBMIT', stage: 'staged-chunk', diag: diagnostics(a, input, cb) };
      await awaitCompletion(a, 60000, cb, pre); // wait out the acknowledgment
      await sleep(400);
    }

    const countBefore = $$(a.response.selector).length;
    const imgBefore = bigImages();

    // Late-hydrating editors (Perplexity) silently drop the first insert.
    const tPaste = Date.now();
    let landed = false;
    for (let i = 0; i < 3 && !landed; i++) {
      if (i) await sleep(700);
      if (!input.isConnected) input = $(a.input.selector) ?? input;
      setText(input, text, a.input.kind || 'auto');
      await sleep(250);
      landed = composerText(input).trim().length >= Math.min(text.length, 20);
    }
    if (!landed) {
      const diag = diagnostics(a, input, countBefore);
      return { ok: false, error: classifyBlocker(diag.blocker) ?? 'PASTE_REJECTED', diag, stats };
    }
    stats.pasteMs = Date.now() - tPaste;

    const tSend = Date.now();
    if (!(await clickSubmit(a))) return { ok: false, error: 'NO_SUBMIT', stats };

    // Verify the submit took: composer clears, streaming starts, or a new
    // response node appears. Redesigned UIs sometimes render a Send button
    // whose click does nothing -- so escalate: re-click, then press Enter in
    // the composer (what a human does), then re-click once more.
    const submitTook = () =>
      composerText(input).trim().length < 5 || streamingNow(a) ||
      $$(a.response.selector).length > countBefore;
    const pressEnter = () => {
      input.focus();
      for (const type of ['keydown', 'keypress', 'keyup']) {
        input.dispatchEvent(new KeyboardEvent(type, {
          key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true,
        }));
      }
    };
    let sent = false;
    for (const escalate of [null, () => { dismissBlockers(); return clickSubmit(a); }, pressEnter, () => clickSubmit(a)]) {
      const st0 = Date.now();
      while (Date.now() - st0 < 2000) {
        if (submitTook()) { sent = true; break; }
        await sleep(150);
      }
      if (sent) break;
      if (escalate) await escalate();
    }
    if (!sent) {
      const diag = diagnostics(a, input, countBefore);
      return { ok: false, error: classifyBlocker(diag.blocker) ?? 'SUBMIT_IGNORED',
               partial: composerText(input).slice(0, 80), diag, stats };
    }
    stats.sendMs = Date.now() - tSend;
    // Tell the background the submit took, so the staggered launch can move
    // on to the next bot now instead of dwelling its full fixed time here.
    try { chrome.runtime.sendMessage({ cmd: 'askSent' }).catch(() => {}); } catch { /* no listener is fine */ }

    // The 2s submitTook window can pass on a false positive, and some sites
    // accept the click yet never actually send: the prompt sits in the
    // composer and no reply ever starts. Re-verify a few seconds in and
    // escalate again (Enter, then re-click) instead of burning the whole
    // timeout on nothing. The wait ends early once a reply is seen starting.
    const stillTyped = () => composerText(input).trim().length >= Math.min(text.length, 20);
    const replyStarted = () => streamingNow(a) || $$(a.response.selector).length > countBefore;
    for (let i = 0; i < 2; i++) {
      const w0 = Date.now();
      while (Date.now() - w0 < 4000 && stillTyped() && !replyStarted()) await sleep(200);
      if (!stillTyped() || replyStarted()) break;
      dismissBlockers(); // a dialog that appeared after submit eats the send
      pressEnter();
      await clickSubmit(a);
    }

    const tReply = Date.now();
    const done = await awaitCompletion(a, timeoutMs, countBefore, text, imgBefore);
    stats.replyMs = Date.now() - tReply;
    stats.totalMs = Date.now() - t0;
    let after = extractResponse(a, text, countBefore);
    const countAfter = $$(a.response.selector).length;
    // The adapter selector caught nothing, yet a reply was seen happening:
    // hunt for it before calling this a capture failure.
    let responseVia = null;
    const images = Math.max(0, bigImages() - imgBefore);
    if (!after && images && countAfter > countBefore) {
      after = `[The bot answered with ${images} generated image${images === 1 ? '' : 's'} and no text. Open its tab to see ${images === 1 ? 'it' : 'them'}.]`;
      responseVia = 'image';
    }
    if ((!after || countAfter <= countBefore) && (done.sawStream || done.grewEmpty)) {
      const hunted = huntResponse(text);
      if (hunted.t) { after = hunted.t; responseVia = 'fallback-hunt'; learn('response', hunted.sel); }
    }
    if (!responseVia && (!after || countAfter <= countBefore)) {
      document.title = '\u2717 ' + document.title.replace(/^[\u2713\u2717] /, '');
      // Name the failure as precisely as the evidence allows.
      let error;
      if (done.ok) error = 'NO_RESPONSE';                                // completion fired, nothing extractable
      else if (stillTyped() && !replyStarted()) error = 'SUBMIT_LOST';   // prompt still in the box, reply never started
      else if (activityNow(a)) error = 'STILL_STREAMING';                // page still visibly working at deadline (incl. thinking)
      else if (done.sawStream || done.grewEmpty) error = 'STREAMED_NO_CAPTURE'; // reply happened; selector captured nothing
      else error = 'NO_REPLY_TIMEOUT';                                   // sent (composer cleared) but no reply appeared
      // If the page itself names the reason (limit banner, too-long notice),
      // that beats event evidence -- but only for the nothing-happened family;
      // a capture failure with a reply on screen keeps its own name.
      const diag = diagnostics(a, input, countBefore);
      const cls = classifyBlocker(diag.blocker);
      if (cls && ['SUBMIT_LOST', 'NO_REPLY_TIMEOUT'].includes(error)) error = cls;
      return { ok: false, error, diag, stats,
               ...(composerVia !== 'adapter' ? { composerVia } : {}),
               sawStream: done.sawStream === true, grewEmpty: done.grewEmpty === true, partial: after };
    }
    document.title = '\u2713 ' + document.title.replace(/^[\u2713\u2717] /, '');
    // The hunt found the question box and the ask went through: remember it.
    if (composerVia === 'fallback-hunt') learn('input', selectorFor(input));
    return { ok: true, text: after, via: done.reason, stats,
             ...(a.learned ? { learnedUsed: a.learned } : {}),
             ...(composerVia !== 'adapter' ? { composerVia } : {}),
             ...(responseVia ? { responseVia } : {}),
             ...(images ? { images } : {}),
             ...(attach ? { attachVia: attach.via, attachFailed: attach.failed === true } : {}) };
  }

  chrome.runtime.onMessage.addListener((msg, _sender, respond) => {
    if (msg?.cmd === 'ping') {
      loadAdapter().then((a) => respond({ ok: true, adapter: a?.id ?? null }));
      return true;
    }
    if (msg?.cmd === 'ready') {
      loadAdapter().then((a) => {
        if (!a) return respond({ ok: false, input: false });
        // Composer present = signed in and usable; login walls have no composer.
        // Unverified adapters fall back to a generic probe: any visible
        // textarea/contenteditable in the page counts as a composer.
        const exact = !!document.querySelector(a.input.selector);
        const generic = [...document.querySelectorAll("textarea, [contenteditable='true']")]
          .some((el) => el.offsetWidth > 0 && el.offsetHeight > 0);
        respond({ ok: true, input: exact || generic, exact });
      });
      return true;
    }
    if (msg?.cmd === 'extract') {
      loadAdapter().then((a) => respond(a ? { ok: true, text: extractResponse(a, msg.text) } : { ok: false }));
      return true;
    }
    if (msg?.cmd === 'awaitOnly') {
      (async () => {
        const a = adapter || (adapter = await loadAdapter());
        if (!a) return respond({ ok: false, error: 'NO_ADAPTER' });
        const before = $$(a.response.selector).length;
        const done = await awaitCompletion(a, msg.timeoutMs, before, msg.text);
        const after = extractResponse(a, msg.text, before);
        if (!after) return respond({ ok: false, error: done.ok ? 'NO_RESPONSE' : 'TIMEOUT',
          diag: diagnostics(a, $(a.input.selector), before) });
        document.title = '\u2713 ' + document.title.replace(/^[\u2713\u2717] /, '');
        respond({ ok: true, text: after, via: done.reason });
      })();
      return true;
    }
    if (msg?.cmd === 'ask') {
      ask(msg.text, msg.timeoutMs, msg.attachments ?? [], msg.preMessages ?? [])
        .then(respond)
        .catch((e) => respond({ ok: false, error: 'THREW', detail: String(e) }));
      return true;
    }
  });
})();
