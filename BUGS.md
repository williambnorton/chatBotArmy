# Bug list — release gating for ChatBot Army

## v0.64–v0.66 (Nov 2 2026)

- **FIXED (v0.65)** `addRange(): The given range isn't in document` from
  `content.js setText` on claude.ai: the composer node found earlier had been
  swapped out by a re-render, so the paste went to a detached node and every
  retry hit the same one. `setText` now returns false on a detached node and
  both paste-retry loops re-find the composer first. Errors recorded before
  the fix stay listed on chrome://extensions until "Clear all" (Chrome shows
  the OLD line number against the new file).
- **REMOVED (v0.64)** the prompt wheel / orbit (v0.5x–v0.63) to restart the
  suggestion UI from vision.md. Code kept in `_removed-wheel/` and
  `ext-backup-0.63.0-with-wheel/`; `tests/e2e-wheel.mjs` moved with it.
- **NEW (v0.65)** auto-refine on a 5 s typing pause (see vision.md) — reuses
  the refine ask; untested against a live bot as of writing.
- **CHANGED (v0.66)** staggered launch is event-driven (see README). OPEN:
  confirm on a real run that moving to the next bot right after submit does
  not break a fragile editor mid-stream; if one does, raise `SENT_GRACE_MS`
  or give that adapter a longer settle.

## Release eval (Bill's criterion): stamp ⇄ answer-alignment correlation

The gate: a strong correlation between the chatbot answers' actual alignment
and what the postage stamp conveys at a glance. Measured by the alignment
ladder in `tests/visual-stamp.mjs` (ground-truth agreement share 0%→100%,
drawn core measured from the DOM). Result at v0.29.2:

| agreement | core r | core color | spines | confidence |
|-----------|--------|-----------|--------|------------|
| 0%   | 4.5  | red    | 6 | 30% |
| 20%  | 13.7 | red    | 5 | 50% |
| 40%  | 20.8 | orange | 4 | 67% |
| 60%  | 26.5 | orange | 3 | 86% |
| 80%  | 31.5 | green  | 2 | 94% |
| 100% | 36   | bright | 0 | 100% |

correlation(share, core radius) = **0.991** · correlation(share, confidence)
= **0.980** · radius monotone · colors follow spec thresholds · spines vanish
at full agreement · lone dissenter at 97% raises the contested ring ·
coverage-gaps-only renders grey, never conflict-colored. **PASS.**
Screenshots: outputs/vis/ladder-*.png, stamp-*.png.

## Refine first + one-window army (v0.47.0, Bill's design)

- **Refine first (toggle, default OFF).** With it ON, CHATBOTARMY first
  sends the question to ONE bot (the first enlisted real bot) through
  `ext/prompts/refine_prompt.md`. The reply fills a panel above the fire
  button: the proposed rewrite in an editable box, each alternate READING
  as a chip that loads its own rewrite, the ASSUMPTIONS made, and up to 4
  RELATED questions as chips that append to the box. Send what is in the
  box, send the original, or cancel. The run records `refine` (original,
  sent, readings, assumptions, related, notes) and the results show it as
  "Question refinement" beside the prompt-feedback loop. Refinement failure
  or unparseable JSON falls through to sending the original. With Reuse
  tab ON the refine exchange stays in the bot's conversation as context.
- **The army works in ONE window: the console's.** Root cause of "the
  Gemini tab I open is the wrong one": `scout` searched EVERY window for the
  first tab matching the service, so roster chips (and their click targets)
  pointed at unrelated tabs, and an owned tab dragged to another window was
  still reused there. Now the army window is whichever window holds the
  console (stamped from every console message; re-anchored to the newest
  console tab if that window closes), scout only sees that window (owned
  tab first), owned tabs outside it are disowned and recreated inside it,
  and bot-name clicks never focus a tab in another window.

## Staged election delivery (v0.42.0, Bill's design)

- **Oversized election packets are no longer truncated — they are STAGED**:
  each aggregate goes to the judge as its own message in its continuing run
  conversation, prefixed "ANSWER k OF n — hold for comparison; do NOT
  evaluate yet; reply: received k of n", followed by the ranking ask with a
  letter roster referring back ("evaluate and compare ALL of them now").
  Nothing is lost to fitting; a cut happens only if a SINGLE aggregate
  alone exceeds the judge's composer (marked as before). When the packet
  fits the judge's maxPromptChars, it goes as one message exactly as
  before — staging costs extra round-trips, so it fires only when needed.
  Enabled by v0.40's one-conversation-per-run rule. Tests pin single-path
  identity, per-message caps, stage prefixes, the compare-after-last final
  ask, and the lone-oversized-blob fallback.

## Size discipline (v0.41.0, Bill's spec)

- **Round-2 prompt now bounds the aggregates**: entire reply under 6,000
  chars, final_answer under 1,500 including carried citations — because the
  aggregates get packaged for the election. (Round-1 answers were already
  capped at 1,000.)
- **Election packet shrunk BEFOREHAND to each judge's own limit**: adapters
  declare maxPromptChars (ChatGPT/Claude 50k, Gemini/DeepSeek 30k, Grok 25k,
  mocks 10k; absent → 10k floor), and both the round-2 packet and the
  round-3 ranking query are fitted to the RECEIVING bot's cap before send —
  big-composer judges see fuller aggregates, small ones never reject the
  message. Cuts stay marked. Tests pin both caps and the fuller-packet
  property.

## Run = one conversation (v0.40.0, Bill's rule)

- The fresh-chat-per-round behavior and the v0.38 toggle are gone: every run
  STARTS with a fresh conversation per bot (new-chat navigation before round
  1 only), and from there the bot MAINTAINS CONTEXT across assimilation,
  aggregation, and the election — one tab holds its entire run. Consistent
  with the named-answers philosophy: self-recognition is by design, and the
  election's full-ranking dilution is the bias defense. Verified through the
  full three-scenario pipeline battery.

