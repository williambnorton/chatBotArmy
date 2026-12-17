---
doc: portal-guide
updated: 2026-12-16
app_version: 0.76.2
audience: the website Claude thread
---

# How to build and refresh the ChatBot Army portal from this repo

This file is the CONTRACT between the code repo and the website. A dedicated
Claude thread maintains the portal; everything it needs is in `docs/`, kept
current by the development thread as part of the ship ritual (see CLAUDE.md).
If you are that website thread: read this file first, then the files below,
and treat them as the single source of truth — never scrape the source code
for facts that these files state.

## What to read, in order

1. `ext/manifest.json` → `version` — the released version. If the portal
   already shows this version, nothing changed; stop.
2. `docs/FEATURES.md` — the user-facing feature inventory. One `##` section
   per feature, headings are STABLE SLUGS (never reworded, only added or
   marked Removed) so portal pages can anchor to them.
3. `docs/CHANGELOG.md` — user-facing release notes, newest first, one `##`
   per version. Portal "What's new" comes from here verbatim.
4. `docs/WALKTHROUGH.md` — one real run in five captioned screenshots
   (`docs/img/walkthrough-*.png`). This is the "See it work" page; captions
   publish as-is, alt text is provided on every image.
5. `README.md` — the long-form explanation of the process (three rounds,
   judging, election) and the design specs for the visuals. Use it for the
   "How it works" page.
6. `vision.md` — roadmap/philosophy, for an "About / Vision" page.
7. `docs/UI-TOUR.md` — the console panel by panel (dispatch, answer, consensus
   coin, outliers, spotlight) on a scripted demo run, images
   `docs/img/ui-tour-*.png`. Use it under "See it work" after the walkthrough.

`BUGS.md` is the DEVELOPER log (forensics, eval numbers, test evidence). Do
not publish it; cite it only if a changelog entry explicitly points there.

## Conventions you can rely on

- Every file in `docs/` starts with YAML front-matter: `updated` (date) and
  `app_version` (the manifest version it describes). A portal rebuild is
  warranted whenever `app_version` here is newer than the published one.
- Feature sections in FEATURES.md carry a `Status:` line — `stable`,
  `beta`, `optional` (user must grant/enable), or `removed`.
- Screenshots, when present, live in `docs/img/` and are referenced
  relatively from FEATURES.md. Alt text is always provided.
- Terminology is fixed: "ChatBot Army answer" (the product of a run),
  "the consensus coin" (the stamp), "answer spread / positions aligned"
  (the metric pair), "Refusal Atlas", "Anomalies by query", "soldiers"
  (the enlisted chatbots). Use these words; do not invent synonyms.

## What the portal should never claim

- No self-reported confidence numbers: every metric shown is MEASURED
  (counted from judges' stance data). Present it that way.
- Do not promise bots that are `Status: optional` work out of the box —
  they require a one-click site permission grant.
- Do not describe the extension as using any API: it drives the chatbots'
  own web UIs in the user's logged-in browser, by design.
