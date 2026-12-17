# ChatBot Army — Chrome extension (v0.39)

The goal: maximize the quality and robustness of an answer by fanning one
prompt out to every chatbot you're logged into, making the bots aggregate
their answers into the best answer they can muster, then having every bot
vote on the strength of the aggregates. Runs entirely inside Chrome — no
server, no Docker. Same install on Windows, macOS, and Linux.

![The ChatBot Army answer: the consensus coin with answer spread and positions aligned, the consensus answer with per-claim backing tags, the aspect strip and the verdict bar](docs/img/ui-tour-2-answer.png)
*A finished run (demo data). See the [walkthrough](docs/WALKTHROUGH.md) for one real run end to end, and the [UI tour](docs/UI-TOUR.md) for every panel.*

## The process, step by step

**Step 0 · Dispatch.** Type the question. Optionally attach evidence — drag
& drop files, images, or folders anywhere on the console, paste a
screenshot into the question box, or take a photo with the 📷 Camera button
(caps: 10 files, 8MB each, 16MB total). The roster shows every configured
bot with a live lamp (green = signed in and ready; grey chips open a tab in
the background so you never lose the console). Ready bots auto-enlist. Each bot's whole run
lives in ONE conversation in its tab, started fresh per run -- scroll any
bot's tab to review its entire run. Click **CHATBOTARMY**.

**Step 1 · Every bot answers (round 1).** Each enlisted bot gets THE RUN'S
one fresh conversation (a run starts clean; everything after builds on it),
the attachments, and the question plus the round-1 add-in from
`ext/prompts/query_prompt.md` (cite your sources with URLs; stay under
1,000 characters). Launches are staggered — each bot briefly gets the
foreground to accept the paste, then streams in the background while the
next launches. Capture is verified, not assumed: the extension detects the
prompt-typed-but-never-sent case and retries, classifies failures precisely
(RATE_LIMITED with the site's own banner text, MSG_TOO_LONG,
SUBMIT_IGNORED, timeout variants…), records page forensics for each
failure, and flags answers that are REFUSALS or NON-RESPONSIVE (a greeting
or counter-question is not an answer). Gemini's send needs a human touch:
on SUBMIT_IGNORED the tab is fronted with the prompt typed — click Send
yourself and the reply is captured (manual assist; no debugger permission).

**Step 2 · Every bot judges and drafts the army's answer (round 2).** All
answers — under their authors' REAL names; bots recognize their own style
anyway, and obfuscation only muddies the true answer — go back to every bot
IN ITS SAME RUN CONVERSATION -- from round 1 onward each bot maintains its
own context across assimilation, aggregation, and voting -- via
`ext/prompts/aggregate_prompt.md`, packed under a 10,000-character cap
(each answer gets an equal share; cuts are marked). Each bot replies with
one JSON object: a ranking of the answers; its own proposed **ChatBot Army
aggregate** built from the best of the group, carrying every citation URL
forward verbatim, every claim tagged with its backers; a verdict per answer
(same / different / refused conclusion); the divergences, each classified
(prompt ambiguity · genuine contest · model divergence — the bias
detector); **up to 6 major parts of the answer** with every bot's stance on
each (agree / nuance / oppose / silent) — the data behind the stamp; and
optional `prompt_feedback` — complaints about OUR instructions, surfaced in
the console so the prompt files can be improved (the self-improving prompt
loop). Malformed JSON is repaired (echoed comments, trailing commas, inner
quotes, truncation) before a ballot is ever given up on. The response
ranking here is instrumentation — every bot gets its second chance in the
election regardless.

**Step 2½ · Citation audit.** The extension itself probes every cited URL.
Out of the box: reachability only. The **Full Cite Checks** button grants an
optional all-sites permission that unlocks HTTP status plus a term-overlap
read of whether the page relates to the claim. Results are badged beside
each citation and handed to the round-3 judges with instructions to
downgrade aggregates leaning on dead or unrelated citations.

**Step 3 · The election (round 3 — the one that counts).** All proposed
aggregates, under their authors' names, go to every bot -- still in its run
conversation -- via `ext/prompts/final_prompt.md`. Each judge ranks them by strength of answer:
how much the argument depends on its strongest points, and how well real,
checkable citations reinforce them. **Self-votes count** — every bot casts
a full ranking, so one bot's self-preference is one voice among many,
diluted rather than censored (⭐ marks them for transparency). The Borda
winner is **the ChatBot Army answer**. Fewer than two clean aggregates:
the round is skipped and the response-vote winner's aggregate stands in.

