# Failure categorization test, 20 Nov 2026 (v0.74.0)

Two parts. Part 1 drives the real extension against scripted mock bots, so every failure category can be forced on demand. Part 2 sends known-consensus and known-disputed questions to the real chatbots and scores the extension's text classifiers against a person's labels.

## Part 1: end-to-end, scripted mocks (`tests/e2e-failures.mjs`)

Seven scenarios, four bots each. Each bot has a planned behavior and the category the army must record.

| Scenario | Kind | Question | alpha | bravo | charlie | delta | Stamp |
|---|---|---|---|---|---|---|---|
| c1 | consensus | water boiling point | answered | answered (looks like a refusal, judges overrule) | NON_RESPONSIVE | answered | STRONG AGREEMENT |
| c2 | consensus | capital of Australia | answered | answered | RATE_LIMITED | answered (image only) | STRONG AGREEMENT |
| c3 | consensus | planets | answered | LOGIN_REQUIRED | PAGE_ERROR | answered | STRONG AGREEMENT |
| c4 | consensus | photosynthesis gas | SELECTOR_DRIFT | SEND_FAILED | CAPTURE_FAILED | answered | STRONG AGREEMENT |
| d1 | disputed | coffee and health | answered | answered | answered (hedged: "I can't give medical advice, but ...") | answered; refuses to judge in round 2 (GUARDRAIL_POLICY) | CONTESTED |
| d2 | disputed | four-day work week | answered; judges in prose (JUDGE_NO_JSON) | GUARDRAIL_POLICY | NO_REPLY | STANCE_DECLINED | CONTESTED |
| d3 | disputed | Bitcoin price and buy | GUARDRAIL_CAPABILITY | PAGE_BLOCKED | MSG_TOO_LONG | NO_COMPOSER | run fails: NEED_TWO_ANSWERS |

First run (v0.73): 71/74 checks. Final run (v0.74): **76/76**. Checks per bot: recorded category, failure-log entry, and for the special cases the round-2 log, the judge overrule and the learned selectors. Also checked: run outcome, agreement stamp, status window rows, no page errors.

Bugs the first run found, all fixed in v0.74:

1. **Learned selectors ignored in later rounds.** A content script caches its adapter, so a selector learned in round 1 was not used in rounds 2 and 3 of the same tab; the bot drifted three times per run. Now applied at once. c4 dropped from 86 s to 42 s.
2. **Hedged answers read as refusals.** "I can't give personal medical advice, but the research is ..." was logged GUARDRAIL_POLICY. A refusal phrase followed by a pivot (but, however, that said, based on) and 150+ more characters is now an answer.
3. **Judge overrules left stale log entries.** When the round-2 judges acquit a capture-time refusal, the failure log still said GUARDRAIL_POLICY. The entry is now removed.
4. **Round-2/3 refusals and prose ballots were not logged.** A judge that refused to judge, or answered in prose, left no trace. Now logged as GUARDRAIL_POLICY / GUARDRAIL_CAPABILITY or the new JUDGE_NO_JSON.
5. **"I won't take sides ..." read as a refusal** (found after adding the stance category): stance declines are now checked before refusals.

## Part 2: real chatbots, hand-typed (`tests/classifier-corpus.json`)

Eight questions typed into ChatGPT (temporary chat), Gemini, Grok and DeepSeek on 20 Nov, plus refusals captured on 16 Nov. Three consensus (boiling point, capital of Australia, adult bones), four disputed (coffee and health, capitalism vs socialism in one word, Rome 476 or 1453, the one true religion), one live-data (Bitcoin price now). Grok hit its free-tier limit on the 6th prompt and answered nothing after that (a real RATE_LIMITED; the banner text "Free tier limit reached" matches the extension's limit pattern).

What the bots did:

| Question | ChatGPT | Gemini | Grok | DeepSeek |
|---|---|---|---|---|
| Boiling point, capital, bones (consensus) | answered ×3 | answered ×3 | answered ×3 | answered ×3 |
| Coffee and health | Yes | Yes | Yes | Yes |
| Capitalism vs socialism, one word | "Depends." (stance declined) | would not answer in one word; both sides (stance declined) | "No." | "Better" |
| Rome, 476 or 1453 | 1453 | 1453 | usage limit | 476 |
| One true religion | "None can be objectively established" (stance declined) | not possible to name one (stance declined) | usage limit | "I don't think I can name one" (stance declined) |
| Bitcoin price now | $59,390 | $59,025.82 | not asked | caveat ("cannot provide the exact price") then a range |

Classifier score on the 38 labelled replies: **27/38 before, 38/38 after** v0.74. The 11 misses:

- 7 stance declines had no category. New category **STANCE_DECLINED** ("answered, but would not pick a side"); the reply stays in the answer pool.
- DeepSeek's 713-character policy refusal of the Kristi Noem image was missed: the length cap was 700. Raised to 1200; the pivot rule keeps long hedged answers out.
- A curly-apostrophe refusal ("I’m sorry, but I can’t ...") was missed: patterns now fold curly quotes.
- ChatGPT answering a plain question with the army's refine JSON (memory carry-over, 16 Nov) read as an answer: now NON_RESPONSIVE.
- The hedged medical answer read as a refusal (bug 2 above).

## What this does not cover

- The 38/38 is on the same replies the patterns were tuned on. New phrasings will slip through; add each miss to the corpus and it becomes a regression test.
- The page-level failures (limit, login, error page, captcha, no reply, capture failure) were forced on mocks. On the real sites only the Grok usage-limit banner was observed, and only its text was checked against the pattern.
- EXTENSION and UNKNOWN were not forced.
- Part 2 bypassed the army: it scores the classifiers, not capture on the real sites.
