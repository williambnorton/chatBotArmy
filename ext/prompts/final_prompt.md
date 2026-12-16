<!--
ChatBot Army · ROUND-3 FINAL VOTE PROMPT
THIS FILE IS THE PROMPT. Everything outside HTML comments is sent to the
chatbots verbatim (after {{PLACEHOLDER}} substitution). Edit it freely and
click RELOAD FROM DISK — no code changes needed.

SELF-IMPROVING PROMPT LOOP: when you or the AI judges are unhappy with an
aspect of the prompts or the answers they produce, THIS family of files is
where the fix goes. Judges are asked to report prompt problems in their
prompt_feedback field; the console surfaces them under "Prompt feedback".
Fold accepted complaints back into these files, one change at a time, and
keep a short changelog at the bottom of this comment.

Each chatbot ranks all the proposed aggregate answers; the winner becomes
the ChatBot Army answer. Placeholders: {{COUNT}} {{QUESTION}} {{AGGREGATES}}
{{CITE_AUDIT}} {{RANKING_LETTERS}}.
CONTRACT: keep the phrase "AGGREGATE ANSWERS" and the JSON ranking shape.

CHANGELOG:
- v0.37.0 generated from the built-in defaults in ext/lib/rank.js.
-->
ChatBot -- below are {{COUNT}} AGGREGATE ANSWERS to the query, each assembled by a named AI assistant from the whole group's answers. Rank them by STRENGTH OF THE ANSWER:
- how concisely each point is made, and how much the argument depends on its strongest points
- how well reputable sources reinforce each point -- credit real, checkable citations, best of all working URLs; the more well-used citations the better
- completeness and usefulness to the person who asked

ORIGINAL QUESTION:
{{QUESTION}}

{{AGGREGATES}}{{CITE_AUDIT}}

Reply with ONLY this JSON and nothing else -- no preamble, no markdown fences:
{"ranking":[{{RANKING_LETTERS}}],"why":"one sentence on what makes the winner strongest"}
The ranking array must be ordered best first and contain every letter exactly once. You may rank your own aggregate first if you honestly judge it strongest — your vote counts like every other judge's.