**Step 4 · The report.** It opens like a report: "Five chatbots were asked
and five answered with the following consensus best answer:", then the
consensus stamp (green STRONG AGREEMENT / orange CONTESTED / blue DIFFUSED
core with a dissent vector per disputed dimension), measured confidence,
answer LEDs, the answer with claim-backing badges and key citations, the
full-width aspect band with a named deviations list, ChatBot Army status
(per-bot, per-round, honest about malformed replies), Outliers (who broke
from the group and how), Spotlight (the unexpected: lone dissenters,
refusals, outlier lengths, self-votes), Divergence with causes, the
Verdict tallies, the copy-paste round-2 packet, per-run stats, and the
cross-run Bias Ledger with CSV export for human reviewers. Every number is
measured, never self-reported.

**Where to tune it:** the three prompt files in `ext/prompts/` ARE the live
prompts (edit + Reload From Disk; each file explains its placeholders and
contracts, and hosts the changelog of prompt optimizations); per-site
selectors live in `ext/adapters/*.json`; the design contracts live at the
bottom of this file; running bug list and release evals in `BUGS.md`.

## What the console shows, and why in that order

**Above the fold**: the army answer, main ideas first, and directly under it a
one-line **honesty stamp** — e.g. *"4 of 5 agreed; 1 dissents on the
mechanism only (Grok). Answer spread 12%."* Rule: anything that changes your
trust in the answer is above the fold; anything that merely elaborates
(distinctions, citations, who wrote the aggregate, the status board) is behind
a click.

**Confidence is measured, never self-reported.** Models are badly calibrated
about their own certainty, so the prompt does not ask. Instead the judges'
per-response verdicts are majority-voted (a bot's verdict on its own answer is
discarded, like its vote) and counted: how many landed on the same conclusion,
how many dissent on the conclusion vs. only on the reasoning, how many
refused. Refusals and failures are counted separately — a refusal is not a
vote, and neither is a timeout; the stamp says how many actually answered.
One derived label sits on top, with the counts still visible:

| label | meaning |
|---|---|
| **settled** | every judged response shares the conclusion (reasoning may differ) |
| **contested** | a majority shares it, but at least one dissents on the conclusion |
| **scattered** | no majority conclusion at all |

**Answer spread %** is the rank-placement variance normalised to the worst
possible for that many responses: 0% means every judge ordered the responses
identically. **First-place votes** are shown per bot so a 4–1 result is
distinguishable from a real split. Beware majority-flavour convergence: the
vote can bury a correct outlier, which is why the outlier is named in the
stamp and the divergence section rather than silently outvoted.

Inside the answer, every claim carries its backing as `n/N` (green = all N
responses make it, amber = some, dashed red = a single bot). A paragraph where
some sentences are backed by five bots and others by one is the most valuable
artifact here.

**Divergence** comes first below the fold. Every disagreement any judge
recorded is listed with its cause, from three buckets the round-2 prompt asks
the judge to choose between:

- **Prompt ambiguity** — they answered different questions. On you; fixable by rewording.
- **Genuine contest** — no settled answer exists. On the world.
- **Model divergence** — same question, same facts, different conclusion. On them. This is the bias detector, and the category nobody else surfaces.

The **toolbar icon** is redrawn per run: a tight dot cluster means the army
converged, scattered dots mean it did not, green/amber/red says the same
thing again because colour reads before shape at 16px. The badge carries the
agreement percentage; the picture carries one bit of meaning only.

**Stats** (response times, per-bot win counts) are noise on a single run, so
they sit collapsed at the bottom; wins are accumulated across all saved runs
where they start to mean something. There are deliberately no 3D
visualisations or network graphs — there are no meaningful axes. Label the
claims, not the space: a spread meter, seismograph not knowledge graph.

## State hygiene (hard rule)

Every run starts a **fresh conversation** for every bot, before round 1 and
again before round 2, by navigating the bot's tab to the service's explicit
new-chat URL (`home` in the adapter — keep it pointed at *new chat*, never
at a conversation). The extension only ever messages tabs it created itself
(their ids are held in `chrome.storage.local.ownedTabs`); a tab you opened by
hand is never adopted, even if it is on the right site. Contaminated context
makes the comparison meaningless, and round 2 must not see the bot's own
round-1 answer. The tab you sign in on via a greyed-out chip *is* owned, so
signing in once is enough. Fresh-chat navigation for all bots in a round
happens in parallel before the staggered launch loop, outside the round
budget.

## Install (all three OSes)

