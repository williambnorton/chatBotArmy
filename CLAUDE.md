# ChatBot Army — working practices for Claude

## Ship ritual (every change)
Work is DONE only when all of these have happened, in order:

1. **Tests green.** `node tests/unit-rank.mjs` passes (0 failed), and for any
   change touching background.js / content.js / console UI, the e2e battery
   passes: `tests/e2e-dispersion.mjs`, one scenario per process
   (`ONLY=nuclear`, `ONLY=election`, `ONLY=abortion`) — see Test infra below.
2. **Version bumped** in `ext/manifest.json` (semver-ish: fixes = patch,
   features = minor).
3. **BUGS.md changelog entry** — what changed, why, and the verification
   evidence (test counts, eval correlations).
4. **Docs updated — the portal reads them.** A dedicated website thread
   keeps the portal in sync from `docs/` (contract: `docs/PORTAL-GUIDE.md`).
   For every user-visible change, in the same commit:
   - `docs/CHANGELOG.md`: add a user-facing entry (plain words, no test
     evidence — that stays in BUGS.md).
   - `docs/FEATURES.md`: add a section for a new feature (stable heading,
     `Status:` line), update the section a change alters, mark removals
     `Status: removed` — never delete or reword a heading.
   - Bump `updated:` and `app_version:` in the front-matter of every
     docs/ file touched; README.md when the process or visuals changed.
   Internal-only changes (refactors, test infra) skip docs but still get
   a BUGS.md line.
5. **Commit** with a message of the form `vX.Y.Z: one-line summary` and a
   short body listing the changes. Commit ONLY when the tree builds and the
   tests above are green — never commit red.
6. **Push to GitHub** (`origin` = https://github.com/williambnorton/chatBotArmy.git).
   Claude's sandbox has no GitHub credentials: ATTEMPT the push; when it
   fails with an auth error, say so and hand off — Bill pushes from the Mac
   (`git push` in Terminal or GitHub Desktop). Never store or ask for a
   token in chat; if Bill wants Claude to push directly he will provide
   credentials to the environment himself.
   Hand-off push commands MUST include, before `git push`:
   `git config http.postBuffer 157286400`
   (Bill's macOS git returns HTTP 400 on packs over ~1 MB — screenshots and
   images trip it; the line is harmless when already set. Drop it only once
   Bill confirms he has run `git config --global http.postBuffer 157286400`.)

## Test infra (Linux sandbox)
- Playwright lives in `~/pwtest`; run with `LD_LIBRARY_PATH=~/lib xvfb-run -a`.
  Missing browser libs (libatk, libatk-bridge, libatspi, libXdamage) are
  extracted from ubuntu-ports debs into `~/lib` (the sandbox is arm64 and
  gets rebuilt occasionally — re-extract when launch complains).
- e2e needs `ln -sfn ~/pwtest/node_modules <repo>/node_modules` while running;
  REMOVE the symlink afterwards (`rm -f node_modules`) so it never gets
  committed. `~4GB` RAM: run ONE scenario per process or the OOM killer eats
  the run. Never `pkill` with a pattern that appears in your own command line.
- Mock hostile modes (mocks/mock.html): `hostile=1` churn, `hostile=2` dead
  send button, `dialog=1` blocking nag, `think=ms` reasoning phase,
  `altcomposer=1` renamed composer, `failonce=1` first-load send swallowed.

## Design contracts (do not regress)
- Prompts live in `ext/prompts/*.md` — the files ARE the prompts; fold
  accepted prompt_feedback into them with a changelog line, and keep the
  built-in defaults in `ext/lib/rank.js` in sync.
- No obfuscation: answers are named; round-3 election counts self-votes
  (dilution is the defense). Every run = one fresh conversation per bot;
  rounds 2/3 continue in it.
- The consensus coin, spread/aligned metric pair, anomaly table, failure
  patterns, and refusal atlas are specified in README.md and BUGS.md — read
  the relevant entry before changing them.
