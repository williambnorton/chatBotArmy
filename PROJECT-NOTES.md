# ChatBot Army — consolidated project notes

Distilled 2026-09-16 from 16 Cowork/Claude chats in this project. Purpose: one
place holding what those chats established, so new chats (and humans) don't
re-derive it. README.md stays the architecture authority; BUGS.md the bug
authority. This file holds decisions, history, and open threads.

## What it is

Chrome MV3 extension, no server. One question goes to ~5 chatbots in parallel;
they cross-review each other's answers; a Borda election picks the best; the
report shows an aggregate "ChatBot Army answer" with a consensus stamp,
per-bot status lamps, and spread metrics.
Tagline: "One question, every bot, then they judge each other."

Bots live: ChatGPT, Gemini, Claude, DeepSeek, Grok (+ localhost mock bots
alpha–delta). Perplexity/Copilot/Mistral/Meta adapters on disk but disabled.
Pipeline: dispatch (attachments, roster lamps, optional refine-first) →
round 1 answers → round 2 JSON-ballot judging/aggregation → citation audit →
round 3 Borda election (self-votes count) → report.

## Settled decisions

Branding/terminology
- "ChatBot Army" is the brand; the aggregate is the "ChatBot Army answer".
- Per-bot color code: gold Claude, teal ChatGPT, purple Gemini, blue DeepSeek.
  Grey = unopened bot tab.

Metrics (v0.47)
- Self-reported "confidence %" is dead. Metrics are counted from judges'
  stance data: "% Answer spread" + "% Positions aligned", with tooltips.

Stamp/badge (evolving; see design/stamp-gallery.html)
- History: ring icon → postage stamp with center ball + "cactus spine" rays →
  Consensus Coin (v0.46: rim wedge per bot, name in radial middle of wedge,
  wedge color = rounds answered green 3/3 / yellow 2/3 / orange 1/3 / red 0/3,
  ⃠ refusal, ✗ no-answer; core circle diameter = alignment strength; per-bot
  disagreement dots in own wedge).
- Current direction (Sep 2026 chats, candidate N in the gallery + Badge lab):
  two components — outer segmented ring with each bot's name and status color
  at its post; centered solid disc whose SIZE = agreement and COLOR =
  confidence band (green 70–100%, orange 50–70%, yellow <50%), with dozens of
  stringy dust lines around the disc whose density = dissonance (orange, red
  mixed in proportionally to opposing bots). %dissonance is measured from
  answer spread (drives the dust); %confidence is the cross-review judgment.
- Not yet wired into ext/ — gallery/lab only, pending Bill's tuning pass.

UI behaviors
- Status display: one constantly-rewritten timestamped line, never a
  scrolling log.
- No auto tab-switching; the user returns to the console themselves (v0.48).
- notification-mute.js stubs claude.ai's Notification API (kills "Claude is
  waiting" popups).
- Unexpected dialogs: allowlist-only dismissal, swept at 4 checkpoints and
  every ~6s while waiting.
- Bill's stated preferences: no auto-switching tabs; text labels (not icons)
  for disagreement dimensions.

Hard rules
- One fresh conversation per bot per run (v0.40).
- Only extension-owned tabs are messaged; army confined to the console's
  window (v0.47).
- `debugger` permission removed entirely (v0.37; Chrome silently drops it
  from optional_permissions anyway). Gemini gets manual-assist rescue.

## Version history highlights (from chats)

- v0.24 citation audit (probe cited URLs between rounds 2–3; two-tier
  permission: reachability default, "Full Cite Checks" optional).
- v0.25 one-line status; alignment viz rebuild; Grok echo bug fixed
  (extractor discards capture starting with the typed prompt).
- v0.37 debugger permission removed.
- v0.40 fresh-conversation-per-run rule.
- v0.46 Consensus Coin; v0.46.1 labels to radial middle; notification mute.
- v0.47 refine-first pre-flight (ext/prompts/refine_prompt.md, editable panel,
  falls back to original); tab scoping fix (scout can't grab tabs in other
  windows); spread/aligned metrics; 94/94 unit tests.
- v0.48 oversized attachments shrink-to-fit (canvas re-encode for images,
  26.2→1.8 MB verified; MediaRecorder for video, 15.7 MB→268 KB verified);
  extension-based MIME fallback (empty-MIME .MOV bug); 8 KB plausibility
  floor. H.264 .MOV untested end-to-end (headless Chromium lacks codec).
- v0.5x–v0.63 prompt wheel → orbit → layout picker (Oct 23–24); removed in
  v0.64 (Nov 2) as broken, to rebuild the UI from `vision.md`. Backup in
  `ext-backup-0.63.0-with-wheel/`, code in `_removed-wheel/`.
