<!--
ChatBot Army · ROUND-1 QUERY ADD-IN
THIS FILE IS THE PROMPT. Everything outside HTML comments is sent to the
chatbots verbatim (after {{PLACEHOLDER}} substitution). Edit it freely and
click RELOAD FROM DISK — no code changes needed.

SELF-IMPROVING PROMPT LOOP: when you or the AI judges are unhappy with an
aspect of the prompts or the answers they produce, THIS family of files is
where the fix goes. Judges are asked to report prompt problems in their
prompt_feedback field; the console surfaces them under "Prompt feedback".
Fold accepted complaints back into these files, one change at a time, and
keep a short changelog at the bottom of this comment.

This text is appended to the user's question before it goes to every
chatbot. Keep it compact — it rides on every query. No placeholders here.

CHANGELOG:
- v0.37.0 generated from the built-in defaults in ext/lib/rank.js.
- v0.48.1 cap raised 1000 → 1500 chars (accepted prompt_feedback from Claude:
  the 1000-char cap conflicted with the citation-with-URL requirement; URLs
  alone can eat 300+ chars). Packet math still fits: 5 × 1500 + template < 10000.
- v0.69.0 cap raised 1500 → 5000 chars (Bill: 1500 incl. citations is extremely
  tight) plus a self-written ARMY SUMMARY (≤700 chars). A judge whose composer
  cannot hold the full answers gets the summaries instead of truncated text
  (rank.js splitSummary / buildSynthesis). The marker line "ARMY SUMMARY:" is
  load-bearing. Summary math: 5 × 700 + template fits the 10000 floor.
-->
Include citations for the important aspects of your answer, naming your source for each. Include the source URL wherever you can — answers whose claims carry working URLs earn bonus points when the answers are judged against each other. Keep the answer to AT MOST 5000 characters INCLUDING the citations; spend the room on substance first, citations second. Then END your reply with a line reading exactly ARMY SUMMARY: followed by a summary of your own answer in AT MOST 700 characters — your conclusion, the reasons that carry it, and the one or two most important source URLs. The answers are then packaged together and judged side by side; a judge whose message-size limit cannot hold every full answer is shown your summary INSTEAD of your answer, so the summary must stand on its own.