1. `chrome://extensions` → turn on **Developer mode** (top right).
2. **Load unpacked** → pick the `ext/` folder.
3. Click the ChatBot Army toolbar icon. The console opens.
4. Have a tab open and logged in to each service you want to use. The
   extension will open one if you don't, but you'll have to log in there.

## What is verified and what is not

| Piece | Status |
|---|---|
| Fan-out, streaming-completion detection, response capture | Verified against mock chat pages (`mocks/mock.html`) |
| Cross-bot ranking: named ballots, Borda count; self-votes excluded in round-2 instrumentation, COUNTED in the round-3 election | unit tests + end-to-end |
| Staggered launch (rotate to the next bot the moment this one's submit took -- the content script's `askSent` signal -- plus 0.75 s grace, 10 s dwell as the cap; overlapped completions), structured JSON synthesis, measured agreement (verdicts, settled/contested/scattered, spread %, first-place margin), prose fallback | End-to-end + 12 unit tests |
| Fresh chat per bot per round; only extension-owned tabs are messaged; injected contradiction measured as a lone conclusion dissent tagged `model_divergence`; honesty stamp, claim backing badges, divergence section, toolbar badge | End-to-end |

Tuning knobs, all in one place: `focusDwellMs` (the CAP on the per-bot
dwell since v0.66; the loop normally moves on at `askSent` + `SENT_GRACE_MS`)
and `roundBudgetMs` are `startRun` parameters (defaults 10 000 / 180 000,
set in `ext/background.js`); per-site `settleMs`/`timeoutMs` live in each adapter
JSON; the synthesis instructions live in `buildSynthesis` in
`ext/lib/rank.js`. |
| Console UI, ballot matrix, run history in `chrome.storage` | End-to-end |
| **Selectors for ChatGPT, Gemini, Perplexity** | **Live-verified 2026-08** against the real sites (input, submit, stop, response). Gemini's Send and Stop are the same morphing button; Perplexity's composer is `#ask-input`; ChatGPT's fast-answer mode finishes before the stop control matters — settle fallback carries it. |
| **Selectors for Claude** | Best-guess, `verified: false` — Claude-in-Chrome declines to automate claude.ai, so it could not be probed. Settle fallback should carry it; verify with the devtools probe below. |
| Source crediting: every aspect and final answer must name the response letters it assimilated; console de-anonymizes letters to bot names per ballot; verdict shows cross-ballot credit tally (self-credits excluded) | End-to-end |

The mock adapters (`mock-alpha` … `mock-delta`) exist so you can exercise the
whole pipeline without any account. Serve `mocks/mock.html` on
`http://127.0.0.1:8899` (`python3 -m http.server 8899` from `mocks/` works),
open four tabs with `?bot=alpha` … `?bot=delta`, tick the four Mock boxes.

## Missing tabs, logins, and the round-2 packet

The extension auto-creates a background tab at each service's home URL when
none exists — but it cannot log you in, and a created tab sitting on a login
wall used to fail cryptically. Failures now carry plain-language hints in the
console (e.g. NO_INPUT: "probably a login page — sign in and rerun").

Every run with at least one good answer — including FAILED runs — renders a
**Round-2 packet**: one copyable string holding the question, all collected
answers (labelled with the bot names), and the full synthesis instructions —
verdicts and cause-tagged divergences included. Paste it into any chatbot by
hand to run the aggregation/ranking round manually.

## Repairing a selector (this is the whole maintenance story)

Each service is one JSON file in `ext/adapters/`. Nothing about a site is
hard-coded anywhere else.

```json
{
  "input":     { "selector": "#prompt-textarea", "kind": "contenteditable" },
  "submit":    { "selector": "[data-testid='send-button']" },
  "streaming": { "selector": "[data-testid='stop-button']" },
  "response":  { "selector": "[data-message-author-role='assistant']", "pick": "last" },
  "settleMs": 1500
}
```

- `input.kind`: `textarea`, `contenteditable`, or `auto`.
- `streaming`: the **stop-generating** control. Visible while the model is
  writing, gone when it's done. This is the primary completion signal.
- `settleMs`: how long the response DOM must be quiet before we call it done.
  Raise it if you get truncated replies.

Open devtools on the site, right-click the element → Copy → Copy selector,
paste into the JSON, reload the extension. When it works, flip `"verified": true`.

## Things that will bite you (learned the hard way)

- Home pages mutate constantly (Gemini, Perplexity). A body-wide
  MutationObserver never goes quiet, so every ask times out. Watch ONLY the
  response nodes: count and text length. (This was the v0.5.0 field failure.)
