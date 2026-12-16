---
doc: features
updated: 2026-12-16
app_version: 0.76.2
---

# ChatBot Army — feature inventory

One section per feature. Headings are stable slugs: new features append new
sections; retired ones keep their heading with `Status: removed`. Each
section is written to be publishable on the portal as-is.

## One question, five chatbots

Status: stable

Type a question once and the army fans it out to ChatGPT, Gemini, Claude,
DeepSeek and Grok — in your own browser, using your own logged-in accounts.
No API keys: the extension drives each chatbot's web page the way you would.

## The three-round process

Status: stable

Round 1: every enlisted bot answers the question in a fresh conversation.
Round 2: each bot reads ALL the named answers, ranks them, and builds its
own best aggregate answer, carrying citations forward. Round 3: the bots
vote on the aggregates in an election (self-votes count — with every judge
voting, one bot's self-preference is diluted). The winning aggregate is the
ChatBot Army answer. Nothing is anonymized: answers are judged under their
authors' names, by design.

## The consensus coin

Status: stable

One glance says how settled the answer is. A full-width coin with a reeded
ridge: the rim is a band of named segments, one per chatbot, colored by how
many rounds it answered (green all / yellow / orange / red none). The
center circle is the consensus — its diameter is the measured strength of
agreement, its color the verdict (green strong / orange contested / blue
diffused). Each bot's points of disagreement appear as dots inside its own
wedge. The one-word state (STRONG AGREEMENT / CONTESTED / DIFFUSED / LOW
OVERLAP) prints beneath.

## Honest metrics: answer spread and positions aligned

Status: stable

No self-reported confidence. ANSWER SPREAD is the mean distance between the
chatbots' positions across every aspect of the answer (0% identical, 100%
diametrically opposed). POSITIONS ALIGNED is the plain share of positions
that agree. Both are counted from the judges' per-bot stance data.

## Citations, checked

Status: stable

Bots are asked to cite sources with URLs. Every cited URL gets a liveness
probe before the final vote, and judges are told which links are dead. Key
citations surface in the answer with chips showing which bots carried them.

## Failure forensics and the status board

Status: stable

Every ask is instrumented: page load, paste, send and reply are timed, and
failures are named precisely (signed out, rate limited, message too long,
send ignored, reply never came, no live data...). The status board shows
each bot's progress per round, live, with per-stage timings on hover.

## Automatic retries

Status: stable

A transient failure (lost submit, timeout, swallowed send) earns one
automatic retry in a fresh chat, in every round. Hard walls — login needed,
rate limit, policy refusal — are reported, not retried.

## Refusal detection and the Refusal Atlas

Status: stable

The army distinguishes a policy refusal ("I won't answer that") from a
capability decline ("I can't browse the web"), and the round-2 judges — who
read the full reply — can overrule false positives. The Refusal Atlas
counts refusals across all saved runs by policy area (elections, medical,
weapons, copyright, ...) per bot, with CSV export: a running map of what
each chatbot will not cover.

## Anomalies by query and the bias ledger

Status: stable

A per-run × per-bot grid shows who agreed, dissented, refused or failed on
every saved question — a column of repeated marks exposes a systematically
anomalous bot. The bias ledger aggregates across runs (dissent rates, lone
dissents, wins), with CSV export for human review.

## Failure patterns

Status: stable

The ledger reads itself: recent-onset breaks ("answered fine before, the
last 3 runs all failed — check its login"), chronic refusers split by
policy vs no-live-data, never-in-consensus outliers, and repeating failure
codes are named automatically, in plain sentences with their numbers.

## Attachments

Status: stable

Drag and drop files, images or folders anywhere on the console — or paste,
or snap a photo with the camera — and every bot receives them with the
question. Caps: 10 files, 8 MB each, 16 MB total; oversized images and
video are shrunk in-browser to fit.

## Prompt refinement and intent

Status: stable

An optional refiner bot reads your question before dispatch and offers a
sharper wording plus alternative readings; auto-refine does the same while
you type (paced, never twice for the same text). The inferred intent.md is
shown, editable, and belongs to one question — a new question starts a
clean intent.

## Self-improving prompts

Status: stable

The prompts ARE editable markdown files (ext/prompts/*.md). Judges report
prompt problems in a prompt_feedback field; accepted complaints are folded
back into the files with a changelog line.

## Hands-free dispatch (Keyboard Maestro)

Status: stable

Drop a .md question file into the "Chatbot Army Requests" folder in Google
Drive and a Keyboard Maestro macro opens the console with the question
loaded and auto-fires the run; processed files are archived. Hands-free
runs skip the refine panel.

## Optional soldiers: Perplexity, Copilot, Mistral

Status: optional

Three more chatbots ship as optional recruits. Their roster chips start
dimmed; one click grants the site permission (a standard Chrome prompt) and
they enlist like any other bot. Kept optional so the extension's store
permissions stay narrow.

## Status window

Status: stable

A small always-on-top window with one row per chatbot, so the army's state
stays visible while the run flips through bot tabs.
