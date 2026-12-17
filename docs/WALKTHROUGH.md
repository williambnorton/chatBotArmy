---
doc: walkthrough
updated: 2026-12-16
app_version: 0.76.2
---

# A ChatBot Army run, start to finish

One real query, five screenshots, captured on v0.76.2. This is the portal's
"See it work" page: the images live in `docs/img/` and the captions below
are written to publish as-is.

## 1. Ask once

![The dispatch panel: a question typed into the box, the roster of chatbots below (Claude enlisted, optional soldiers Mistral, Copilot and Perplexity dimmed), and the status line "Claude is reading your question for quick adjustments…"](img/walkthrough-1-dispatch.png)

Type the question — here, *"What fruits and vegetables ripen from off
gasing of other fruits or vegetables?"* While you're still looking at it,
the refiner bot is already reading it for quick adjustments.

## 2. The army clarifies the prompt

![The clarification panel: Claude rates the question "somewhat open", states the likely goal, strikes through the original wording, and offers five more-targeted prompts with likelihood percentages, four one-click intent buttons, and a "where this could go next" tree of follow-up ideas](img/walkthrough-2-clarified.png)

The refiner reads the question with the intent in mind and lays out what
you probably meant: the most likely reading made specific, the alternative
readings with how likely each seems (ripen fruit at home · 50%, storage
advice · 30%, the science · 15%...), one-click intent buttons, and a tree
of where the question could go next. It even flags the trap in the
original wording — some produce doesn't ripen from ethylene, it just
spoils — so the eventual answer distinguishes the two.

## 3. Intent captured, sharper prompt loaded

![The dispatch panel again: the refined, specific prompt now fills the question box, five chatbots are checked green, and below sits the editable intent.md — goal, context, constraints, open questions — with the note that it rides along with every ask](img/walkthrough-3-refined-intent.png)

Pick a reading and it becomes the prompt. The inferred **intent.md** —
goal, context, constraints, open questions — is shown, editable, and
belongs to this question; it travels with the next ask so the refiner
builds on it. Then press CHATBOTARMY.

## 4. The consensus answer

![The ChatBot Army answer: the consensus coin shows four of five rim segments green with Grok red, a large consensus core, 20% answer spread and 38% positions aligned; below, the winning aggregate answer lists climacteric fruits and ethylene-sensitive produce, every claim tagged with chips showing which bots back it, ending with source links](img/walkthrough-4-answer.png)

Four of five answered; the coin says so at a glance (Grok's rim segment is
red — it never answered; the big core and 20% spread say the ones that did
largely agree). The winning aggregate is the ChatBot Army answer: every
claim carries chips naming the bots that back it (2/4, 1/4...), and the
cited sources — university extension pages, produce charts — are listed
and liveness-checked.

## 5. The observations: who deviated, and how

![The analysis below the answer: a per-aspect deviation list, the SETTLED verdict bar with per-bot segments, key citations with reachability badges, and the Outliers panel naming Gemini and DeepSeek as refusing per the judges and ChatGPT as opposing the group on watermelon sensitivity](img/walkthrough-5-observations.png)

Below the answer, the army shows its work: which aspects each bot didn't
cover, the verdict bar (same conclusion / refused / never answered), key
citations with dead-link checks, and the **Outliers** panel in plain
words — Gemini and DeepSeek refused per the judges, ChatGPT opposed the
group on one claim (watermelon's ethylene sensitivity), and the Spotlight
notes DeepSeek's answer was 4% of the median length. Disagreement isn't
hidden in an average; it's named, attributed, and fed into the cross-run
ledgers.