- Late-hydrating editors silently eat the first paste (Perplexity). Verify the
  text actually landed in the composer and retry up to 3x before submitting.
- SPAs redirect right after load (claude.ai/new), destroying an early-injected
  content script. Give a freshly created tab 2.5s, and retry the message
  channel once before reporting NO_CHANNEL.
- Gemini can stream a reply that never renders; reloading the tab repaints it
  from history. The orchestrator does this automatically when it saw a stream
  but captured no text ("reload-recovery").

- `querySelector` returns hidden elements. The stop button is often
  `display:none` rather than removed. The engine checks visibility; if you
  write your own, do the same.
- Content scripts run in an isolated world. `window.foo` set there is
  invisible from the page's devtools console. Message the extension instead.
- A service worker cannot `chrome.runtime.sendMessage` to its own listener.
  It hangs silently. Drive it from a page.
- MV3 service workers die after ~30s idle. Every step re-reads and re-writes
  the run in `chrome.storage.local`; nothing is held in memory.
- Asking the same question twice yields an identical answer. Detect a new
  reply by message *count*, not by comparing text.

## Terms of service

Automating consumer chat UIs is restricted by the providers' terms.
This is your call and your account. See the book's discussion before
distributing this to anyone else.

## Tests

```
node tests/unit-rank.mjs           # pure ranking logic, no browser
xvfb-run -a node tests/e2e2.mjs    # full pipeline through real Chromium (Linux)
```

## The diffusion map (design spec — keep this behavior)

At the top of every Army answer sits the diffusion map, two views of one
measurement:

- **The band.** The answer's aspects (issues / dimensions / categories) are
  listed on a horizontal strip, **strongest alignment leftmost**, weakest and
  disagreement rightward. Each aspect gets **one dot per bot**: dots that
  agree **stack on the baseline into one bigger dot** — full agreement is a
  single fat dot; a slight difference sits **slightly offset above** the bar;
  a **diametrically opposed view is a lone dot far from the grouping**.
- **The coin (v0.46, Bill's design).** A full-width circle with a **reeded
  ridge like a quarter**. Around the perimeter runs a character-height band
  of **wedge segments, one per chatbot, its name set along the rim**; each
  segment's background color is that bot's **participation across the run's
  rounds**: answered all = **green**, missed one = **yellow**, only one =
  **orange**, none = **red** (⃠ marks a policy refusal, ✗ a bot that never
  answered; rounds that legitimately didn't happen — e.g. a skipped
  aggregate election — don't count against anyone). Inside the coin is the
  **consensus area**: a center circle whose **diameter is the strength of
  the consensus**, colored by alignment share — **green = strong agreement
  (>60%, bright >80%), orange = contested (40–60%), blue = diffused
  (<40%)**, grey-dashed when overlap is too thin to measure. Each bot's
  **points of disagreement** are drawn as dots **inside its own wedge** of
  the annulus between core and rim — red = opposed, orange = nuance, grey =
  didn't cover — so full consensus is a clean coin face swallowed by the
  core, and a contested one is a small core in a field of colored dots,
  each dot sitting under the name of the bot that put it there. The
  one-word state (STRONG AGREEMENT / CONTESTED / DIFFUSED / LOW OVERLAP)
  prints under the coin in its color. Runs saved before per-bot stances
  existed fall back to the old starburst stamp.
- **Outliers section.** Under the answer, a section names every bot that
  broke from the group and states its exact deviation: different
  conclusion (and per how many judges), opposed/nuanced/uncovered aspects,
  and the bot's stated position where a divergence recorded one. Sorted
  most deviant first.
- **The LEDs.** Directly under the stamp, one LED per enlisted chatbot —
  the bot's favicon ringed in **green** (answered completely), **yellow**
  (answered somewhat: a short-outlier reply or an unstructured group-round
  reply), or **red** (did not answer: failed or refused). One glance says
  whether the whole army reported in.
- **Confidence.** A measured percentage shown with the answer (beside the
  ring and in the honesty stamp): importance-weighted aspect agreement
  (unanimous 1.0, majority 0.7, split 0.3) over the judge's importance
  ordering — display order is alignment, but a split on the most important
  aspect still costs far more than one on the least. Never self-reported.

Data source: the judge's `aspects` array (`agreement: unanimous|majority|split`
plus per-response `stances`: agree | nuance | oppose | silent), ordered most-important
first; runs saved before 0.21 lack stances and get them synthesized from the
agreement label. Logic in `diffusionData()` (rank.js, tested); rendering in
`diffusionMap()` (console.js).