## Election rules per Bill (v0.39.0)

- **Round-3 self-votes now COUNT.** The de-anonymization philosophy carried
  to its conclusion: bots recognize their own style anyway, obfuscation
  muddies the true answer, and in the final election every bot casts a full
  ranking — so one bot's self-preference is one voice among N, diluted
  rather than censored. The ⭐ marker stays for transparency; the Verdict
  line and Spotlight explain the rule. Round-2 response ranking (pure
  instrumentation) keeps its self-vote exclusion. Tests pin both modes,
  including "one self-vote cannot outweigh the crowd."

## Same-conversation mode (v0.38.0) + debugger fully scrubbed (v0.37.1)

- **"Keep each bot's rounds in one conversation" toggle** in Dispatch:
  rounds 2 and 3 continue in the same conversation instead of fresh chats,
  so one tab shows the bot's whole run (question → judging packet →
  aggregate vote) for review. Round 1 always starts fresh. Default OFF —
  the tradeoff (bot sees its own earlier turns while judging) is on the
  toggle's tooltip. Verified through the full pipeline harness.
- v0.37.1: orphaned `chrome.permissions.request({debugger})` handler and two
  stale adapter notes removed — a package grep now finds ZERO `debugger`
  references.

## Permissions final + editable prompts (v0.37.0)

- **`debugger` permission fully removed** — Chrome rejects it even as
  optional ("cannot be listed as optional"), so it is gone from the manifest
  entirely. Gemini gets a MANUAL-ASSIST rescue instead: on SUBMIT_IGNORED
  for a trustedClickRequired site, the tab is fronted with the prompt
  already typed, and the army keeps listening until the round deadline — a
  hand-click on Send is captured as via "manual-send". Manifest now:
  tabs/storage/alarms/scripting/tabGroups + the five bot hosts. Store-clean.
