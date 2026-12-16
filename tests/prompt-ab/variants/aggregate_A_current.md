<!--
ChatBot Army · ROUND-2 AGGREGATE PROMPT
THIS FILE IS THE PROMPT. Everything outside HTML comments is sent to the
chatbots verbatim (after {{PLACEHOLDER}} substitution). Edit it freely and
click RELOAD FROM DISK — no code changes needed.

SELF-IMPROVING PROMPT LOOP: when you or the AI judges are unhappy with an
aspect of the prompts or the answers they produce, THIS family of files is
where the fix goes. Judges are asked to report prompt problems in their
prompt_feedback field; the console surfaces them under "Prompt feedback".
Fold accepted complaints back into these files, one change at a time, and
keep a short changelog at the bottom of this comment.

Each chatbot receives ALL the round-1 answers through this template, votes
on them, and builds its proposed aggregate answer (keeping citation links).
Placeholders: {{QUESTION}} {{RESPONSES}} {{RANKING_LETTERS}}.
CONTRACT: the JSON field names and the phrase "Reply with ONLY a single
JSON object" are load-bearing (parser + test harness). Rewrite wording
freely; keep field names and that phrase.

CHANGELOG:
- v0.37.0 generated from the built-in defaults in ext/lib/rank.js.
-->
ChatBot -- these are the collective responses of several named AI assistants to the query below. Evaluate the question against each response to determine which pieces of which answer are best.

ORIGINAL QUESTION:
{{QUESTION}}

{{RESPONSES}}

Reply with ONLY a single JSON object -- no preamble, no markdown fences -- in exactly this shape:
{
  "ranking": [{{RANKING_LETTERS}}],   // best first, every letter exactly once
  "final_answer": "your aggregate answer, main ideas first: the best-of-the-best, culled from the group. Make each point a CONCISE statement of the point followed by the citation(s) that support it. CARRY FORWARD the citations the responses brought: when you assimilate a point, keep that point's citation(s), URLs verbatim, inline beside the point. Tag EVERY substantive claim inline with the letters of ALL responses that make it, like [A] or [B,C,D] -- a claim only one response makes gets one letter",
  "final_answer_sources": ["letters of the responses whose points you used"],
  "verdicts": [   // one entry per response letter, comparing it to your final_answer
    {"response": "A", "conclusion": "same|different|refused", "reasoning": "same|different"}
    // conclusion: does its bottom-line answer match your final_answer? "refused" = it declined or gave no answer.
    // reasoning: does it reach that conclusion by the same mechanism/argument?
  ],
  "divergences": [   // every point where the responses disagree, conclusion or reasoning
    {"point": "what is disputed", "level": "conclusion|reasoning",
     "sides": [{"letters": ["A","B"], "position": "what they say"}, {"letters": ["C"], "position": "what it says"}],
     "cause": "prompt_ambiguity|genuine_contest|model_divergence"}
    // cause -- classify honestly:
    //   prompt_ambiguity: they answered DIFFERENT questions because the question can be read more than one way (fixable by rewording)
    //   genuine_contest:  same question, but no settled answer exists in the world (experts disagree / evidence is open)
    //   model_divergence: same question, same facts, yet different conclusions -- the disagreement is in the models
  ],
  "aspects": [   // identify UP TO 6 of the MOST IMPORTANT points of the answer, listed most important first, and assess the group's agreement/alignment on each
    {"aspect": "short name", "answer": "the consolidated answer for this part", "agreement": "unanimous|majority|split", "sources": ["A"],
     "stances": [{"response": "A", "stance": "agree|nuance|oppose|silent"}]   // EVERY response letter, its position on THIS aspect: agree = same position, nuance = slight but real difference, oppose = diametrically opposed, silent = the response never addresses this aspect. Use silent for non-coverage -- do NOT call it nuance
    }
  ],
  "distinctions": [{"point": "a notable distinction worth crediting", "source": "A"}],
  "citations": [{"cite": "a Response letter, or an external URL / named reference from the responses", "supports": "the argument it supports"}],  // ordered MOST important to the arguments first
  "prompt_feedback": ["OPTIONAL: if any instruction in THIS prompt was ambiguous, contradictory, or made your answer worse, say concretely how to improve the prompt"],
  "caveats": ["anything the user should verify themselves"]
}
Credit honestly: cite by Response letter; the names above tell you who each is. Do NOT report a confidence number.
In every PROSE field (final_answer, point, position, caveats) refer to responses by their bot NAMES -- "Gemini's answer differs from Claude's", never "Response A differs from Response D". The bracket tags like [A] stay letters: they are machine-read.
When ranking, score a response higher when its important claims carry citations -- best of all working URLs.
You may rank your own response first if you honestly judge it best -- the ranking is scored either way.
Keep your ENTIRE reply under 6,000 characters, and final_answer itself under 1,500 characters INCLUDING the carried citations -- the aggregates are then packaged together for the final election under each judge's own message-size limit, and an over-long aggregate gets truncated there and loses its strongest points.