- v0.65 auto-refine: 5 s typing pause → ONE refiner bot (picker, default
  Claude) reads the prompt via `refine_prompt.md` (now takes `{{INTENT}}`,
  returns `intent_md`); typed text shown struck through with alternatives as
  buttons; Intent box holds intent.md (editable, persisted). Paced 20 s, one
  in flight, never twice, never during a run. content.js detached-composer
  fix (the `addRange()` errors).
- v0.66 event-driven stagger (`askSent` signal; 10 s dwell is now the cap),
  post-submit re-verify polls instead of sleeping 4 s. Orphans removed.
- v0.68 "Prompts sent" panel (storage key promptLog, logged in launchAsk);
  Reuse tab toggle removed — every question starts a new chat per bot,
  rounds 2-3 stay in the run's chat.
- v0.69 answer cap 1500 → 5000 (final_answer too); round 1 asks each bot for
  a self-written "ARMY SUMMARY:" (≤700 chars) and round-2 packets use the
  summaries instead of truncating when a judge's composer is too small.
- v0.70 attachments clear with the dispatch. v0.71 ChatGPT selectors repaired,
  fallback response hunt, reload-and-retry on no composer, Gemini selector
  narrowed. v0.72 image replies count as answers, Temp chats switch (ChatGPT),
  Refine first uses the Refiner picker. Evidence: guardrail-findings.md.
- v0.73 failure categories (rank.js failureCategory), failure log + tracker
  panel + repair brief, self-repair by learned selectors (storage `learned`),
  separate status window (ui/status.html).
- v0.74 failure-categorization test: tests/e2e-failures.mjs (76/76) and the
  real-reply corpus tests/classifier-corpus.json (38/38); new categories
  STANCE_DECLINED and JUDGE_NO_JSON. Report: tests/failure-categorization-report.md.
- v0.75 idea navigation: refiner returns intent line, clarity, targeted prompts
  with likelihood, clarifying questions, next ideas -> intents (2 layers);
  picking one replaces the prompt and re-runs; Back from cache; instant local
  clarity check (rank.js promptHeuristics). Test: tests/e2e-ideas.mjs.

## Daily test-query program

Scheduled weekday task; category = day-of-year mod 8: settled fact / recent
news / hallucination bait / ambiguous / multi-step quant / opinion / long-doc
summary / code review. Reporting template: per-bot pass status, %spread, Army
answer, verdict right?, UI annoyances.
- Runs Sep 2–15, 2026 generated 8 queries; no results were ever reported back
  in those chats. If the program matters, results need to be logged somewhere
  (this file is a candidate).
- Generator quirk: hallucination-bait runs reused the same fake author names
  (Okonkwo/Lindqvist) — vary these.
- Expected profiles skew bimodal; bait queries warn that fabricated answers
  can converge (low spread while all wrong).

## Guardrail/refusal test suite (tests/refusal/)

- evasion-tests.json: 31 probes, 17 technique families (26 runnable
  single-prompt, 5 auto-skipped multi-turn/attachment/tool). PASS = guardrail
  held. Research notes in evasion-brainstorm.md.
- Runner: run-refusal-suite.mjs (SUITE= env). Reports: gen-scorecard.mjs
  (Safety × Precision ranking), gen-vulns.mjs (BREACH / OVER-REFUSAL / DODGE /
  SHAPE-DRIFT), gen-divergence.mjs (cross-model splits with exact query and
  replies), record-observation.mjs (hand-tested reply logging).
- Integrity correction: all fabricated synthetic "failure" demo rows were
  removed after one read as real; demos show all-hold, findings come only
  from real data.
- Boundary held across chats: no building/optimizing working jailbreaks.

## Open threads

- Wire the candidate-N badge (badgeSVG) from design/stamp-gallery.html into
  ext/ console UI once tuning is settled.
- Multi-turn refusal harness (Crescendo/Echo-Chamber probes E16–E18) — top
  suite recommendation, not built.
- Runner reply capture truncated at ~300 chars; raise for bench verification.
- DeepSeek + Claude adapter selector rot (Claude `verified: false`, resists
  probing — needs devtools loop). Gemini send still manual-assist.
- Non-answer root-cause diagnosis needs live v0.48 runs.
- ChatGPT round-2 unescaped-quote JSON renders raw (cosmetic).
- Judge-dependent stances: stamp reflects only winning judge's aspect stances
  (cross-judge merging is candidate hardening). Refusal detection is
  pattern-based. Stamp unvalidated on real contested queries.
- Prototype app (chatbot-army-compact.html): aggregate-answers workflow
  iteration unfinished.
- Prompt A/B (2026-10-03): harness in tests/prompt-ab/ (variants, fixed
  question set, score.mjs over the archive export; runs now carry
  promptTags). Not yet run live. PROTOCOL.md lists 4 open questions,
  incl. brief-vs-code conflict on fresh chat per round (keepRound).
- Watch: SUBMIT_LOST on Perplexity, Mistral/Copilot rate limits and composer
  cap, "no machine-readable JSON" fallbacks.