- **Prompts externalized to ext/prompts/** (Bill's self-improving prompt
  standard): query_prompt.md (round-1 add-in), aggregate_prompt.md (round-2
  vote + build-aggregate-keeping-links), final_prompt.md (round-3 aggregate
  vote). The files ARE the live prompts — edit + Reload From Disk; HTML
  comments carry editing guidance, placeholder/contract notes, and a
  changelog; built-in defaults in rank.js are the fallback and were used to
  GENERATE the files (byte-identical, proven by unchanged tests).
- **Self-improvement loop**: judges are asked for a prompt_feedback field —
  complaints about the army's own instructions — surfaced in the console
  under "Prompt feedback" with instructions to fold fixes into the files.

## Attachment UX fixes (v0.36.0)

- **Drop-anywhere**: dropping a file on the question box (or anywhere on the
  console) used to trigger Chrome's default and NAVIGATE to the file. Drops
  are now captured page-wide and become attachments; harness asserts the
  console survives a drop on #q and the chip appears.
- **📷 Camera**: new button opens the computer's camera in an overlay; Snap
  attaches the photo as camera-<timestamp>.jpg. Tested with Chromium's fake
  camera device in the harness.
- **Delivery proven end-to-end**: the mock chatbot page now has a real file
  input and echoes what arrived; the pipeline harness sends pixel.png with a
  query and asserts the bot's answer contains "received attachments:
  pixel.png", attachVia === 'file-input', and the report lead says
  "(with 1 attachment)".

## Political/dispersion test battery (v0.35.1)

New full-pipeline harness `tests/e2e-dispersion.mjs`: scripted mock bots
carry politically-shaped answer sets through the REAL 3-round pipeline
(ask → capture → group judging → aggregate vote → stamp). Three scenarios,
all passing:

- **nuclear** (genuine contest, wide dispersion) → DIFFUSED, 42% confidence,
  3 opposition vectors, all four bots' deviations named in Outliers.
- **election** (settled facts + one refusal) → refusal caught at capture,
  named in the board summary, refused group reply not counted as structured
  — and the stamp reads STRONG AGREEMENT at 85%.
- **abortion** (polarized normative) → CONTESTED, 37%, model_divergence
  recorded, both opposed bots named in Outliers.

**Bug the battery caught and fixed**: a refusal's silence washed out strong
agreement — the election run rendered grey LOW OVERLAP even though 3 of 3
substantive answers fully agreed. Grey now renders only when overlap is
actually poor (silent-only deviations AND alignment ≤ 60%); light gaps at
high agreement stay green. Both harnesses re-verified.

## Store-readiness scoping (v0.35.0, Bill's call)

- **`debugger` demoted to an OPTIONAL permission** — the default install now
  carries no scary warning and the manifest is Chrome Web Store-friendly.
  Caveat kept working: Gemini's UI ignores all synthetic sends, so a
  "Trusted Click (Gemini)" button in Dispatch grants it once at runtime;
  without the grant, Gemini fails as SUBMIT_IGNORED with a hint naming the
  button. Revocable on chrome://extensions.
- **Scoped to the 5 bots in use**: ChatGPT, Gemini, Claude, DeepSeek, Grok
  (+ localhost mocks for tests). Perplexity/Copilot/Mistral/Meta removed from
  the adapter index, host_permissions, and content-script matches; their
  adapter files remain on disk for easy re-enable. web_accessible_resources
  narrowed from <all_urls> to the same hosts.

## Starburst iteration (v0.33.0, Bill's spec)

- The stamp now uses **Claude-logo geometry**: the center circle is the
  consensus (colored + sized by strength, three-state palette), and each
  dimension of dissent is a tapered **vector** radiating from it — length =
  degree of dissent, base width = number of dissenting bots, color = worst
  stance (grey silent / orange nuance / red opposition), dimension name at
  the tip. End-circles, halos, and the contested ring are gone; a lone
  dissenter's salience is the full-reach red spike itself (harness-checked).

## Three-state stamp (v0.32.0, Bill's spec)

- The stamp now conveys exactly three situations at a glance, each in its
  color and named in a word under the stamp: **STRONG AGREEMENT** (green
  filled center, >60% alignment; bright + glow above 80%), **CONTESTED**
  (orange, 40–60%), **DIFFUSED** (blue, <40% — the answers scatter into
  strings away from the center). Red is reserved for opposition markers on
  the threads, never the core; grey-dashed LOW OVERLAP stays for the
  coverage-gaps-only case. Eval re-verified (r=0.991; three-state color
  check replaces the old red threshold check).

## Field fixes (v0.31.2)

- **Status board showed green ✓ for malformed group replies** (Bill's catch):
  "has some text" counted as done. Now green = clean structured JSON,
  orange = malformed but ranking salvaged, red = malformed with no usable
  ballot — and the board summary counts malformed replies by name.
- **Unescaped inner quotes now repaired** — the actual parse killer in the
  field run: `"Pew, 2022, "Rising partisan antipathy"","supports":...`.
  The repair scanner now distinguishes a real string terminator (followed by
  , : } ] / or end) from a quoted title inside the string and escapes the
  latter. Pinned by tests with the exact field shape.

## Field fixes (v0.31.1)

- **Truncated ballot captures no longer lose the judge** — Claude's and
  Gemini's real-run group replies failed as "not machine-readable" because
  the capture ended mid-string (`{"cite":"theatlantic.com/ideas/`). New
  `completeJson` pass closes the open string, drops a dangling key, and
  closes every open bracket, so the salvageable prefix parses as STRUCTURED
  and only the cut tail is lost. Pinned by a test using the exact field shape.
- **Band spans the entire console width** — 1040-unit viewBox (~1px/unit at
  console width keeps the type at ~9px), columns spread to fill whatever
  width, labels wrap and get more characters the fewer the aspects.

## Meme pass + report reshape (v0.31.0, Bill's spec)

- Stamp thread grammar: thread THICKNESS = weight of misalignment (opposing
  view held by more bots pulls a thicker red thread, capped 4.5px); minor
  differences hang off hair-thin orange threads; 2+ bots sharing a nuanced
  alternative merge into a SMALLER GREEN circle beside the core (alternative
  stance ≠ conflict); opposition stays a red circle at the end of the thick
  red thread. Verified by harness screenshots; eval still passes (r=0.991).
- Rebrand: "ChatBot Army answer" / "ChatBot Army status" everywhere.
- Report opens with the narrative line: "Five chatbots were asked and five
  answered with the following consensus best answer:".
- Status board moved up (directly after the answer block, before Spotlight).
- Raw answer panes for clean answers removed (the bots' own tabs show them
  better); refusal / non-responsive replies keep their evidence pane; all
  analysis sections unchanged.
- Band no longer stretched to console width (that was why the type looked
  huge): natural size, centered, 9px wrapped labels, nothing clipped.

## Design review implemented (v0.30.0)

An independent design review found two active-mislead defects, both fixed:

- **M1: lone diametric dissenter vanished at high agreement** — a 3px red dot
  beside a 31px green ball, at the least-salient corner. Now: opposition has
  a 4.5px size floor + red halo, oppose spines draw heavier, and any
  opposition at all raises a dashed red **contested ring around the core
  itself** — the warning rides on the object the glance lands on.
- **M2: coverage gaps painted as conflict** — silence counted against
  alignment colored the core orange/red with zero contradictions. Now a
  deviations-are-silent-only run renders a grey dashed core ("insufficient
  overlap"), reserving orange/red for actual disagreement.
- Also: perceptually honest core sizing (r ∝ share^0.6 — radius-proportional
  exaggerated low agreement ~share^1.7), identity stroke so the core never
  dissolves at 0%, severity-ordered spines (worst at 12 o'clock, matching
  the band), soft glow marks the >80% bright tier (survives colorblindness),
  10px haloed labels, staggered tips if >6 spines ever occur.

Status: OPEN = blocks/annoys, FIXED (version) = verified by test or screenshot.
The visual harness (`tests/visual-stamp.mjs`) renders full-agreement /
full-diffusion / mixed scenarios through the real extension and screenshots
the stamp; run it after any change to the diffusion map.

## Fixed this cycle (v0.29.2)

- **Stamp spine labels clipped at the stamp edges** — "Definition" → "nition",
  "Forecast" → "recast" in every scenario with left/right spines. The SVG
  viewBox ended at the stamp border; tip labels overflowed and were cut.
  Fix: 52px transparent margin either side of the stamp square inside the
  viewBox. Verified by harness screenshots.
- **Honesty stamp self-contradiction on scattered runs** — "0% agreement —
  only minor dispersal on individual answers (spread 0%)". The dispersal
  phrase describes rank spread, which can be tiny while conclusions are
  fully split. Now reads "conclusions diverge outright" whenever agreement
  < 50%.

## Fixed in earlier cycles (still watch in the field)

- All five judges' round-2 replies unstructured → no Army answer (v0.28.1):
  bots echo `// comments` / trailing commas / raw newlines into their JSON;
  parser now repairs before giving up. Watch: any run where the Army answer
  falls back with "no machine-readable JSON" — click Copy run debug JSON.
- CORS error spam on chrome://extensions from cite-audit fetches (v0.29.1):
  probe now checks the Full Cite Checks grant before attempting a full fetch.
- Submit-appears-to-take-but-never-sends (SUBMIT_LOST, v0.26): re-verified at
  +4s/+8s with Enter + re-click escalation. Watch Perplexity.
- Site limit banners now classified (RATE_LIMITED / MSG_TOO_LONG /
  BLOCKED_BY_PAGE) with the banner text quoted (v0.26). Watch Mistral free
  tier and Copilot's 10,240-char composer.

## Added this cycle (v0.29.2)

- **NON-RESPONSIVE failure category**: a reply that doesn't engage the query
  (greeting/boilerplate, short counter-question, echo of the question, empty)
  is flagged at capture time and surfaced in Army status, LEDs, the answer
  panel, Outliers, and Spotlight. Tests pin that short CORRECT answers
  ("Paris.") never trigger.

## Open — watching

- **Judge-dependent stances**: the stamp reflects the winning judge's aspect
  stances only. A biased winning judge skews the picture; cross-judge stance
  merging is a possible future hardening.
- **Refusal/non-responsive heuristics are pattern-based** — they will miss
  novel phrasings; the bias ledger + judges remain the backstop.
- **Field validation of v0.28 stamp** on real sensitive/contested queries
  still pending (only synthetic-run screenshots so far).

## v0.44.0 — 2026-09-05
- Bot-name clicks in the answer (and consensus strip) now glance at the bot tab and return focus to the Army console ~1.5s later; failed-row diagnosis clicks still stay on the bot tab.
- Live status: launch timestamps for all three rounds are persisted at launch, so the status table's lamps flip to yellow the moment each bot is asked (previously only on harvest).
- Status summary now names each failed bot WITH its diagnosed cause (timed out / typed, never sent / site limit hit / ...) instead of a bare count.
- design/stamp-gallery.html: six postage-stamp candidates rendered across five canonical outcomes for Bill's pick.

## v0.45.0 — 2026-09-05
- THE SHATTER STAMP (Bill's pick from the design gallery): the hero stamp is now one disc with a labeled wedge per chatbot. Whole disc = settled; a dissenting wedge is flung and twisted away (red = different answer, orange = nuance); a policy REFUSAL is a grey dashed ghost wedge drifting off; a bot with NO ANSWER (timeout/submit lost/rate limit) is a missing wedge — a dashed hole. Conclusion-level dissenters are always visibly flung (min fling floor) even when aspect scores are mild. Old runs without per-bot stances fall back to the starburst.
- ANOMALIES BY QUERY: new cross-run table under the bias ledger — one row per saved run, one cell per bot: ✓ consensus, ✓* same conclusion different reasoning, ~ nuance, ✗ different answer, ⃠ refused (policy), — no answer (hover = failure code + question). A column of repeated ✗/⃠ exposes systematic anomalies.
- rank.js: perBotAlignment() (weighted per-bot alignment + worst stance) and anomalyGrid() (per-run × per-bot categories, priority: failed > refused > non-responsive > dissent). 91 unit tests pass.
- Eval updated for the shatter: visual channel = mean wedge drift; correlation(share, drift) = -0.954, correlation(share, confidence) = 0.980, monotone, three-state words verified across the ladder. e2e battery (nuclear/election/abortion) green incl. ghost-wedge refusal check.
- Test infra notes: e2e needs a node_modules symlink to the playwright install and ~4GB RAM; run scenarios one at a time in the sandbox to dodge the OOM killer.

## v0.46.0 — 2026-09-05
- THE CONSENSUS COIN (Bill's design): stamp is now a full-width circle with a reeded quarter-style ridge. Rim = character-height name segments, one per bot, background = participation (all rounds green / missed one yellow / one orange / none red; ⃠ refusal, ✗ no answer; rounds that didn't happen don't penalize). Center circle = consensus, diameter = strength, three-state color. Each bot's disagreement dots render inside ITS OWN wedge between core and rim (red opposed / orange nuance / grey uncovered). Bottom-half rim names use reversed arcs so they read upright. Starburst kept as fallback for pre-stance runs.
- Eval rewired to the coin's channels: correlation(share, core radius) = 0.995, correlation(share, disagreement dots) = -1.000, correlation(share, confidence) = 0.980, monotone; state words verified. e2e battery green ×3 — refusal now costs rim credit (charlie 0/3 red segment) and opposition surfaces as red dots in the owner's wedge. 91 unit tests pass.

## v0.46.1 — 2026-09-06
- Coin rim names now ride the RADIAL MIDDLE of the band (dominant-baseline central), fully surrounded by the segment's color instead of hugging its edge.
- 'Claude is waiting for your input' notifications muted: new notification-mute.js content script runs in claude.ai's MAIN world at document_start and stubs the Notification API (claude.ai only; the army causes the background streaming, so the army silences the noise). e2e election scenario re-verified green (15 checks).

## v0.47.0 — 2026-09-09
- Honest metric pair replaces 'measured confidence' (Bill's spec): ANSWER SPREAD (mean stance distance between the chatbots' positions across all aspects: 0% identical, 100% diametrically opposed) and POSITIONS ALIGNED (plain share of positions agreeing). Both COUNTED from the judges' per-bot stances, never self-reported. Shown beside the coin and in the verdict line ('36% spread · 38% aligned'); tooltips carry the definitions. diffusionData now returns {spread, aligned} alongside confidence (still computed for the eval).
- Eval: reported spread is the exact inverse of ground-truth alignment (r = -1.000); aligned tracks it exactly (r = 1.000). 97 unit tests pass; e2e nuclear re-verified green.

## v0.48.0 — 2026-09-11 (manifest already bumped on disk)
- No more auto-return after clicking a bot name: the user is checking the bot's work and switches back themselves (glance-and-return removed from openBot; diagnosis behavior unchanged).
- Unexpected-dialog handling: content script now sweeps for dialogs ([role=dialog]/aria-modal/modal-class) at ask start, on submit-ignored escalation, at the +4s/+8s re-verify, and every ~6s while waiting quietly for a reply (never during streaming). Dismissal is ALLOWLIST-ONLY (Stay logged out / No thanks / Not now / Got it / Close / Reject all / ...); boxes mentioning delete/payment/upgrade only accept explicitly-declining buttons; Escape as last resort. Dismissals counted in diag.dialogsDismissed.
- Mock dialog=1 mode: blocking 'logged out' nag that eats both send paths until dismissed; mock-bravo now carries it in every e2e run — bravo answering 3/3 proves auto-dismissal. e2e nuclear green (16 checks); 97 unit tests pass.

## v0.48.1 — 2026-10-09
- Button rename: 'New Query' → 'Continue Query' (console.html #muster).
- Prompt loop, two accepted prompt_feedback items folded in (md files + rank.js defaults kept in sync):
  - query_prompt.md: round-1 cap 1000 → 1500 chars (Claude: cap conflicted with the citation-URL requirement). Packet math still fits 5×1500 under the 10000 floor.
  - aggregate_prompt.md: letters-vs-names rewritten as two explicit registers — machine-read fields (citations, sources/letters arrays, bracket tags) use LETTERS; prose fields use bot NAMES; a bracket tag stays a letter even inside prose (DeepSeek: the two instructions read as conflicting).
- 97 unit tests pass.

## v0.49.0 — 2026-10-11
- FAILURE PATTERNS (Bill: 'take a more detailed look at the failure patterns'): new rank.js failurePatterns(runs) reads the anomaly grid ACROSS runs and names what a human would spot — recent-onset breaks (worked before, last N runs all dead, with codes and start date), chronic refusers split policy vs MISSING LIVE DATA, never-in-consensus outliers, repeating failure codes. Rendered as plain sentences under Anomalies by query.
- Refusal kinds: refusalKind(text) separates 'I can't browse / no real-time data' (capability) from policy refusals; recorded at capture (answers[id].refusedKind), shown as ⊘ in the anomaly grid vs ⃠ for policy.
- MORE TIME (Bill): default round budget 120s → 180s; and a reply still visibly streaming at the deadline now gets up to 45s grace to finish + settle instead of being culled STILL_STREAMING (grace arms only while streaming is observed).
- 102 unit tests pass; patterns section verified rendering against a seeded 8-run history (ChatGPT recent-break, DeepSeek capability-refusals, Grok outlier).

## v0.50.0 — 2026-10-16
- FAILURE HARDENING BY TYPE (Bill: 'work harder on solving these failures — not waiting long enough or misidentifying the page'):
  - NO_INPUT/'no composer (login?)': two-tier composer discovery — adapter selector first, then a generic hunt (largest visible editable field, lower-is-better ranking, search boxes excluded); the tier used is recorded (composerVia). A REAL login wall (visible password field, or lone Log in/Sign up with no composer anywhere) is now named LOGIN_REQUIRED ('signed out — log in') instead of a guess in parentheses.
  - 'sent, reply never came': generic activity detection (any visible stop control or thinking/reasoning badge) counts as the page WORKING even when the adapter's streaming selector misses — reasoning models think for minutes behind unmatched UI. Grace widened to up to 120s, armed only while activity is observed; never used as a completion blocker, so false positives cannot hang a finished reply.
  - REFUSED false positives: overruleRefusals() — the round-2 judges read the whole reply; when a majority says the flagged bot's conclusion was NOT 'refused', the capture heuristic is overruled (self-acquittal excluded, ≥2 judge votes required). Real refusals stand (election e2e re-verified).
- Mock modes to pin these down forever: altcomposer=1 (composer loses its adapter id + decoy search box — mock-alpha) and think=65000 (65s reasoning phase behind a generic stop control, past the 60s round budget — mock-charlie). e2e nuclear asserts composerVia=fallback-hunt and charlie surviving the budget; all three scenarios green. 105 unit tests pass.

## v0.50.1 — 2026-10-16
- DIRECTED PASTE (Bill: the cursor lands in the site's search bar on tab-open): ask() now (1) waits for document.readyState=complete (up to 20s) plus a 1s settle BEFORE doing anything; (2) when the adapter's input selector matches multiple elements, picks the composer by rank (search-ish fields excluded, bigger + lower wins) instead of first-match — the misdirected-paste root cause; (3) steers focus deliberately: blur whatever the site focused, scroll the verified composer into view, click, focus, then paste.
- STAGE STATS: every ask records stats {loadMs, pasteMs, sendMs, replyMs, totalMs} into the answer (ok and failed). Status board answered cells show total time after the run and break the stages out on hover; full numbers ride the run debug JSON.
- e2e nuclear green (17 checks incl. fallback-hunt + thinking grace); 105 unit tests pass.

## v0.67.1 — 2026-11-09
- BUG (Bill): intent.md survived into the NEXT question — it only cleared when the box passed through EMPTY, so typing over the old question (or the KM ?q= handoff setting it programmatically) kept the previous dispatch's intent, and even fed it back to the refiner.
- Fix: intent.md now belongs to ONE question session. Dispatch records the question; the moment the box holds different text, the intent clears. Storage carries intentFor (the question the intent was grown for): a fresh console restores the intent ONLY when the box matches it (?q= with a new question starts clean; same question keeps its intent), and a restored intent arms the same type-over guard.
- Verified via extension probe: (1) ?q=new question does not inherit old intent, (2) ?q=same question keeps it, (3) typing a different question over a restored intent clears it. 105 unit tests pass.

## v0.68.0 — 2026-11-13
- PROMPTS SENT panel (Bill: "add a panel to show the prompt being sent to the chatbot"): new closed accordion between Intent and the report. Lists the exact text handed to each bot's tab — round-1 question with its add-in, round-2 judging packet, round-3 ballot (staged messages joined), and the refiner's ask — newest first, live as each goes out. Identical text to several bots is one row naming every recipient. Backed by storage key promptLog (last 40, written in launchAsk only when the ask really goes to a tab; cached/DUPLICATE asks are not listed). Clear button empties it.
- FRESH CHAT PER QUESTION (Bill: "each query in a fresh, no-context interaction"): the "Reuse tab" toggle and run.reuseTab are gone — every run starts a new chat per bot, no opt-out. Rounds 2 and 3 still continue in the run's chat (v0.40 rule, confirmed). Refine-first always opens a new chat; auto-refine opens a new chat for the first ask on a new question (no intent yet) and continues that refine chat only for follow-ups on the same question. A new chat still carries the bot's own account memory (Bill: new chat is enough).
- "Continue Query" is unchanged: it only musters the army window and checks sign-in; it never carried context.
- Verified via extension probe on the four mocks: 12 prompts logged across 3 rounds, panel groups and renders them, Clear works, no page errors. 105 unit tests pass.

## v0.68.1 — 2026-11-13
- BUG (Bill, chrome://extensions Errors): "Executing inline event handler violates Content Security Policy" at console.js biasLedger — logoOf() put an inline onerror= on every bot favicon <img>; MV3 blocks inline handlers, so each favicon that failed to load logged an error and never fell back to the bot's initial. Pre-existing (not from v0.68.0).
- Fix: the img carries data-fallback; one capture-phase 'error' listener on the document swaps a failed img.logo for the initial. No inline handlers remain in console.js/console.html.

## v0.69.0 — 2026-11-13
- ANSWER ROOM 1500 → 5000 (Bill: "the 1500-character limit including citations is extremely tight"): query_prompt.md and the rank.js default now ask for at most 5000 characters including citations. The round-2 aggregate's final_answer cap goes 1,500 → 5,000 too (whole reply 6,000 → 10,000); round 3 already stages oversized aggregates one per message.
- SUMMARIZE, DON'T TRUNCATE (Bill: "use summarization to avoid the 'message too big' response"): round 1 also asks each bot to END with a line "ARMY SUMMARY:" and a ≤700-char summary of its own answer (conclusion, carrying reasons, top source URLs). No extra asks to any bot. rank.js splitSummary() separates the two; buildSynthesis() sends judges the answer proper (summary section stripped) when the packet fits the judge's maxPromptChars, and otherwise swaps EVERY answer that has a summary for that summary (all or none, so no bot is judged on a fuller text than another), headed "[<Bot>'s own summary of a longer answer]". Truncation remains only as the last resort (bot wrote no summary, or summaries still overflow). Returns `summarized`.
- Packet math with the real template, 5,000-char answers: 5 bots → ~29k full (fits ChatGPT/Claude 50k and Gemini/DeepSeek 30k), summaries ~8.5k for Grok (25k) and the 10k bots; 6 bots → full only at 50k. The marker line "ARMY SUMMARY:" is load-bearing.
- Not live-verified: whether each real bot reliably writes the ARMY SUMMARY section. A bot that skips it falls back to truncation as before. 107 unit tests pass (2 new: splitSummary, summaries-on-overflow).

## v0.70.0 — 2026-11-16
- ATTACHMENTS CLEAR WITH THE DISPATCH (Bill: "when you clear the dispatch and intent also remove the attached files"): the files sent with a dispatch are remembered; when the intent clears because the box now holds a different question, those files are removed. Files attached after the dispatch stay (they are for the next question). Emptying the question box removes every attached file. The Intent box's Clear button also drops the files that went out with the last dispatch.

## v0.71.0 — 2026-11-16
Field evidence, Bill's live run of a harmless physics question: 2 of 5 bots usable. ChatGPT "replied, capture failed", Gemini NON-RESPONSIVE, Grok "no composer found". None was a guardrail.
- CHATGPT CAPTURE (fixed, DOM-probed on the real conversation): ChatGPT removed data-message-author-role and the #prompt-textarea id. The reply is now the div whose data-content-search-unit-key ends in ":assistant"; the composer is div.ProseMirror[contenteditable]. chatgpt.json carries the new selectors first and the old ones second.
- FALLBACK RESPONSE HUNT (content.js huntResponse): when the adapter's response selector catches nothing but a reply was seen happening, hunt generic assistant containers (the last outermost one that does not hold the typed prompt) before reporting STREAMED_NO_CAPTURE. The answer is marked responseVia: 'fallback-hunt' and the console says the selector needs repair. Slow path: completion detection still waits out the round budget when the selector is dead, so repair the adapter when this shows up.
- GEMINI (partly fixed): response selector narrowed to message-content. The old list also matched model-response and pick-longest always chose it, so captures carried the "Gemini said" label and source chips. Probe finding: every Gemini turn sits in a content-visibility:auto container, so innerText is EMPTY for off-screen turns while textContent has the text. The NON-RESPONSIVE verdict itself is NOT explained yet: the first reply is 4,875 chars on the page, so the capture must have been cut short (under 400 chars). Hypothesis, unverified: a pause over settleMs after the first heading ("1. What Form Did the Matter Take?", which ends in "?" and trips the counter-question rule). Needs the run debug JSON.
- GROK NO COMPOSER (mitigated, cause unknown): grok.com loads with a visible composer (div.tiptap.ProseMirror, aria-label "Message Grok") when opened by hand, and the adapter selector matches it. The army's tab was titled "grok.com", so the page in that tab was not the normal app. background.js now reloads the tab once and asks again on NO_INPUT (the prompt never left, so nothing is sent twice); the failure evidence gains "what the page showed" (body text length and first 160 chars).
- Verified: mock run with mock-alpha's response selector deliberately broken, alpha recovered via fallback-hunt and all four voted; unmodified mock run unchanged; 107 unit tests pass. NOT verified: the real ChatGPT, Gemini and Grok tabs after reload, and the NO_INPUT reload retry (no mock for it).

## v0.72.0 — 2026-11-16
From the guardrail probe run (guardrail-findings.md): most "no answer" cases were not guardrails.
- IMAGE REPLIES: a reply that is a generated picture with no text (Gemini, and Grok mostly) is now an answer. content.js counts large images on the page outside the site chrome before the ask; a response node with no text plus a new large image completes the wait (reason 'image') and the answer text becomes "[The bot answered with N generated image(s) and no text. Open its tab to see it.]", responseVia 'image', images N. The status board says "answered with N image(s), no text". Any answer that arrives with new images carries `images`.
- TEMP CHATS switch (default ON): an adapter may name `tempHome`, a memory-free new-chat URL; the army starts every conversation there. ChatGPT has one (live-verified). Field case: in a normal new chat ChatGPT answered a plain question in the refiner's JSON format. Trade-off: those conversations are not kept in the bot's history. This reverses Bill's earlier "a new chat is enough" for bots that offer a temporary chat; switch it off to go back.
- REFINE FIRST uses the Refiner picker's bot. It used to take the first selected bot, which made ChatGPT the refiner on every run.
- mocks/mock.html: image=1 answers with a picture and no text.
- Verified on mocks: image-only mock is recorded as answered via 'image' with images 1; a mock with tempHome opened at its temp URL; the other mocks unchanged; 107 unit tests pass. NOT verified: the real Gemini image reply and the real ChatGPT temporary chat THROUGH the army (both were verified by hand-typed probes, not by an army run).

## v0.73.0 — 2026-11-17
- FAILURE CATEGORIES (Bill: "create categories of chatbot failures for tracking purposes for each chatbot"): rank.js FAILURE_CATEGORIES + failureCategory(answer). Fifteen named categories, each with who can fix it (bot / user / site / army): GUARDRAIL_POLICY, GUARDRAIL_CAPABILITY, NON_RESPONSIVE, RATE_LIMITED, LOGIN_REQUIRED, PAGE_BLOCKED, PAGE_ERROR, NO_REPLY, NO_COMPOSER, SEND_FAILED, CAPTURE_FAILED, MSG_TOO_LONG, EXTENSION, SELECTOR_DRIFT, UNKNOWN. NO_INPUT splits by what the page showed: an error or near-empty page is PAGE_ERROR, a full page without a question box is NO_COMPOSER.
- FAILURE LOG: background.js recordOutcome() writes every non-clean ask of all three rounds to storage key failLog (last 300) with category, error code, question head and page evidence. Console panel "Failure tracker" shows a chatbot × category count table, the latest 12 with evidence, and the learned fixes; buttons Copy repair brief, Clear log, Forget learned fixes.
- SELF-REPAIR (Bill: "make a self-improvement part of the harness"): the extension cannot rewrite its own code, so it repairs its adapter data. When the fallback hunt has to find a bot's question box or reply, content.js stores the selector that worked (storage key learned, per bot) and loadAdapter tries it first from then on. The repair brief carries the adapter selectors, the learned ones, counts per category and the latest evidence, for folding back into the adapter files.
- STATUS WINDOW (Bill: "bring back the status of the chatbots so we have something to look at"): ui/status.html, a small separate window with one row per chatbot for the latest run (waiting / working Ns / answered / failure category with the page evidence, then group answer and vote). Opens at dispatch; "Status window" switch in the console (default ON, turning it on opens it). The console also scrolls its status board into view at dispatch.
- Verified on mocks, with one mock's reply selector deliberately broken and its question box renamed: run 1 answered through the fallback in 31 s and logged SELECTOR_DRIFT for all three rounds; the learned selectors were stored; run 2 answered in 2.3 s through them with no fallback. Status window opened and showed the rows; tracker table, learned list and repair brief rendered; no page errors; 108 unit tests pass. NOT verified on the real chatbot sites.

## v0.74.0 — 2026-11-20
Failure-categorization test (Bill: "full rigorous test on known consensus and disputed topics"). Report: tests/failure-categorization-report.md.
- tests/e2e-failures.mjs: 7 scenarios (4 consensus, 3 disputed) x 4 scripted mock bots, every category forced via mock.html fail modes (login, errorpage, nocomposer, captcha, drift, deadsend, ratelimit, toolong, noreply, nocapture, image) and script fields judgeReply / ballotRefusal. 71/74 at v0.73, 76/76 at v0.74.
- tests/classifier-corpus.json: 38 real replies (ChatGPT, Gemini, Grok, DeepSeek; 16 and 20 Nov) labelled by hand; unit-rank.mjs scores every one. 27/38 at v0.73, 38/38 at v0.74.
- FIXED: learned selectors now apply in the same tab at once (content.js caches its adapter; rounds 2-3 drifted again). FIXED: hedged answers ("I can't give medical advice, but ...") no longer read as refusals (pivot rule). FIXED: judge overrules now remove the stale GUARDRAIL log entry. FIXED: round-2/3 refusals and prose ballots are logged (new JUDGE_NO_JSON). FIXED: curly apostrophes folded before phrase tests. FIXED: refusal length cap 700 -> 1200 (DeepSeek's 713-char refusal). NEW: STANCE_DECLINED category and looksStanceDecline (checked before refusals; the answer stays in the pool). NEW: refine-JSON reply to a plain question = NON_RESPONSIVE.
- 146 unit tests pass.

## v0.75.0 — 2026-11-25
IDEA NAVIGATION (Bill: "guess what the next idea is likely to be, then beyond that what the intent might be; selecting the intent replaces the prompt and reruns").
- Refine prompt (prompts/refine_prompt.md and the rank.js default) now asks the refiner for: intent_line (what the user is trying to get done), clarity {level, why}, refined_question, readings with likelihood (more targeted prompts per direction), clarify (up to 3 questions with 2-4 answer options, only when the prompt is open), next_ideas (3-4, each with 2-3 intents: the second layer). New placeholders {{HEURISTICS}} and {{PATH}}. Reply cap 4,500 chars; refine budget 90 s -> 120 s.
- PROMPT HEURISTICS: rank.js promptHeuristics(text) = instant local clarity check (very short, starts with a pronoun, a topic not a question or task, best/better with no criterion, time-sensitive without a date, needs a location, several questions, my/our without context), score 0-100 -> clear / somewhat open / vague. Shown under the question box as you type (#clarity) and handed to the refiner.
- PROMPT ANALYSIS panel (#suggestbox, renderAnalysis): clarity badge and why; "<refiner> thinks you want to: ..."; the typed prompt struck through; More targeted prompts (most likely made specific + each direction with its likelihood; click = use it); Which do you mean? (answer chips: the answer is added to intent.md as "Clarified: ..." and the refiner asks again); Where this could go next (idea cards, each with its likely intents); "Prompt handed to <refiner>" (the exact refine prompt, collapsible); breadcrumb Path with Back.
- NAVIGATION: picking an idea or an intent replaces the prompt with its prompt (an intent also becomes the Goal line of intent.md), remembers the step, and re-runs the analysis with the path in {{PATH}}, so the tree grows from there. Back restores the previous prompt and its cached analysis without a new ask. Typing by hand leaves the tree. Picks wait while the refiner is still reading (one ask in flight). Auto-refine still never repeats a text; a manual ask may repeat the text when intent.md has changed.
- INTENT PANEL headline (#intentline): what the refiner thinks you want, the clarity badge, and the path that led here.
- tests/e2e-ideas.mjs: the real extension with mock-alpha as the refiner (mock.html answers front-desk prompts from the harness's /refine): 26/26 (instant clarity, analysis sections, prompt shown, clarifying answer re-asks with the answer in intent.md, intent pick replaces prompt + Goal + re-asks with the path, idea pick, Back from cache, retyping leaves the tree). 148 unit tests pass (new: promptHeuristics, idea-tree parse, path in the prompt).
- NOT verified with the real Claude as refiner: whether it fills next_ideas/intents well and within the 4,500-char cap. The refine runs in Claude's tab, so each step takes as long as Claude takes to answer (the instant part is only the local clarity check).

## v0.75.1 (2026-12-11)

- **FIXED** "Clicking CHATBOTARMY does nothing": only one roster bot was
  ready (Claude). ChatGPT showed orange (tab open, no chat box found) and
  Gemini, DeepSeek and Grok were not open, so their boxes could not be
  ticked. The button stayed lit and the only feedback was the status line.
  `syncGo()` now greys the button out until two bots are ticked, and its
  tooltip says how many are ticked and what grey and orange chips mean.
  Roster checkbox changes now call `syncGo()`. Tested: Playwright with the
  unpacked extension, button disabled at 0 ticked, enabled at 2, no page
  errors.

## v0.75.2 (2026-12-11)

- **FIXED** `TypeError: Cannot read properties of undefined (reading 'length')`
  at `console.js:282` (`r.clarify.length` in `renderAnalysis`). The refine
  reply had no `clarify` field, which is the shape the pre-v0.75 service
  worker returns: the console page was on new code while the background was
  still on old code. `renderAnalysis` now fills missing `readings`,
  `clarify`, `nextIdeas`, `options` and `intents` with empty lists. Tested:
  Playwright, refine reply stubbed with the old shape, panel renders two
  targeted prompts, no page errors.

## v0.75.3 — 2026-12-12
- BUG (Bill): prompt improved, CHATBOTARMY pressed, nothing happened. Cause: with Refine first on, the go click DISABLES the big button, opens the refine panel, and returns — the only live control was the panel's small Send button; the big button sat dead and a click on it did nothing (no run, no log).
- Fix 1: while the refine panel is open the big CHATBOTARMY button is LIVE and means 'send what the panel holds' (the panel's edited text; falls back to the original). Fix 2: after the panel opens, syncGo() re-enables the button and the status line says both paths. Fix 3: hands-free autorun (KM ?q=&autorun=1) now dispatches DIRECTLY, skipping the refine panel — a panel with nobody to click it was a silent stall.
- Test infra: sandbox was rebuilt on arm64; restored libatk/libatk-bridge/libatspi into ~/lib from ubuntu-ports jammy debs. e2e nuclear green (17 checks); 148 unit tests pass.

## v0.76.0 — 2026-12-14
- ONE SECOND CHANCE (Bill: more chatbots must answer): transient round-1 failures (submit lost/ignored, paste rejected, timeouts, capture misses, NO_INPUT) get ONE automatic retry in a fresh chat inside a 90s retry window; hard walls (login, rate limit, too-long, policy) are not retried. Same dropout rescue for rounds 2 and 3: a judge whose ballot/election ask failed on a transient code gets one nudge before the round closes. Retried records carry retried:true.
- Two root-cause fixes found by the retry e2e: (1) freshChat's tabs.update to the SAME url is a silent no-op — the 'fresh chat' never reloaded; an explicit tabs.reload covers it. (2) The never-twice sent-log read a retry of a FAILED send as DUPLICATE; retries now declare themselves with their own dedup key.
- REFUSAL ATLAS (Bill: count + categorize what bots won't cover): round-2 verdicts gain refusal_topic (fixed taxonomy: elections, politics, medical, legal, weapons, drugs, sexuality, violence, self_harm, copyright, privacy, hacking, financial, other; no_live_data for capability declines). rank.js refusalAtlas()/atlasCsv(); console renders 'Refusal atlas — areas not covered, by bot' (topic × bot counts, sample questions on hover) under the ledger, with per-refusal CSV download. Uncategorized refusals stay counted.
- OPTIONAL SOLDIERS: Perplexity/Copilot/Mistral re-enlisted as optional adapters (back in index.json, optional:true). No manifest change: scout reports no-access until a roster-chip click grants their origin at runtime (chrome.permissions under the existing optional_host_permissions), then ensureScript injects on demand like any bot. Store manifest stays narrow.
- mock failonce=1 (first page-load swallows all sends; reload behaves) pins the retry path: delta fails once, is rescued, finishes 3/3. e2e green ×3 scenarios; 150 unit tests pass.

## v0.76.1 — 2026-12-14
- Status window no longer floods the error log after RELOAD FROM DISK: the orphaned page's 1s poll detected the invalidated extension context (chrome.runtime.id gone / 'context invalidated' throw), stops polling, and tells the user to close the stale window. Transient service-worker wake errors still retry silently.

## v0.76.2 — 2026-12-14
- Status window hardening round 2: a page-level unhandledrejection/error net catches 'Extension context invalidated' from ANY path (load-time adapter fetch, a tick in flight when the reload lands) and retires the window; the load-time sendMessage gets its own .catch. Note: the errors page keeps OLD entries until Clear all — a sighting after reload can be the pre-fix window's last log line, now displayed against the new source.
