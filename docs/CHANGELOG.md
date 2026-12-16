---
doc: changelog
updated: 2026-12-16
app_version: 0.76.2
---

# ChatBot Army — release notes (user-facing)

Newest first, one section per version the portal should announce. Written
for users; the developer log with test evidence lives in BUGS.md.

## 0.76.2 — 2026-12-16

- Reloading the extension no longer fills the error log: a stale status
  window now notices, stops, and asks to be closed.

## 0.76.0 — 2026-12-14

- More bots answer: transient failures (lost sends, timeouts) get one
  automatic retry in a fresh chat, in all three rounds. Two long-standing
  bugs that silently cost answers were fixed along the way.
- New: the Refusal Atlas — a running count of what each chatbot refuses to
  cover, by policy area, with CSV export.
- Perplexity, Copilot and Mistral return as optional soldiers: one click
  grants their site and they join the roster.

## 0.75.x — 2026-12

- The CHATBOTARMY button now works while the prompt-improvement panel is
  open (it sends the refined text); hands-free runs skip the panel.
- intent.md now belongs to one question: a new question starts clean.

## 0.49–0.50 — 2026-10

- Failure patterns: the ledger names what a human would spot — a bot that
  recently stopped answering, chronic refusers (policy vs no-live-data),
  never-in-consensus outliers.
- Policy refusals and "I can't browse" declines are told apart; judges can
  overrule false refusal flags.
- Reasoning models that think for minutes are no longer cut off; composer
  discovery survives site redesigns; real login walls are named as such.
- Honest metric pair (answer spread / positions aligned) replaced the old
  "confidence" number. Per-stage timing stats on every answer.

## 0.43–0.48 — 2026-09 to 10

- The consensus coin replaced earlier stamp designs.
- Anomalies-by-query grid and automatic dialog dismissal.
- Keyboard Maestro hands-free dispatch; attachments with camera capture;
  staged delivery for oversized election packets.
