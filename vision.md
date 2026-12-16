# ChatBot Army — Vision

*Bill Norton, 2 Nov 2026. This file is the authority on WHAT the extension is for. README.md says how it is built, BUGS.md what is broken, PROJECT-NOTES.md how we got here.*

One question goes to every chatbot you are signed into; they answer, cross-review and vote; you get the ChatBot Army answer — and, at one glance, how much they agreed. The software is **layered**: each layer stands on its own and is useful before the next exists.

## The layers

**1. Fan-out.** Send the same prompt — and the same attachments — to all the chatbots and bring their results back side by side. Nothing clever; just reliable.

**2. Who answers, who declines, and why.** Which prompts get answered and which get declined, by which bots, and the reason they give (policy, capability, rate limit, sign-in). Refusals are data, not noise.

**3. Where the answers agree and where they don't.** Which answers align, where there is disagreement, and which *parts* of an answer differ from the others — down to the claim, not just the verdict.

**4. The consensus glyph.** One graphic, a visual icon, that shows at a glance the degree of consensus among the chatbots: the Green Circle of Certainty, sized by agreement and coloured by confidence, with the Dust of Dissent around it when they scatter.

**5. Intent.** An `intent.md` built from the prompt and what the chatbots remember about the user, kept up to date as the prompt evolves. The UI shows the original prompt struck through, with the suggested prompt(s) beneath it as selectable alternatives — pick one and it becomes the prompt.

**6. Eye candy.** A tool that is fun to use — dynamic and responsive. Never leave the user wondering what the code is doing behind the scenes: show the updates as they happen, so the user always knows *something is happening* and what it is.

## Standing rules

- Never send the same query twice to any chatbot, and pace every background ask: one bot, one ask in flight, a gap between asks. Being banned from a chatbot for "non-human" traffic would end the project.
- Background asks never steal the user's focus: they run in the bot's tab without switching to it.
- One-line status, not a scrolling log. Text labels, not icons, for the dimensions of disagreement.
- Prompts to the bots live in `ext/prompts/*.md`, editable without code changes.

## Feature: auto-refine on a typing pause (v0.65)

After a 5-second break in typing, the current prompt (the *prompt aggregate*: text plus any selected suggestions) goes to the default refiner chatbot — pick a fast-responding one — asking for quick adjustments to the prompt and a guess at the user's intent. The reply updates `intent.md` and replaces the prompt as in layer 5: original struck through, alternatives beneath, selectable. The question box turns yellow while the bot is reading (layer 6).

Implemented as: the "Auto-refine" toggle and "Refiner" picker in the Dispatch row; the suggestion panel under the question box; the Intent box under Dispatch (editable, persisted, sent back with the next ask). It reuses the "Refine first" ask (`prompts/refine_prompt.md`), which now takes the current intent in and returns `intent_md`. Paced: 20 s minimum between asks, one in flight, never the same text twice, and never while a run is live.

## Feature: idea navigation (v0.75)

Like predicting the next word, but one level up: when the refiner reads a prompt it predicts the next ideas the user is likely to have, and beyond each idea the intent that would bring them there. The analysis panel under the question box shows what the refiner thinks the user wants, how clear the prompt is, more targeted prompts for each direction, up to three clarifying questions with answer chips, and the idea tree. Picking an idea or an intent makes it the prompt (an intent also becomes intent.md's Goal) and the analysis runs again from there, so the user walks the information tree; Back steps up a level. A local clarity check runs instantly as the user types and is handed to the refiner. The exact prompt handed to the refiner is shown with its analysis.

## Not yet

- Layer 5's "chatbot memory" input: intent.md is currently inferred from the prompt and the previous intent only; feeding in what each bot remembers about the user is open.
- The prompt wheel / orbit UI (v0.5x–v0.63) was removed in v0.64 to start the suggestion UI over from this vision; its code is kept in `_removed-wheel/` and `ext-backup-0.63.0-with-wheel/`.
