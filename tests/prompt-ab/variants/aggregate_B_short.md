<!--
ChatBot Army · ROUND-2 AGGREGATE PROMPT · A/B VARIANT B ("short")
Axis under test: LENGTH ONLY. Same JSON contract, same field names, same
rules as the current aggregate_prompt.md (variant A) -- every instruction is
kept, just stated once and tersely (~45% of A's length). Anything that wins
or loses here is attributable to wording volume, not to a changed contract.
To run: copy over ext/prompts/aggregate_prompt.md, Reload From Disk.
Kept invariants: names shown (no re-anonymizing), no confidence request,
"Reply with ONLY a single JSON object" phrase, placeholders.
-->
Below are several named AI assistants' answers to one question. Judge them and merge the best of them into one answer.

ORIGINAL QUESTION:
{{QUESTION}}

{{RESPONSES}}

Reply with ONLY a single JSON object -- no preamble, no markdown fences:
{
  "ranking": [{{RANKING_LETTERS}}],
  "final_answer": "",
  "final_answer_sources": [],
  "verdicts": [{"response": "A", "conclusion": "same|different|refused", "reasoning": "same|different"}],
  "divergences": [{"point": "", "level": "conclusion|reasoning", "sides": [{"letters": ["A"], "position": ""}], "cause": "prompt_ambiguity|genuine_contest|model_divergence"}],
  "aspects": [{"aspect": "", "answer": "", "agreement": "unanimous|majority|split", "sources": ["A"], "stances": [{"response": "A", "stance": "agree|nuance|oppose|silent"}]}],
  "distinctions": [{"point": "", "source": "A"}],
  "citations": [{"cite": "", "supports": ""}],
  "prompt_feedback": [],
  "caveats": []
}
Rules:
- ranking: best first, every letter exactly once. Rank higher the answers whose claims carry citations, best of all working URLs. Your own answer may rank first if it is honestly best.
- final_answer: under 1,500 characters. Main points first, each stated concisely, followed by its citation URLs copied verbatim, and tagged with the letters of EVERY response that makes it, e.g. [A] or [B,C].
- final_answer_sources: letters of the responses you drew from.
- verdicts: one per letter. conclusion = does its bottom line match your final_answer (refused = it gave no answer); reasoning = by the same argument?
- divergences: every disagreement. cause: prompt_ambiguity = they read the question differently; genuine_contest = the world has no settled answer; model_divergence = same question and facts, different conclusions.
- aspects: up to 6 most important points, most important first, with a stance for EVERY letter (silent = not addressed; not nuance).
- citations: most important first. prompt_feedback: optional -- how to improve these instructions. caveats: what the user should verify.
- In prose fields name the bots ("Gemini's answer"), never "Response A". Bracket tags stay letters.
- Do NOT report a confidence number. Keep the whole reply under 6,000 characters.
