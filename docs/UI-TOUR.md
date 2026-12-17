---
doc: ui-tour
updated: 2026-12-17
app_version: 0.76.2
---

# UI tour — the ChatBot Army console in pictures

ChatBot Army sends one question to every chatbot you are signed into, has them cross-review and vote, and gives you the ChatBot Army answer with a measured picture of how much they agreed. This page walks through the console from question to answer.

**About these pictures.** They are screenshots of the real extension (v0.76.2) rendering a **demo run**: the answers, votes and stances were scripted for illustration through the console's test seam, so no real chats or accounts appear. The question is "Is it safe to leave a lithium-ion laptop plugged in all the time?", and the soldiers are ChatGPT, Gemini, Claude, DeepSeek and Grok. For one real run from start to finish, see the [walkthrough](WALKTHROUGH.md); this tour goes panel by panel in more detail. The screenshots live in [`docs/img/`](img/) as `ui-tour-*.png`.

## 1. Dispatch: ask the question

![The Dispatch panel: question box, attachment drop zone, the AUTO-REFINE, TEMP CHATS, STATUS WINDOW and REFINE FIRST toggles, the roster of chatbots, and the CLARIFY PROMPT and CHATBOTARMY buttons](img/ui-tour-1-dispatch.png)
*The Dispatch panel with a question typed in.*

- **Question box.** Type the question. Drag and drop files, images or folders anywhere on the panel, paste a screenshot, or use **BROWSE…** or **📷 CAMERA**; attachments go to every chatbot with the question.
- **AUTO-REFINE** and the **Refiner** picker. People outside their field often don't phrase a question well, so a refiner bot rewrites it first. The inferred intent appears below in **Intent — intent.md**, which you can edit by hand. **CLARIFY PROMPT** runs the refiner on demand.
- **TEMP CHATS**, **STATUS WINDOW** and **REFINE FIRST** toggle temporary chats, the separate status window, and refining before dispatch. **FULL CITE CHECKS**, **CONTINUE QUERY**, **SPAWN NEW ARMY** and **RELOAD FROM DISK** sit beside them.
- **Roster.** One chip per chatbot, each with a lamp: green means its tab is open and signed in, grey means it isn't open yet (click it to open the tab, sign in and come back). In this screenshot none of the real bots are signed in, so they are grey, and the **MOCK** bots used for testing are green.
- **CHATBOTARMY** sends the question.

Below the panel, **Prompts sent** shows the exact text typed into each chatbot, the **Failure tracker** records why a chatbot did not answer, and the **Bias ledger** tracks whether a difference repeats across runs.

## 2. The ChatBot Army answer

![The answer panel: the consensus coin with STRONG AGREEMENT, 10% answer spread and 76% positions aligned, the consensus answer with claim-backing tags, the aspect strip, the CONTESTED verdict bar and the key citation](img/ui-tour-2-answer.png)
*The result of a run: the consensus coin, the ChatBot Army answer, the aspect strip, the verdict bar and the key citation.*

Each bot answers, then each bot judges every answer and votes. The panel shows the result:

- **The headline numbers.** **Answer spread** (here 10%) and **positions aligned** (here 76%) are counted from the judges' stance data, not self-reported by any bot.
- **The answer.** The consensus best answer, with a tag after every claim showing which bots back it and how many: **5/5** (unanimous), **2/5** (some), or a dashed **1/5** (a single bot, so check it before leaning on it).
- **The aspect strip.** The question broken into aspects, strongest alignment first. A dot on the line is agreement, just above means a bot didn't cover that aspect, higher means a nuanced difference, and far above means an opposed view. Here everyone agrees on fire risk and heat, while **Battery wear at 100%** has one opposed (red) and one nuanced (amber) dot.
- **The verdict bar.** **CONTESTED** here, because one bot reached a different conclusion: each bot's tile is green for the same conclusion and red for a different one.
- **Key citation** and the **Distinctions, citations, and who wrote this** drawer.

## 3. The consensus coin

![Close-up of the consensus coin: a green core sized by agreement, a rim split into one segment per chatbot, and coloured dots in a bot's wedge for its disagreements](img/ui-tour-3-consensus-coin.png)
*The consensus coin.*

The coin is the one-glance summary. The green core's size is the degree of agreement and its colour the confidence. The rim is split into one wedge per chatbot, and each rim segment's colour shows how many rounds that bot answered (green all, then yellow, orange, red none). Dots inside a bot's wedge are its disagreements: grey for didn't cover, amber for nuance, red for opposed. In this run Grok's wedge holds the red dot.

## 4. Outliers: who broke from the group

![The OUTLIERS panel: Grok reached a different conclusion and opposed the group on battery wear; DeepSeek had a nuanced difference; ChatGPT and Gemini didn't cover the swelling warning](img/ui-tour-4-outliers.png)
*Outliers: every bot that departed from the group, and how.*

For each outlier the panel says whether it reached a different conclusion (and how many judges said so), which aspects it opposed, where it differed only in nuance, and what it didn't cover, with the position it took on the disputed point.

## 5. Spotlight: what's unusual about this run

![The SPOTLIGHT panel: a lone dissenter, a self-vote that the rest of the army independently agreed with, and claims resting on a single bot](img/ui-tour-5-spotlight.png)
*Spotlight: things worth a second look.*

The spotlight flags what a careful reader should check: a lone dissenter (occasionally the only one that is right), self-votes (shown, never counted), and claims in the army answer that rest on a single bot.

## Where to go next

- [How it works](../README.md): the full process, rounds, judging and election.
- [Features](FEATURES.md): every feature and its status.
- [What's new](CHANGELOG.md): release notes.
