# Prompt A/B protocol

Goal: simplest round-1 and round-2 prompts that comply at least as well as the
current ones. Product-quality work, decoupled from store submission (item 013).

## Pieces

- `variants/` — `*_A_current.md` are snapshots of the live prompts as of
  2026-10-03; `aggregate_B_short.md`, `query_B_short.md`, and
  `query_C_short_google.md` are the challengers. Each header states the one
  thing it changes.
- `questions.json` — fixed set: 2 well-formed, 2 ambiguous, 2 genuinely
  contested. Ask them verbatim.
- `score.mjs` — reads the console's archive export, groups runs by prompt
  variant, and prints per-bot compliance plus cross-judge consistency.
  `selftest.mjs` checks the scorer itself (synthetic inputs, not results).
- `ext/background.js` now stamps each run with `promptTags` (a hash of the
  query/aggregate/final prompt text actually loaded). That's the only
  instrumentation added. The archive already carried everything else.

## Success measures (fixed before any run)

Round 2, per ballot, among judges that replied (each a yes/no check):
json · ranking valid · verdict for every response · stance for every response
on every aspect · every divergence has a cause · final answer has [A]-style
tags · final answer keeps ≥1 URL · prose uses bot names, not "Response A" ·
final ≤ 1,500 chars · reply ≤ 6,000 chars. **score** = mean of the ten.

Round 2, per run (cross-judge, no model is asked anything):
- **verdict agree**: two judges (neither being the judged bot) give the same
  conclusion about the same bot. This tests whether the same/different rules are clear.
- **cause agree**: share of judges whose dominant divergence cause matches the
  run's plurality. This tests whether the three bucket definitions are clear.
- **designed cause hit**: on ambiguous and contested questions, the share of
  judges whose dominant cause is the one the question was built to provoke.
- **divs/ballot on well-formed**: divergences reported where few should exist.
- **Bill 1–5**: your read of the Army answer (`ratings.csv`: `runId,score,note`).
  Rate before checking which variant a run used.

Round 1, per answer: answered · refused · has URL · ≤ 1,000 chars · median length.

## Decision rules (fixed before any run)

Adopt the shorter variant if all of these hold:
1. Pooled round-2 score is no more than 0.03 below A.
2. No bot drops more than 15 points on any single check. (That would be a
   per-bot finding, so report it even when B wins overall.)
3. Verdict agreement and cause agreement are each no more than 10 points below A.
4. Your mean rating is no lower than A's.

For round 1: B replaces A if URL rate and ≤1000 rate are within 5 points.
C replaces B only if it raises the URL rate without the citation audit showing
search URLs crowding out direct ones.

Sample-size honesty: 12 runs × ~5 judges gives about 60 ballots per variant,
about 12 per bot. A pooled gap under ~15 points, or a per-bot gap under ~30,
is noise at that n. Repeat the set before acting on a small difference.

## Run plan

Settings for every run: text only, Refine-first OFF, Reuse-tab OFF, same bot
roster, same Chrome window.

**Round 2 first** (higher value, more fragile). Keep `query_prompt.md` = A.
1. Copy `variants/aggregate_A_current.md` → `ext/prompts/aggregate_prompt.md`
   (or leave it, since it's identical today). Reload From Disk.
2. Alternate the order so time-of-day drift cancels:
   rep 1: wf1 A, wf1 B, amb1 A, amb1 B, con1 A, con1 B, …;
   rep 2: B before A. Swap the file and Reload From Disk at each switch.
   That's 6 questions × 2 variants × 2 reps = 24 runs.
3. Bias ledger → Download query archive (JSONL), then:
   `node tests/prompt-ab/score.mjs ~/Downloads/chatbot-army-archive-*.jsonl --fixed --ratings ratings.csv`

**Round 1 next**, with `aggregate_prompt.md` set to the round-2 winner:
A, B, C × 6 questions × 1 rep = 18 runs, interleaved the same way.

**Free baseline:** export the archive you already have and run the scorer
without `--fixed`. Every pre-A/B run lands in `untagged`, which is the
current prompts measured on real traffic. Check it before spending any runs.

## Invariants every variant keeps

- No self-reported confidence. Confidence is measured from agreement.
- Round 2 shows real bot names; no variant re-anonymizes.
- The JSON field names and the "Reply with ONLY a single JSON object" phrase
  (the parser depends on them).
- Conversation handling stays identical across variants (see the open question below).

## Open questions for Bill (raised 2026-10-03)

1. **Fresh chat per round.** The A/B brief says each bot gets a fresh chat
   for both rounds and never sees its own round-1 answer. The code does the
   opposite on purpose: `keepRound` (background.js, v0.40 "Bill's rule")
   continues rounds 2–3 in the round-1 conversation. The A/B is valid either
   way because handling is the same for all variants. But which rule is
   intended? Changing it is a code change and its own experiment, not a
   prompt variant.
2. **"Prose not JSON".** Round 2 is a JSON contract that the parser,
   stamp, and ledger all read. The compliance check here treats valid JSON
   as compliant. If "prose" meant the final_answer field, that already holds.
   Moving round 2 to prose would be a redesign, not a variant.
3. **Google-search fallback.** The brief describes it as current, but
   neither the live round-1 prompt nor the built-in default contains it.
   It's tested here as variant C.
4. **Paired round-2 test (optional upgrade).** Round-2 variants currently see
   different round-1 answers each run, which adds noise. Replaying identical
   round-1 answers would remove it, but injected answers (`mockAnswers`)
   don't vote today. A replay mode would need a small code change, so it
   isn't built.
