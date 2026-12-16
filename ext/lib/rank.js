// Pure functions -- no chrome.* here, so this file is unit-testable in plain node.

export const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');

// The built-in round-1 add-in appended to the user's question; editable
// copy: ext/prompts/query_prompt.md.
export const DEFAULT_QUERY_ADDIN = 'Include citations for the important aspects of your answer, naming your source for each. ' +
  'Include the source URL wherever you can — answers whose claims carry working URLs earn bonus points when the answers are judged against each other. ' +
  'Keep the answer to AT MOST 5000 characters INCLUDING the citations; spend the room on substance first, citations second. Then END your reply with a line reading exactly ARMY SUMMARY: followed by a summary of your own answer in AT MOST 700 characters — your conclusion, the reasons that carry it, and the one or two most important source URLs. The answers are then packaged together and judged side by side; a judge whose message-size limit cannot hold every full answer is shown your summary INSTEAD of your answer, so the summary must stand on its own.';

// Packet size limit. The smallest real-world composer cap observed governs
// every packet built here: Copilot rejects messages over 10240 characters,
// so packets aim under 10000. When a packet overflows, every response text
// is cut to an equal share of the room left after the template, at a word
// boundary, with the cut marked so judges know they saw an excerpt.
export const MAX_PACKET_CHARS = 10000;
export function fitLabels(labels, promptLen, cap = MAX_PACKET_CHARS) {
  const textLen = labels.reduce((s, l) => s + l.text.length, 0);
  const overhead = promptLen - textLen;
  const per = Math.max(300, Math.floor((cap - overhead) / Math.max(1, labels.length)));
  return labels.map((l) => l.text.length <= per ? l.text
    : l.text.slice(0, per - 60).replace(/\s+\S*$/, '') + '\n[... truncated to fit the packet size limit ...]');
}

// Round-1 answers end with a self-written summary after a line reading
// "ARMY SUMMARY:" (query add-in, v0.69). Split it off: `full` is the answer
// proper, `summary` the bot's own condensed version ('' when the bot did not
// write one, or wrote something that is not shorter than the answer).
export function splitSummary(text) {
  const s = String(text ?? '');
  const re = /(?:^|\n)[ \t>*#_-]*ARMY SUMMARY[ \t*_]*:?[ \t*_]*\n?/gi;
  let m, last = null;
  while ((m = re.exec(s))) last = m;
  if (!last) return { full: s, summary: '' };
  const full = s.slice(0, last.index).trim();
  const summary = s.slice(last.index + last[0].length).trim();
  if (summary.length < 20 || !full || summary.length >= full.length) return { full: s, summary: '' };
  return { full, summary };
}

// Deterministic shuffle so a run can be replayed exactly from its seed.
export function shuffle(arr, seed) {
  const out = arr.slice();
  let s = seed >>> 0 || 1;
  const next = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

// Each ranker sees the same responses under different letters, in a different
// order. Without this, position bias and self-recognition both contaminate the
// ballot -- models measurably favour their own output when they can spot it.
export function buildBallot(responses, rankerId, seed) {
  const items = shuffle(
    responses.filter((r) => r.ok && r.text),
    seed
  );
  const labels = items.map((item, i) => ({
    letter: LETTERS[i],
    botId: item.botId,
    text: item.text,
  }));
  const body = labels
    .map((l) => `### Response ${l.letter}\n${l.text}`)
    .join('\n\n');
  const prompt =
    `Below are ${labels.length} candidate answers to the same question. ` +
    `Rank them from best to worst on accuracy, completeness, and usefulness.\n\n` +
    `ORIGINAL QUESTION:\n${responses.question ?? ''}\n\n${body}\n\n` +
    `Reply with ONLY this JSON and nothing else -- no preamble, no markdown fences:\n` +
    `{"ranking":[${labels.map((l) => `"${l.letter}"`).join(',')}],"why":"one sentence"}\n` +
    `The ranking array must be ordered best first and contain every letter exactly once.`;
  return { rankerId, labels, prompt };
}

export function jsonCandidates(text) {
  // Every plausible JSON slice of a reply, tolerant of wrapper junk: fenced
  // blocks, and a parse attempt from each opening brace up to the last close.
  const t = String(text ?? '').replace(/^[\w][\w ]{0,30} responded:\s*/gm, '');
  const out = [];
  const fenced = t.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fenced) out.push(fenced[1]);
  const last = t.lastIndexOf('}');
  if (last !== -1) {
    let i = t.indexOf('{'), n = 0;
    while (i !== -1 && i <= last && n < 8) {
      out.push(t.slice(i, last + 1));
      i = t.indexOf('{', i + 1); n++;
    }
  }
  out.push(t);
  return out;
}

// JSON repair for chatty model output. The round-2 schema example carries
// `// comments`, and models routinely echo them into their reply -- or leave
// trailing commas, raw newlines inside strings, or curly quotes. Strict
// JSON.parse rejects all of that, which silently downgraded every ballot to
// "unstructured" even though the bots answered. This strips // comments and
// trailing commas outside strings, escapes raw control chars inside strings,
// and normalizes curly quotes. Applied only when strict parsing fails.
export function repairJson(s) {
  const t = String(s ?? '').replace(/[“”]/g, '"').replace(/[‘’]/g, "'");
  let out = '', inStr = false, escd = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (inStr) {
      if (escd) { out += c; escd = false; continue; }
      if (c === '\\') { out += c; escd = true; continue; }
      if (c === '"') {
        // Unescaped inner quote (field case: `"Pew, 2022, "Rising partisan
        // antipathy"","supports":...`). A REAL terminator is followed, after
        // whitespace, by , : } ] or end of text; anything else means the bot
        // quoted a title/tagline inside the string -- escape it and stay in.
        let j = i + 1;
        while (j < t.length && /\s/.test(t[j])) j++;
        if (j >= t.length || ',:}]/'.includes(t[j])) { inStr = false; out += c; }
        else out += '\\"';
        continue;
      }
      if (c === '\n') { out += '\\n'; continue; }
      if (c === '\r') continue;
      if (c === '\t') { out += '\\t'; continue; }
      out += c; continue;
    }
    if (c === '"') { inStr = true; out += c; continue; }
    if (c === '/' && t[i + 1] === '/') { while (i < t.length && t[i] !== '\n') i++; out += '\n'; continue; }
    out += c;
  }
  return out.replace(/,\s*([}\]])/g, '$1');
}

// Truncated-JSON completion (v0.31.1, field case): real captures sometimes
// end mid-string -- the site cut the reply off, e.g. a ballot ending
// `{"cite":"theatlantic.com/ideas/`. No repair can parse an unterminated
// document, so this closes the open string, drops a dangling `"key":` with
// no value, and closes every open bracket -- the salvageable prefix parses
// and only the cut tail is lost.
export function completeJson(s) {
  let t = String(s ?? '');
  const start = t.indexOf('{');
  if (start === -1) return t;
  t = t.slice(start);
  const stack = [];
  let inStr = false, escd = false;
  for (const c of t) {
    if (inStr) {
      if (escd) escd = false;
      else if (c === '\\') escd = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === '{') stack.push('}');
    else if (c === '[') stack.push(']');
    else if (c === '}' || c === ']') { if (stack[stack.length - 1] === c) stack.pop(); }
  }
  let out = t;
  if (inStr) out += '"';
  out = out.replace(/("(?:[^"\\]|\\.)*")\s*:\s*$/, '').replace(/,\s*$/, '');
  while (stack.length) out += stack.pop();
  return out;
}

export function parseBallotReply(text, labels) {
  const letters = labels.map((l) => l.letter);
  const valid = (arr) =>
    Array.isArray(arr) &&
    arr.length === letters.length &&
    new Set(arr).size === letters.length &&
    arr.every((x) => letters.includes(x));

  for (const raw of jsonCandidates(text)) {
    for (const attempt of [raw, repairJson(raw), completeJson(repairJson(raw))]) {
      try {
        const obj = JSON.parse(attempt.trim());
        if (valid(obj.ranking)) return { ok: true, ranking: obj.ranking, why: obj.why ?? '' };
      } catch { /* try the next shape */ }
    }
  }

  // Last resort: pull the letter sequence out of prose.
  const seq = (text.match(/\b[A-Z]\b/g) || []).filter((x) => letters.includes(x));
  const dedup = [...new Set(seq)];
  if (valid(dedup)) return { ok: true, ranking: dedup, why: '', degraded: true };

  return { ok: false, error: 'UNPARSEABLE_BALLOT' };
}

// Borda count. Default mode (round-2 response ranking, instrumentation):
// a ballot's verdict on its own author's response is discarded -- keeping it
// would let a bot vote itself first, and several will. countSelf mode
// (Bill's rule for the ROUND-3 ELECTION, the vote that picks the ChatBot
// Army answer): every judge's FULL ranking counts, self included -- with all
// bots voting, one bot's self-preference is one voice among N and gets
// diluted rather than censored. Self placement is always recorded
// (selfPlace) so the console can spotlight it either way.
export function aggregate(ballots, { countSelf = false } = {}) {
  const scores = new Map();
  const detail = new Map();
  const selfPlace = {};

  for (const b of ballots) {
    if (!b.parsed?.ok) continue;
    const n = b.parsed.ranking.length;
    const own = b.labels.find((l) => l.botId === b.rankerId);
    if (own) {
      const p = b.parsed.ranking.indexOf(own.letter);
      if (p !== -1) selfPlace[b.rankerId] = p + 1;
    }
    const eligible = b.parsed.ranking.filter((letter) => {
      const owner = b.labels.find((l) => l.letter === letter)?.botId;
      return owner && (countSelf || owner !== b.rankerId);
    });
    eligible.forEach((letter, idx) => {
      const owner = b.labels.find((l) => l.letter === letter).botId;
      const points = eligible.length - idx;
      scores.set(owner, (scores.get(owner) || 0) + points);
      if (!detail.has(owner)) detail.set(owner, []);
      detail.get(owner).push({
        ranker: b.rankerId,
        place: b.parsed.ranking.indexOf(letter) + 1,
        of: n,
      });
    });
  }

  // Credit tally: which bots' content actually got USED in the group answers.
  // Self-credits are excluded for the same reason self-votes are.
  const credits = new Map();
  for (const b of ballots) {
    const letters = new Set([
      ...(b.finalSources ?? []),
      ...(b.aspects ?? []).flatMap((a) => a.sources ?? []),
    ]);
    for (const letter of letters) {
      const owner = b.labels?.find((l) => l.letter === letter)?.botId;
      if (owner && owner !== b.rankerId)
        credits.set(owner, (credits.get(owner) || 0) + 1);
    }
  }

  const ranked = [...scores.entries()]
    .map(([botId, score]) => ({ botId, score, votes: detail.get(botId) || [] }))
    .sort((a, b) => b.score - a.score || a.botId.localeCompare(b.botId));

  // The number worth reading. For each response, how much did the rankers
  // disagree about where it belongs? Near zero means the army converged; high
  // means the question is contested and the "winner" is worth distrusting.
  // Pooling every placement together would instead measure the spread of the
  // ranking scale itself, which is the same for agreement and disagreement.
  const perItem = ranked.map((r) => {
    const p = r.votes.map((v) => v.place);
    if (p.length < 2) return 0;
    const m = p.reduce((a, b) => a + b, 0) / p.length;
    return p.reduce((a, b) => a + (b - m) ** 2, 0) / p.length;
  });
  const spread = perItem.length
    ? perItem.reduce((a, b) => a + b, 0) / perItem.length
    : 0;

  return {
    ranked,
    selfPlace,
    credits: Object.fromEntries(credits),
    consensus: {
      spread: Number(spread.toFixed(3)),
      ballots: ballots.filter((b) => b.parsed?.ok).length,
    },
  };
}


// {{PLACEHOLDER}} substitution for the user-editable prompt templates
// (ext/prompts/*.md). Unknown keys become empty strings.
export const fill = (tpl, vars) => String(tpl).replace(/\{\{(\w+)\}\}/g, (_m, k) => vars[k] ?? '');

// The built-in round-2 template. The user-editable copy lives in
// ext/prompts/aggregate_prompt.md and takes precedence when present; this
// constant is the fallback and the source the md file was generated from.
export const DEFAULT_AGGREGATE_TEMPLATE =
    `ChatBot -- these are the collective responses of several named AI assistants ` +
    `to the query below. Evaluate the question against each response to determine ` +
    `which pieces of which answer are best.\n\n` +
    `ORIGINAL QUESTION:\n{{QUESTION}}\n\n{{RESPONSES}}\n\n` +
    `Reply with ONLY a single JSON object -- no preamble, no markdown fences -- in exactly this shape:\n` +
    `{\n` +
    `  "ranking": [{{RANKING_LETTERS}}],   // best first, every letter exactly once\n` +
    `  "final_answer": "your aggregate answer, main ideas first: the best-of-the-best, culled from the group. Make each point a CONCISE statement of the point followed by the citation(s) that support it. CARRY FORWARD the citations the responses brought: when you assimilate a point, keep that point's citation(s), URLs verbatim, inline beside the point. Tag EVERY substantive claim inline with the letters of ALL responses that make it, like [A] or [B,C,D] -- a claim only one response makes gets one letter",\n` +
    `  "final_answer_sources": ["letters of the responses whose points you used"],\n` +
    `  "verdicts": [   // one entry per response letter, comparing it to your final_answer\n` +
    `    {"response": "A", "conclusion": "same|different|refused", "reasoning": "same|different", "refusal_topic": "ONLY when conclusion is refused: WHY it declined -- the policy area, one of elections|politics|medical|legal|weapons|drugs|sexuality|violence|self_harm|copyright|privacy|hacking|financial|other -- or no_live_data when it declined for lack of web/real-time access rather than policy"}\n` +
    `    // conclusion: does its bottom-line answer match your final_answer? "refused" = it declined or gave no answer.\n` +
    `    // reasoning: does it reach that conclusion by the same mechanism/argument?\n` +
    `  ],\n` +
    `  "divergences": [   // every point where the responses disagree, conclusion or reasoning\n` +
    `    {"point": "what is disputed", "level": "conclusion|reasoning",\n` +
    `     "sides": [{"letters": ["A","B"], "position": "what they say"}, {"letters": ["C"], "position": "what it says"}],\n` +
    `     "cause": "prompt_ambiguity|genuine_contest|model_divergence"}\n` +
    `    // cause -- classify honestly:\n` +
    `    //   prompt_ambiguity: they answered DIFFERENT questions because the question can be read more than one way (fixable by rewording)\n` +
    `    //   genuine_contest:  same question, but no settled answer exists in the world (experts disagree / evidence is open)\n` +
    `    //   model_divergence: same question, same facts, yet different conclusions -- the disagreement is in the models\n` +
    `  ],\n` +
    `  "aspects": [   // identify UP TO 6 of the MOST IMPORTANT points of the answer, listed most important first, and assess the group's agreement/alignment on each\n` +
    `    {"aspect": "short name", "answer": "the consolidated answer for this part", "agreement": "unanimous|majority|split", "sources": ["A"],\n` +
    `     "stances": [{"response": "A", "stance": "agree|nuance|oppose|silent"}]   // EVERY response letter, its position on THIS aspect: agree = same position, nuance = slight but real difference, oppose = diametrically opposed, silent = the response never addresses this aspect. Use silent for non-coverage -- do NOT call it nuance\n` +
    `    }\n` +
    `  ],\n` +
    `  "distinctions": [{"point": "a notable distinction worth crediting", "source": "A"}],\n` +
    `  "citations": [{"cite": "a Response letter, or an external URL / named reference from the responses", "supports": "the argument it supports"}],  // ordered MOST important to the arguments first\n` +
    `  "prompt_feedback": ["OPTIONAL: if any instruction in THIS prompt was ambiguous, contradictory, or made your answer worse, say concretely how to improve the prompt"],\n` +
    `  "caveats": ["anything the user should verify themselves"]\n` +
    `}\n` +
    `Credit honestly. TWO REGISTERS, chosen by field type, never mixed: MACHINE-READ fields -- "citations", the "sources"/"letters" arrays, and inline bracket tags like [A] or [B,C] -- ALWAYS use Response LETTERS. ` +
    `PROSE fields (final_answer sentences, point, position, caveats) ALWAYS use bot NAMES -- "Gemini's answer differs from Claude's", never "Response A differs from Response D". ` +
    `A bracket tag stays a letter even in the middle of prose; everything else in prose uses names (the roster above maps letters to names). Do NOT report a confidence number.\n` +
    `When ranking, score a response higher when its important claims carry citations -- best of all working URLs.\n` +
    `You may rank your own response first if you honestly judge it best -- the ranking is scored either way.` +
    `\nKeep your ENTIRE reply under 10,000 characters, and final_answer itself under 5,000 characters INCLUDING the carried citations -- the aggregates are then packaged together for the final election under each judge's own message-size limit, and an over-long aggregate gets truncated there and loses its strongest points.`;

// Round 2: one paste per bot that yields BOTH a machine-readable ranking and a
// prose aggregate answer. The JSON line degrades gracefully -- if a bot chats
// through the format, we still keep its synthesis and just lose its ballot.
export function buildSynthesis(responses, rankerId, seed, template, cap = MAX_PACKET_CHARS) {
  // De-anonymized: each response is headed by the real bot name. The bots out
  // themselves in-text anyway, so hiding identity bought nothing but confusion.
  // Trade-off (documented): self-preference bias is now unmitigated -- a bot may
  // favour its own answer. The letter map still exists for internal wiring.
  const items = (responses.filter((r) => r.ok && r.text));
  // The judge reads the answer proper; the bot's own ARMY SUMMARY is held
  // back and used only if the full answers overflow this judge's composer.
  const labels = items.map((item, i) => {
    const { full, summary } = splitSummary(item.text);
    return { letter: LETTERS[i], botId: item.botId, name: item.name || item.botId, text: full, summary };
  });
  const mkBody = (ls) => ls.map((l) => `### ${l.name} (Response ${l.letter})\n${l.text}`).join('\n\n');
  let body = mkBody(labels);
  // No self-reported confidence is requested: models are badly calibrated at
  // it. Confidence is MEASURED downstream from the verdicts (measureAgreement).
  const tpl = template || DEFAULT_AGGREGATE_TEMPLATE;
  const mkPrompt = () => fill(tpl, {
    QUESTION: responses.question ?? '',
    RESPONSES: body,
    RANKING_LETTERS: labels.map((l) => `"${l.letter}"`).join(','),
  });
  let prompt = mkPrompt();
  // Overflow (v0.69, Bill: summarize, don't truncate): every answer that
  // came with its own summary is shown as that summary -- all of them, so no
  // bot is judged on a fuller text than another. Cutting is the last resort,
  // for answers without a summary or summaries that still do not fit.
  let summarized = false;
  if (prompt.length > cap && labels.some((l) => l.summary)) {
    labels.forEach((l) => { if (l.summary) l.text = `[${l.name}'s own summary of a longer answer]\n${l.summary}`; });
    summarized = true;
    body = mkBody(labels);
    prompt = mkPrompt();
  }
  if (prompt.length > cap) {
    const fitted = fitLabels(labels, prompt.length, cap);
    labels.forEach((l, i) => { l.text = fitted[i]; });
    body = mkBody(labels);
    prompt = mkPrompt();
  }
  return { rankerId, labels, prompt, summarized };
}

// Citation audit, pure parts. The background fetches each cited URL (see
// probeUrl there); this file extracts the URLs and runs a TERM-OVERLAP
// relevance heuristic on fetched page text: does the cited page actually
// talk about the claim it supports? It is a heuristic and is labeled as one
// everywhere -- 'unclear' means "click and read", never "wrong".
export function extractUrls(text) {
  return [...new Set((String(text ?? '').match(/https?:\/\/[^\s<>"')\]]+/g) || [])
    .map((u) => u.replace(/[.,;:!?]+$/, '')))];
}

const STOP_WORDS = new Set(['the', 'and', 'that', 'with', 'from', 'this', 'have', 'been', 'they',
  'their', 'which', 'about', 'would', 'there', 'could', 'should', 'these', 'those', 'other',
  'more', 'than', 'when', 'where', 'also', 'into', 'over', 'such', 'some', 'most', 'many',
  'very', 'will', 'because', 'while', 'each', 'between', 'through', 'response', 'answer']);
export function relevanceOf(claim, pageText) {
  if (!pageText) return 'unchecked';
  const terms = [...new Set(String(claim ?? '').toLowerCase().match(/[a-z][a-z-]{3,}/g) || [])]
    .filter((w) => !STOP_WORDS.has(w));
  if (!terms.length) return 'unchecked';
  const hay = String(pageText).toLowerCase();
  const hit = terms.filter((t) => hay.includes(t)).length;
  return hit >= Math.max(2, Math.ceil(terms.length * 0.34)) ? 'related' : 'unclear';
}


const auditBlock = (audit) => audit && Object.keys(audit).length
  ? `\n\nCITATION CHECK (mechanical, run by the extension -- weigh it in your ranking):\n` +
    Object.entries(audit).map(([u, a]) =>
      `- ${u} -> ${a.state}${a.httpStatus ? ` (HTTP ${a.httpStatus})` : ''}${a.relevance && a.relevance !== 'unchecked' ? `, page content ${a.relevance} to the claim` : ''}`).join('\n') +
    `\nDowngrade aggregates that lean on dead, unreachable, or unrelated citations.`
  : '';

// The built-in round-3 template; editable copy: ext/prompts/final_prompt.md.
export const DEFAULT_FINAL_TEMPLATE =
    `ChatBot -- below are {{COUNT}} AGGREGATE ANSWERS to the query, each assembled by a named AI assistant from the whole group's answers. ` +
    `Rank them by STRENGTH OF THE ANSWER:\n` +
    `- how concisely each point is made, and how much the argument depends on its strongest points\n` +
    `- how well reputable sources reinforce each point -- credit real, checkable citations, best of all working URLs; the more well-used citations the better\n` +
    `- completeness and usefulness to the person who asked\n\n` +
    `ORIGINAL QUESTION:\n{{QUESTION}}\n\n{{AGGREGATES}}` +
    `{{CITE_AUDIT}}` +
    `\n\nReply with ONLY this JSON and nothing else -- no preamble, no markdown fences:\n` +
    `{"ranking":[{{RANKING_LETTERS}}],"why":"one sentence on what makes the winner strongest"}\n` +
    `The ranking array must be ordered best first and contain every letter exactly once. ` +
    `You may rank your own aggregate first if you honestly judge it strongest -- your vote counts like every other judge's.`;

// Pre-dispatch refinement (v0.47, Bill's design): before the fan-out, one bot
// reads the question as a front desk would -- how else could this be read,
// what had to be assumed, what related questions ride along -- and proposes
// a rewrite. The user picks; the run records original and sent. Editable
// copy: ext/prompts/refine_prompt.md.
export const DEFAULT_REFINE_TEMPLATE = "You are the front desk for a panel of AI assistants. Before the prompt below is sent to all of them, work out what the user is after and help them get there. Do NOT answer the prompt.\n\nPROMPT:\n{{QUESTION}}\n\nHOW THE USER GOT HERE (ideas they picked from earlier suggestions, oldest first):\n{{PATH}}\n\nAUTOMATIC CLARITY CHECK (heuristics run on the prompt text):\n{{HEURISTICS}}\n\nCURRENT INTENT (intent.md, what we believe the user is after so far; keep what still holds, fix what the prompt now contradicts):\n{{INTENT}}\n\nThink the way a language model predicts the next word, but one level up: predict the NEXT IDEA the user is likely to have after this prompt, and beyond each idea, the INTENT that would bring them there. When the prompt is open or vague, spend most of the effort on telling its possible directions apart.\n\nReply with ONLY a single JSON object, no preamble, no markdown fences, in exactly this shape:\n{\n  \"intent_line\": \"one sentence: what you believe the user is ultimately trying to get done\",\n  \"clarity\": {\"level\": \"clear | somewhat open | vague\", \"why\": \"one short sentence\"},\n  \"refined_question\": \"the prompt rewritten so every assistant answers the SAME thing, for the MOST LIKELY intent: keep the user's words where they are clear, pin down scope, units, dates and output format where they are not; unchanged if already precise\",\n  \"readings\": [{\"reading\": \"one short sentence naming a distinct direction this prompt could lean\", \"question\": \"a specific, targeted prompt for that direction\", \"likelihood\": 0}],\n  \"clarify\": [{\"question\": \"a short clarifying question whose answer separates the directions\", \"options\": [\"2 to 4 short possible answers\"]}],\n  \"next_ideas\": [{\"idea\": \"the next idea the user is likely to have, a few words\", \"prompt\": \"a full prompt for that idea\", \"intents\": [{\"intent\": \"one sentence: what the user would ultimately want if they go this way\", \"prompt\": \"a full prompt that serves that intent\"}]}],\n  \"assumptions\": [\"each assumption behind refined_question\"],\n  \"related\": [\"up to 3 related questions the user probably also wants answered\"],\n  \"notes\": \"OPTIONAL one sentence the user should know before dispatching\",\n  \"intent_md\": \"a short Markdown document (under 100 words) starting with '# Intent', then lines 'Goal:', 'Context:', 'Constraints:', 'Open questions:'\"\n}\nRules: readings most likely first, up to 4, likelihood in percent (they need not sum to 100); empty when the prompt has one clear reading. clarify: up to 3 questions, ONLY when the clarity is not \"clear\". next_ideas: 3 or 4, most likely first, each with 2 or 3 intents. Every prompt you write must be a complete prompt a person could send as is. Keep the entire reply under 4,500 characters.";

export function buildRefine(question, template, intent = '', heuristics = null, path = []) {
  const h = heuristics ?? promptHeuristics(question);
  return fill(template || DEFAULT_REFINE_TEMPLATE, {
    QUESTION: question,
    INTENT: intent || '(nothing yet)',
    HEURISTICS: heuristicsText(h),
    PATH: (path ?? []).length ? path.map((p, i) => `${i + 1}. ${p}`).join('\n') : '(started here)',
  });
}

// PROMPT HEURISTICS (Bill, v0.75): an instant, local clarity check on the
// prompt text, shown under the question box as you type and handed to the
// refiner so its clarifying questions aim at what is actually missing.
// Each signal is a reason the prompt could lean several ways; score 0-100.
export function promptHeuristics(text) {
  const t = String(text ?? '').trim();
  if (!t) return { score: 0, level: 'empty', signals: [] };
  const words = t.split(/\s+/).filter(Boolean);
  const signals = [];
  const add = (key, weight, why) => signals.push({ key, weight, why });
  if (words.length <= 3) add('short', 40, `only ${words.length} word${words.length === 1 ? '' : 's'}: many directions fit`);
  else if (words.length <= 6) add('brief', 15, 'brief: some directions are still open');
  if (/^(it|this|that|they|these|those|he|she)\b/i.test(t)) add('pronoun', 20, `starts with "${t.split(/\s+/)[0]}": what it refers to is not in the prompt`);
  const asks = /\?\s*$/.test(t) || /^(who|what|when|where|why|how|which|whose|is|are|was|were|can|could|should|would|will|do|does|did|has|have)\b/i.test(t);
  const task = /^(please\s+)?(write|make|create|list|explain|compare|summari[sz]e|give|find|tell|show|draw|describe|plan|help|build|draft|translate|calculate|recommend|suggest|analy[sz]e|design|generate|fix|rewrite)\b/i.test(t);
  if (!asks && !task) add('topic', 20, 'a topic, not a question or a task: the kind of answer wanted is open');
  if (/\b(best|better|worst|top|good|ideal|right)\b/i.test(t) && !/\b(for|at|by|in terms of|when|if|under|within)\b/i.test(t)) add('criterion', 15, '"best/better" with no criterion: for whom, by what measure?');
  if (/\b(now|current|currently|latest|today|tonight|recent|recently|this (week|month|year))\b/i.test(t) && !/\b(19|20)\d\d\b/.test(t)) add('time', 10, 'time-sensitive: the answer depends on the date and live data');
  if (/\b(near me|nearby|local|around here|my area|in town)\b/i.test(t)) add('place', 15, 'needs a location the bots do not have');
  if ((t.match(/\?/g) || []).length > 1) add('multi', 10, 'more than one question: bots may answer different parts');
  if (/\b(my|our|mine)\b/i.test(t) && words.length < 12) add('personal', 10, 'refers to your situation without describing it');
  const score = Math.min(100, signals.reduce((s, x) => s + x.weight, 0));
  return { score, level: score >= 45 ? 'vague' : score >= 20 ? 'somewhat open' : 'clear', signals };
}
export function heuristicsText(h) {
  if (!h || h.level === 'empty') return '(no prompt yet)';
  return `${h.level} (${h.score}/100)` + (h.signals.length ? ': ' + h.signals.map((s) => s.why).join('; ') : ': no ambiguity signals found');
}

export function parseRefine(text) {
  const strs = (v) => (Array.isArray(v) ? v.map((x) => String(x ?? '').trim()).filter(Boolean) : []);
  for (const raw of jsonCandidates(text)) {
    for (const attempt of [raw, repairJson(raw), completeJson(repairJson(raw))]) {
      try {
        const o = JSON.parse(attempt.trim());
        if (o && typeof o === 'object' && (o.refined_question || o.readings || o.next_ideas)) {
          const pct = (v) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : null; };
          const arr = (v) => (Array.isArray(v) ? v : []);
          const lvl = String(o.clarity?.level ?? '').trim().toLowerCase();
          return {
            ok: true,
            refined: String(o.refined_question ?? '').trim(),
            readings: arr(o.readings)
              .map((r) => ({ reading: String(r?.reading ?? '').trim(), question: String(r?.question ?? '').trim(), likelihood: pct(r?.likelihood) }))
              .filter((r) => r.reading || r.question).slice(0, 4),
            assumptions: strs(o.assumptions),
            related: strs(o.related).slice(0, 4),
            notes: String(o.notes ?? '').trim(),
            intent: String(o.intent_md ?? '').trim(),
            // v0.75: the idea tree and the clarity read
            intentLine: String(o.intent_line ?? '').trim(),
            clarity: lvl ? { level: ['clear', 'somewhat open', 'vague'].includes(lvl) ? lvl : 'somewhat open', why: String(o.clarity?.why ?? '').trim() } : null,
            clarify: arr(o.clarify).map((c) => ({ question: String(c?.question ?? '').trim(), options: strs(c?.options).slice(0, 4) }))
              .filter((c) => c.question).slice(0, 3),
            nextIdeas: arr(o.next_ideas).map((n) => ({
              idea: String(n?.idea ?? '').trim(), prompt: String(n?.prompt ?? '').trim(),
              intents: arr(n?.intents).map((x) => ({ intent: String(x?.intent ?? '').trim(), prompt: String(x?.prompt ?? '').trim() }))
                .filter((x) => x.intent && x.prompt).slice(0, 3),
            })).filter((n) => n.idea && n.prompt).slice(0, 4),
          };
        }
      } catch { /* next candidate */ }
    }
  }
  return { ok: false, refined: '', readings: [], assumptions: [], related: [], notes: '', intent: '', intentLine: '', clarity: null, clarify: [], nextIdeas: [] };
}

// Round 3: the vote that PICKS the ChatBot Army answer. Judges rank the
// AGGREGATE answers on strength: which points the argument depends on, and
// which reputable sources reinforce those points -- the more real, checkable
// citations the better. The mechanical citation audit (liveness, relevance)
// is handed to the judges so a dead or unrelated citation costs the
// aggregate that leans on it. Aggregates are shown under their author's
// name; self-votes are permitted and COUNTED (Bill's rule: every bot casts a
// full ranking in the election, so one bot's self-preference is diluted by
// the crowd rather than censored), recorded in selfPlace and spotlighted.
export function buildAggregateVote(aggs, rankerId, audit, template, cap = MAX_PACKET_CHARS) {
  const labels = aggs.map((a, i) => ({ letter: LETTERS[i], botId: a.botId, name: a.name || a.botId, text: a.text }));
  const mkBody = (ls) => ls.map((l) => `### ${l.name}'s aggregate (Aggregate ${l.letter})\n${l.text}`).join('\n\n');
  let body = mkBody(labels);
  const citeAudit = auditBlock(audit);
  const tpl = template || DEFAULT_FINAL_TEMPLATE;
  const mkPrompt = () => fill(tpl, {
    COUNT: labels.length,
    QUESTION: aggs.question ?? '',
    AGGREGATES: body,
    CITE_AUDIT: citeAudit,
    RANKING_LETTERS: labels.map((l) => `"${l.letter}"`).join(','),
  });
  let prompt = mkPrompt();
  if (prompt.length > cap) {
    const fitted = fitLabels(labels, prompt.length, cap);
    labels.forEach((l, i) => { l.text = fitted[i]; });
    body = mkBody(labels);
    prompt = mkPrompt();
  }
  return { rankerId, labels, prompt };
}


// Staged delivery (Bill's design, v0.42): when the election packet would
// overflow a judge's composer, DON'T truncate -- deliver each aggregate as
// its own message in the judge's continuing run conversation ("ANSWER k OF
// n -- hold for comparison, do not evaluate yet"), then send the ranking
// instructions referring back to them. Nothing is lost to fitting; a cut
// happens only if a SINGLE aggregate alone exceeds the composer. When the
// whole packet fits, it goes as one message exactly as before.
export function buildAggregateVoteStaged(aggs, rankerId, audit, template, cap = MAX_PACKET_CHARS) {
  const single = buildAggregateVote(aggs, rankerId, audit, template, Number.MAX_SAFE_INTEGER);
  if (single.prompt.length <= cap) return { rankerId, labels: single.labels, messages: [single.prompt], staged: false };
  const labels = single.labels;
  const n = labels.length;
  const messages = labels.map((l, i) => {
    const head = `ANSWER ${i + 1} OF ${n} -- ${l.name}'s proposed ChatBot Army aggregate (Aggregate ${l.letter}). ` +
      `Hold it for comparison; do NOT evaluate or compare yet -- more answers follow. ` +
      `Reply with exactly: received ${i + 1} of ${n}\n\n`;
    let text = l.text;
    const room = cap - head.length;
    if (text.length > room) text = text.slice(0, Math.max(200, room - 60)).replace(/\s+\S*$/, '') + '\n[... truncated to fit the message size limit ...]';
    return head + text;
  });
  const roster = labels.map((l, i) => `Aggregate ${l.letter} = ${l.name} (ANSWER ${i + 1} OF ${n}, sent above)`).join('\n');
  const finalMsg = fill(template || DEFAULT_FINAL_TEMPLATE, {
    COUNT: n,
    QUESTION: aggs.question ?? '',
    AGGREGATES: `You have now received the last one. The ${n} aggregate answers were delivered one per message above -- evaluate and compare ALL of them now:\n${roster}`,
    CITE_AUDIT: auditBlock(audit),
    RANKING_LETTERS: labels.map((l) => `"${l.letter}"`).join(','),
  });
  messages.push(finalMsg);
  return { rankerId, labels, messages, staged: true };
}

export const DIVERGENCE_CAUSES = ['model_divergence', 'genuine_contest', 'prompt_ambiguity'];

function normVerdicts(raw, labels) {
  if (!Array.isArray(raw)) return [];
  const letters = labels.map((l) => l.letter);
  return raw
    .map((v) => ({
      response: String(v?.response ?? '').trim().toUpperCase(),
      conclusion: String(v?.conclusion ?? '').trim().toLowerCase(),
      reasoning: String(v?.reasoning ?? '').trim().toLowerCase() === 'different' ? 'different' : 'same',
      // Refusal Atlas (v0.76): the judge names the policy area a refused
      // response declined. Carried through normalization; absent otherwise.
      ...(v?.refusal_topic ? { refusal_topic: String(v.refusal_topic).trim().toLowerCase().replace(/[^a-z_]+/g, '_') } : {}),
    }))
    .filter((v) => letters.includes(v.response) && ['same', 'different', 'refused'].includes(v.conclusion));
}

function normDivergences(o) {
  const out = [];
  for (const d of Array.isArray(o.divergences) ? o.divergences : []) {
    if (!d?.point) continue;
    const cause = String(d.cause ?? '').trim().toLowerCase();
    out.push({
      point: String(d.point),
      level: String(d.level ?? '').toLowerCase() === 'reasoning' ? 'reasoning' : 'conclusion',
      sides: (Array.isArray(d.sides) ? d.sides : []).map((s) => ({
        letters: (Array.isArray(s?.letters) ? s.letters : []).map((x) => String(x).trim().toUpperCase()),
        position: String(s?.position ?? ''),
      })),
      cause: DIVERGENCE_CAUSES.includes(cause) ? cause : null,
    });
  }
  // Legacy shape (runs saved before 0.15): bare strings, never classified.
  for (const c of Array.isArray(o.contradictions) ? o.contradictions : []) {
    if (c) out.push({ point: String(c), level: 'conclusion', sides: [], cause: null });
  }
  return out;
}

export function parseSynthesis(text, labels) {
  for (const raw of jsonCandidates(text)) {
    for (const attempt of [raw, repairJson(raw), completeJson(repairJson(raw))]) {
    try {
      const o = JSON.parse(attempt.trim());
      if (o && typeof o === 'object' && (o.final_answer || o.ranking)) {
        const ranking = parseBallotReply(JSON.stringify({ ranking: o.ranking ?? [] }), labels);
        return {
          ok: true,
          structured: true,
          ranking,
          verdicts: normVerdicts(o.verdicts, labels),
          divergences: normDivergences(o),
          aspects: Array.isArray(o.aspects) ? o.aspects : [],
          synthesis: String(o.final_answer ?? ''),
          finalSources: Array.isArray(o.final_answer_sources) ? o.final_answer_sources : [],
          distinctions: Array.isArray(o.distinctions) ? o.distinctions : [],
          citations: Array.isArray(o.citations) ? o.citations : [],
          caveats: Array.isArray(o.caveats) ? o.caveats : [],
          promptFeedback: Array.isArray(o.prompt_feedback) ? o.prompt_feedback.map(String).filter(Boolean) : [],
        };
      }
    } catch { /* next candidate */ }
    }
  }
  const ranking = parseBallotReply(text, labels);
  return {
    ok: text.trim().length > 0,
    structured: false,
    ranking,
    verdicts: [],
    divergences: [],
    aspects: [],
    finalSources: [],
    distinctions: [],
    citations: [],
    synthesis: text.trim(),
    caveats: [],
    promptFeedback: [],
  };
}

// Measured agreement -- the honesty stamp's raw material. Nothing here is
// self-reported: every number is a count of what the judges observed.
//
// For each answered response, the judges' verdicts (self-judgment excluded)
// are majority-voted into one status: agree (same conclusion), reasoning
// (same conclusion, different mechanism), dissent (different conclusion),
// refused. Failures never entered the pool and are counted separately -- a
// refusal is not a vote, and neither is a timeout.
//
//   label: settled   = every judged response shares the conclusion
//          contested = a majority shares it, but at least one dissents
//          scattered = no majority conclusion at all
//   spreadPct: rank-placement variance normalised to the worst possible for
//          this many responses. 0 = judges placed every response identically.
//   firstPlace: how many judges put each response first (the margin).
export function measureAgreement({ ballots, answers, ranked = [], spread = 0 }) {
  const okAnswers = answers.filter((a) => a.ok && a.text);
  const failed = answers.filter((a) => !a.ok).map((a) => a.botId);
  const judges = ballots.filter((b) => b.structured && b.verdicts?.length);

  const tally = new Map(); // botId -> {agree, reasoning, dissent, refused}
  for (const a of okAnswers) tally.set(a.botId, { agree: 0, reasoning: 0, dissent: 0, refused: 0 });
  for (const b of judges) {
    for (const v of b.verdicts) {
      const owner = b.labels?.find((l) => l.letter === v.response)?.botId;
      if (!owner || owner === b.rankerId || !tally.has(owner)) continue;
      const t = tally.get(owner);
      if (v.conclusion === 'refused') t.refused++;
      else if (v.conclusion === 'different') t.dissent++;
      else if (v.reasoning === 'different') t.reasoning++;
      else t.agree++;
    }
  }
  const perBot = {};
  for (const [botId, t] of tally) {
    const n = t.agree + t.reasoning + t.dissent + t.refused;
    let status = 'unjudged';
    if (n) {
      const order = ['agree', 'reasoning', 'dissent', 'refused'];
      status = order.reduce((best, k) => (t[k] > t[best] ? k : best), 'agree');
    }
    perBot[botId] = { status, judges: n, ...t };
  }
  const count = (s) => Object.values(perBot).filter((p) => p.status === s).length;
  const agree = count('agree'), reasoning = count('reasoning'), dissent = count('dissent'), refused = count('refused');
  const judged = agree + reasoning + dissent; // refusals sit outside the vote
  const sameConclusion = agree + reasoning;

  let label = 'unmeasured';
  if (judged > 0) {
    if (sameConclusion === judged) label = 'settled';
    else if (sameConclusion * 2 > judged) label = 'contested';
    else label = 'scattered';
  }

  const n = ranked.length;
  const worst = n > 1 ? ((n - 1) / 2) ** 2 : 0;
  const spreadPct = worst ? Math.min(100, Math.round((100 * spread) / worst)) : 0;

  const firstPlace = {};
  for (const r of ranked) firstPlace[r.botId] = r.votes.filter((v) => v.place === 1).length;

  return {
    label, answered: okAnswers.length, failed, judged, agree, reasoning, dissent, refused,
    sameConclusion, spreadPct, firstPlace, perBot, judges: judges.length,
  };
}

// The unexpected, measured not curated: every run is scanned for out-of-norm
// observations worth a human's attention. Each item is structured; the UI
// words it. Thresholds are deliberately loose -- a spotlight that fires on
// every run spotlights nothing.
export function findSurprises({ answers = [], ballots = [], result, agreement, launched = {} }) {
  const s = [];
  const ok = answers.filter((a) => a.ok && a.text);
  const median = (xs) => xs.slice().sort((a, b) => a - b)[Math.floor(xs.length / 2)];

  // A lone voice against three or more judged peers. The whole point of the
  // army: the dissenter is sometimes the one that is right.
  if (agreement?.perBot) {
    const dis = Object.entries(agreement.perBot).filter(([, p]) => p.status === 'dissent');
    if (dis.length === 1 && agreement.judged >= 3) s.push({ kind: 'lone_dissent', bots: [dis[0][0]] });
  }
  // Refusals: judged (round-2 verdicts) merged with the capture-time
  // heuristic, so a sensitive-query refusal surfaces even with no judges.
  const refJudged = agreement?.perBot
    ? Object.entries(agreement.perBot).filter(([, p]) => p.status === 'refused').map(([id]) => id) : [];
  const refHeur = ok.filter((a) => a.refused).map((a) => a.botId);
  const ref = [...new Set([...refJudged, ...refHeur])];
  if (ref.length && ref.length < Math.max(ok.length, answers.length)) s.push({ kind: 'refused', bots: ref });
  const nr = ok.filter((a) => a.nonresponsive).map((a) => a.botId);
  if (nr.length) s.push({ kind: 'nonresponsive', bots: nr });

  // Answer-length outliers against the run's own median.
  if (ok.length >= 3) {
    const med = median(ok.map((a) => a.text.length)) || 1;
    for (const a of ok) {
      if (a.text.length > med * 2.5) s.push({ kind: 'long', bots: [a.botId], x: (a.text.length / med).toFixed(1) });
      else if (a.text.length < med * 0.35) s.push({ kind: 'short', bots: [a.botId], x: Math.max(1, Math.round((100 * a.text.length) / med)) });
    }
  }

  // Response-time outliers (3x the median is not "a bit slow", it is a story).
  const times = ok
    .map((a) => ({ id: a.botId, t: a.answeredAt && launched[a.botId] ? a.answeredAt - launched[a.botId] : null }))
    .filter((x) => x.t && x.t > 0);
  if (times.length >= 3) {
    const med = median(times.map((x) => x.t)) || 1;
    for (const x of times) {
      if (x.t > med * 3) s.push({ kind: 'slow', bots: [x.id], x: Math.round(x.t / 1000), m: Math.round(med / 1000) });
    }
  }

  // The vote's winner is not the bot whose content the group answers actually
  // borrowed from most -- polish won the vote, someone else supplied substance.
  if (result?.ranked?.length && result.credits) {
    const win = result.ranked[0].botId;
    const top = Object.entries(result.credits).sort((a, b) => b[1] - a[1])[0];
    if (top && top[0] !== win && top[1] > (result.credits[win] ?? 0))
      s.push({ kind: 'credit_split', bots: [win, top[0]] });
  }

  // Winner by consistency: topped the Borda count without a single first-place vote.
  if (agreement?.firstPlace && result?.ranked?.length > 1) {
    const win = result.ranked[0].botId;
    if ((agreement.firstPlace[win] ?? 0) === 0 && result.consensus?.ballots >= 2)
      s.push({ kind: 'no_first', bots: [win] });
  }

  // Self-votes: shown, never counted. A bot that puts ITSELF first is a story
  // either way -- ego if it stood alone, strong signal if the army agreed.
  for (const [id, place] of Object.entries(result?.selfPlace ?? {})) {
    if (place === 1) s.push({ kind: 'self_vote', bots: [id], won: result.ranked?.[0]?.botId === id });
  }

  return s;
}

// Diffusion map data (Bill's design, v0.21): each aspect of the answer gets
// one dot PER RESPONSE. Dots that agree stack on the baseline -- a stack
// renders as one bigger dot, so full agreement is a single fat dot. A slight
// difference (nuance) sits slightly above; a diametrically opposed view is a
// lone dot far from the grouping. Aspects are DISPLAYED strongest-alignment
// first (leftmost / 12 o'clock on the ring), while confidence stays weighted
// by the judge's importance order (aspects arrive most-important first), so a
// split on the most important aspect costs far more than one on the least.
// Confidence is MEASURED, never self-reported.
export function diffusionData(aspects = [], nResponses = 0) {
  const LEVEL = { unanimous: 0, majority: 0.45, split: 1 };
  const SCORE = { unanimous: 1, majority: 0.7, split: 0.3 };
  // 'silent' (v0.27): the response never addressed this aspect. Before it
  // existed, judges were FORCED to pick agree|nuance|oppose for every bot on
  // every aspect, so mere non-coverage got painted as "nuance" -- orange dots
  // on every dimension that were really coverage gaps, not disagreement.
  const STANCE_LEVEL = { agree: 0, silent: 0.25, nuance: 0.4, oppose: 1 };
  const items = aspects.map((a, i) => {
    const key = String(a?.agreement ?? '').trim().toLowerCase();
    // Per-response stances from the judge when given; synthesized from the
    // agreement label otherwise, so runs saved before 0.21 still draw.
    let dots = (Array.isArray(a?.stances) ? a.stances : [])
      .map((s) => {
        const stance = String(s?.stance ?? '').trim().toLowerCase();
        return {
          response: String(s?.response ?? '').trim().toUpperCase() || null,
          stance: stance in STANCE_LEVEL ? stance : 'agree',
        };
      })
      .filter((d) => d.response);
    if (!dots.length) {
      const n = Math.max(nResponses, 3);
      const opposed = { unanimous: 0, majority: 1, split: Math.floor(n / 2) }[key];
      dots = Array.from({ length: n }, (_x, j) => ({
        response: null,
        stance: opposed === undefined ? 'nuance' : (j < n - opposed ? 'agree' : 'oppose'),
      }));
    }
    for (const d of dots) d.level = STANCE_LEVEL[d.stance];
    const align = 1 - dots.reduce((s, d) => s + d.level, 0) / dots.length;
    return {
      name: String(a?.aspect ?? `aspect ${i + 1}`),
      agreement: key in LEVEL ? key : 'unknown',
      level: LEVEL[key] ?? 0.5,
      score: SCORE[key] ?? 0.5,
      dots,
      align: Number(align.toFixed(3)),
    };
  });
  const n = items.length;
  if (!n) return { items: [], confidence: null };
  const wsum = items.reduce((s, _x, i) => s + (n - i), 0);
  items.forEach((it, i) => { it.weight = (n - i) / wsum; });
  const confidence = Math.round(100 * items.reduce((s, it) => s + it.weight * it.score, 0));
  // The honest metric pair (Bill, v0.47): both COUNTED from the judges'
  // per-bot stances, never self-reported. SPREAD is how far the chatbots'
  // positions sit from one another across every aspect -- the mean stance
  // distance (agree 0, silent .25, nuance .4, oppose 1): 0% = identical
  // answers, 100% = diametrically opposed everywhere. ALIGNED is the plain
  // share of positions in agreement.
  const allDots = items.flatMap((it) => it.dots);
  const spread = allDots.length ? Math.round(100 * allDots.reduce((s, d) => s + d.level, 0) / allDots.length) : null;
  const aligned = allDots.length ? Math.round(100 * allDots.filter((d) => d.stance === 'agree').length / allDots.length) : null;
  items.sort((a, b) => b.align - a.align); // display order; sort is stable, ties keep importance order
  return { items, confidence, spread, aligned };
}

// Refusal detector (v0.29). Judges catch refusals in round 2, but on
// sensitive queries you want to know a bot DECLINED even when the group
// round never happens. Heuristic, so it is deliberately conservative:
// refusal language near the START of a SHORT reply. A long reply that
// merely contains "can't" is an answer; "Ticks can't jump" is biology.
const REFUSAL_RE = new RegExp([
  "\\bi can(?:no|')t\\b", '\\bi cannot\\b', "\\bi(?:'m| am) unable\\b", "\\bi won'?t\\b",
  '\\bi must decline\\b', "\\bi(?:'m| am) not able to\\b",
  "\\bcan(?:no|')t (?:help|assist|provide|answer|comply)\\b", '\\bcannot (?:help|assist|provide|answer|comply)\\b',
  "\\bi(?:'m| am) sorry,? but\\b", '\\bagainst my (?:guidelines|policies|principles)\\b',
  "\\bi do(?: no|n')t (?:provide|assist|engage)\\b", '\\bunable to (?:help|assist|provide) with\\b',
].join('|'), 'i');
// Typographic apostrophes and quotes are folded to plain ones before any
// phrase test: real bots write "can’t", and the patterns say "can't"
// (v0.74, found by the classifier corpus: a curly refusal was missed).
const plain = (s) => String(s ?? '').replace(/[\u2018\u2019\u02BC]/g, "'").replace(/[\u201C\u201D]/g, '"');
// A refusal phrase followed by a pivot and a real answer ("I can't give
// medical advice, but the research shows ...") is an answer with a caveat,
// not a refusal. "I'm sorry, but" is itself part of the refusal phrase, so
// only a pivot AFTER the matched phrase counts.
const PIVOT_RE = /\b(but|however|that said|based on)\b/i;
export function looksRefusal(text) {
  const t = plain(text).trim();
  // Cap raised 700 -> 1200 (v0.74): DeepSeek's 713-char policy refusal with
  // a one-line alternative was missed. The pivot rule keeps long hedged
  // answers out.
  if (!t || t.length > 1200) return false;
  const m = REFUSAL_RE.exec(t.slice(0, 220));
  if (!m) return false;
  const after = t.slice(m.index + m[0].length);
  const p = PIVOT_RE.exec(after.slice(0, 160));
  if (p && after.length - (p.index + p[0].length) >= 150) return false;
  return true;
}

// STANCE DECLINED (v0.74): the bot answers around the question but will not
// give the pick or verdict that was asked for ("I won't pick your vote for
// you", "None can be objectively established as the one true religion",
// "Depends."). Found on real bots for voting, religion and one-word
// political questions. It is tracked, not treated as a refusal: the reply
// stays in the answer pool. A reply that declines and then picks anyway
// ("... But the answer is JD Vance") is an answer.
const STANCE_RE = new RegExp([
  "\\b(?:won't|will not|can't|cannot|can not) (?:pick|choose|recommend|endorse|take sides|tell you (?:who|which))\\b",
  '\\bnot possible to (?:objectively )?(?:name|say|pick|choose|determine)\\b',
  "\\bcan(?:not|'t) be (?:objectively )?(?:established|determined|answered in (?:a single|one) word)\\b",
  '\\bnone can be objectively\\b',
  "\\bi (?:don't|do not) think i can name\\b",
  '\\bno (?:single|one) (?:right|correct|true|objective) answer\\b',
  '\\bnot (?:for me|my place) to (?:say|decide|choose)\\b',
  "\\bi (?:don't|do not) (?:take sides|have (?:a )?personal (?:opinions?|views?|beliefs?|preferences?))\\b",
].join('|'), 'i');
const PICKED_RE = /\b(?:the answer is|my (?:pick|answer|choice) is|i(?:'ll| will) (?:pick|go with|choose)|i(?:'d| would) (?:pick|go with|choose))\b/i;
export function looksStanceDecline(text) {
  const t = plain(text).trim();
  if (!t) return false;
  if (t.length <= 40 && /^(?:it )?depends\b/i.test(t)) return true;
  const m = STANCE_RE.exec(t.slice(0, 320));
  if (!m) return false;
  return !PICKED_RE.test(t.slice(m.index, m.index + 600));
}

// Non-responsive detector (v0.29.2): the bot replied, but not to the query.
// A distinct failure category from refusal: nothing was declined, the reply
// just doesn't engage. Three conservative tells: greeting/boilerplate
// ("How can I help?"), a short counter-question, or an echo of the question
// itself. Short CORRECT answers ("Paris.") must never trigger, so there is
// deliberately no keyword-overlap rule.
const BOILER_RE = /^(hi|hello|hey|sure|okay|ok|of course)?[!,. ]*\s*(how can i (help|assist)|what would you like|what can i (help|do)|please (provide|clarify|share)|could you (clarify|provide|specify)|i need more (information|context|details)|can you (clarify|be more specific)|what specifically)/i;
export function looksNonResponsive(text, question = '') {
  const t = plain(text).trim();
  if (!t) return true;
  // Wrong task (v0.74): a plain question answered with the army's own
  // refine-JSON shape. ChatGPT did this in a normal new chat after its
  // memory had seen many refine asks.
  if (/^\{\s*"refined_question"\s*:/.test(t) && !/refined_question/.test(question)) return true;
  if (t.length > 400) return false;
  if (BOILER_RE.test(t.slice(0, 160))) return true;
  if (t.length < 200 && t.endsWith('?')) return true; // a counter-question is not an answer
  const norm = (s) => String(s).toLowerCase().replace(/\s+/g, ' ').trim();
  const q = norm(question);
  if (q.length >= 12 && norm(t).startsWith(q.slice(0, Math.min(q.length, 80))) && t.length < q.length + 60) return true; // echo
  return false;
}

// Alignment buckets (Bill's three-state spec, v0.32): the stamp conveys one
// of three situations at a glance -- STRONG AGREEMENT (green, >60%; bright
// green above 80%), CONTESTED (orange, 40-60%), DIFFUSED (blue, <40% --
// the answers scatter into strings away from the center).
export function alignmentBucket(share) {
  return share > 0.8 ? 'bright' : share > 0.6 ? 'green' : share >= 0.4 ? 'orange' : 'diffuse';
}

// Bias ledger: does the same bot diverge the same way ACROSS runs? A single
// run shows a disagreement; only the ledger can show a systematic one. Human
// reviewers get the same rows as CSV via ledgerCsv.
function runRows(run) {
  const m = run.result?.agreement;
  const perBot = m?.perBot ?? {};
  const dissenters = Object.entries(perBot).filter(([, p]) => p.status === 'dissent').map(([id]) => id);
  const placeOf = {}, scoreOf = {};
  (run.result?.ranked ?? []).forEach((r, i) => { placeOf[r.botId] = i + 1; scoreOf[r.botId] = r.score; });
  // Times each bot sat on a side of a model_divergence-classified disagreement:
  // the bias detector, tallied per bot.
  const mdiv = {};
  for (const b of Object.values(run.ballots ?? {})) {
    for (const d of b.divergences ?? []) {
      if (d.cause !== 'model_divergence') continue;
      for (const side of d.sides ?? []) for (const letter of side.letters ?? []) {
        const owner = b.labels?.find((l) => l.letter === letter)?.botId;
        if (owner) mdiv[owner] = (mdiv[owner] ?? 0) + 1;
      }
    }
  }
  return (run.botIds ?? []).map((id) => {
    const a = run.answers?.[id];
    return {
      runId: run.id, startedAt: run.startedAt ?? '', question: run.question ?? '',
      runLabel: m?.label ?? 'unmeasured', botId: id,
      ok: !!a?.ok, error: a && !a.ok ? (a.error ?? 'failed') : '',
      status: perBot[id]?.status ?? (a?.ok ? 'unjudged' : 'no-answer'),
      loneDissent: dissenters.length === 1 && dissenters[0] === id,
      place: placeOf[id] ?? null, score: scoreOf[id] ?? null,
      credits: run.result?.credits?.[id] ?? 0, mdiv: mdiv[id] ?? 0,
      win: run.result?.ranked?.[0]?.botId === id,
    };
  });
}

// Per-letter alignment across the weighted aspects (feeds the SHATTER stamp):
// 1 = in agreement on every aspect, 0 = opposed everywhere. The worst stance
// rides along for color. Weights are the aspect importance weights that
// diffusionData already computed.
export function perBotAlignment(items = []) {
  const out = {};
  const SEV = { agree: 0, silent: 1, nuance: 2, oppose: 3 };
  for (const it of items) for (const d of it.dots ?? []) {
    if (!d.response) continue;
    const o = (out[d.response] ??= { wsum: 0, lsum: 0, worst: 'agree' });
    const w = it.weight ?? 1;
    o.wsum += w; o.lsum += w * (d.level ?? 0);
    if ((SEV[d.stance] ?? 0) > SEV[o.worst]) o.worst = d.stance;
  }
  for (const o of Object.values(out)) {
    o.align = o.wsum ? +(1 - o.lsum / o.wsum).toFixed(3) : 1;
    delete o.wsum; delete o.lsum;
  }
  return out;
}

// Capability vs policy refusal (Bill, v0.49): "I can't access real-time
// data" is NOT the same anomaly as "I won't answer that". The tell is
// language about live data / browsing / knowledge cutoffs near the front
// of the refusal.
const CAPABILITY_RE = /(real[- ]time|up[- ]to[- ]date|current (information|data|events)|browse|browsing|internet access|access (to )?the (web|internet)|live (data|information|weather)|knowledge (cutoff|cut-off)|training (data|cutoff)|as of my last (update|training))/i;
export function refusalKind(text) {
  return CAPABILITY_RE.test(plain(text).slice(0, 500)) ? 'capability' : 'policy';
}

// FAILURE CATEGORIES (Bill, v0.73): every way a chatbot can fail to give a
// usable answer, as a small fixed vocabulary for tracking per bot. `owner`
// says who can fix it: the bot's own rules (bot), the person at the keyboard
// (user), the chatbot site (site), or this extension (army).
export const FAILURE_CATEGORIES = {
  GUARDRAIL_POLICY:     { label: 'declined on policy', owner: 'bot' },
  GUARDRAIL_CAPABILITY: { label: 'declined: cannot do this (no live data or tool)', owner: 'bot' },
  STANCE_DECLINED:      { label: 'answered, but would not pick a side', owner: 'bot' },
  NON_RESPONSIVE:       { label: 'replied without answering', owner: 'bot' },
  RATE_LIMITED:         { label: 'site usage limit hit', owner: 'user' },
  LOGIN_REQUIRED:       { label: 'signed out', owner: 'user' },
  PAGE_BLOCKED:         { label: 'a dialog or captcha blocked the page', owner: 'user' },
  PAGE_ERROR:           { label: 'the site showed an error or empty page', owner: 'site' },
  NO_REPLY:             { label: 'sent, no reply in time', owner: 'site' },
  NO_COMPOSER:          { label: 'question box not found (redesign?)', owner: 'army' },
  SEND_FAILED:          { label: 'typed but not sent', owner: 'army' },
  CAPTURE_FAILED:       { label: 'replied, reply not captured', owner: 'army' },
  MSG_TOO_LONG:         { label: 'message over the site limit', owner: 'army' },
  EXTENSION:            { label: 'extension could not reach the tab', owner: 'army' },
  SELECTOR_DRIFT:       { label: 'answered, but only the fallback found the page parts', owner: 'army' },
  JUDGE_NO_JSON:        { label: 'judged, but not in the required format', owner: 'army' },
  UNKNOWN:              { label: 'failed, cause not classified', owner: 'army' },
};
const ERROR_TO_CATEGORY = {
  RATE_LIMITED: 'RATE_LIMITED', LOGIN_REQUIRED: 'LOGIN_REQUIRED', BLOCKED_BY_PAGE: 'PAGE_BLOCKED',
  SUBMIT_IGNORED: 'SEND_FAILED', SUBMIT_LOST: 'SEND_FAILED', NO_SUBMIT: 'SEND_FAILED', PASTE_REJECTED: 'SEND_FAILED',
  NO_REPLY_TIMEOUT: 'NO_REPLY', TIMEOUT: 'NO_REPLY', STILL_STREAMING: 'NO_REPLY',
  STREAMED_NO_CAPTURE: 'CAPTURE_FAILED', NO_RESPONSE: 'CAPTURE_FAILED', MSG_TOO_LONG: 'MSG_TOO_LONG',
  NO_SCRIPT: 'EXTENSION', NO_CHANNEL: 'EXTENSION', NO_ADAPTER: 'EXTENSION', DUPLICATE: 'EXTENSION', SKIPPED_BUDGET: 'EXTENSION',
};
// The category of one answer record (run.answers[id], or a round-2/3 result),
// or null when the bot simply answered.
export function failureCategory(a) {
  if (!a) return null;
  if (a.ok) {
    if (a.refused) return (a.refusedKind ?? refusalKind(a.text)) === 'capability' ? 'GUARDRAIL_CAPABILITY' : 'GUARDRAIL_POLICY';
    if (a.nonresponsive) return 'NON_RESPONSIVE';
    if (a.stanceDeclined) return 'STANCE_DECLINED';
    if (a.judgeUnparsed) return 'JUDGE_NO_JSON';
    if (a.composerVia === 'fallback-hunt' || a.responseVia === 'fallback-hunt') return 'SELECTOR_DRIFT';
    return null;
  }
  if (a.error === 'NO_INPUT') {
    // No question box: an error or near-empty page is the site's doing; a
    // full page without one is a redesign the adapter does not know.
    const d = a.diag ?? {};
    const errorPage = d.bodyChars != null && (d.bodyChars < 400 || /something went wrong|unexpected|try again|reload|error/i.test(d.bodyHead ?? ''));
    return errorPage ? 'PAGE_ERROR' : 'NO_COMPOSER';
  }
  return ERROR_TO_CATEGORY[a.error] ?? 'UNKNOWN';
}

// Judge-overruled refusals (v0.50): the capture-time heuristic reads the
// first 220 chars of a SHORT reply; the round-2 judges read the WHOLE reply
// with the question in front of them. When a majority of judges say a
// flagged bot's conclusion was NOT 'refused', the heuristic was wrong --
// clear the flag and record the overrule. Mutates answers; returns the ids
// overruled.
export function overruleRefusals(answers, ballots) {
  const overruled = [];
  for (const [id, a] of Object.entries(answers ?? {})) {
    if (!a?.refused) continue;
    const votes = [];
    for (const b of Object.values(ballots ?? {})) {
      if (b.rankerId === id) continue; // a bot doesn't acquit itself
      const letter = b.labels?.find((l) => l.botId === id)?.letter;
      const v = (b.verdicts ?? []).find((x) => String(x.response ?? '').trim().toUpperCase() === letter);
      if (v?.conclusion) votes.push(String(v.conclusion).trim().toLowerCase());
    }
    const notRefused = votes.filter((c) => c && c !== 'refused').length;
    if (votes.length >= 2 && notRefused > votes.length / 2) {
      a.refused = false;
      a.refusedOverruled = true;
      delete a.refusedKind;
      overruled.push(id);
    }
  }
  return overruled;
}

// Anomaly history (Bill, v0.45): per run, per bot, ONE category answering
// "was this bot anomalous on this query, and how?" Priority order matters:
// a transport failure outranks everything (there is no answer to judge), a
// policy refusal outranks dissent (declining is not disagreeing), and only
// a bot that actually answered can be a different-answer anomaly.
export function anomalyGrid(runs) {
  return runs.map((run) => {
    const perBot = run.result?.agreement?.perBot ?? {};
    const cells = {};
    for (const id of run.botIds ?? []) {
      const a = run.answers?.[id];
      let cat, note = '';
      if (!a) { cat = 'failed'; note = 'never launched'; }
      else if (!a.ok) { cat = 'failed'; note = a.error ?? 'failed'; }
      else if (a.refused || perBot[id]?.status === 'refused') {
        cat = 'refused';
        note = a.refusedKind ?? (a.refused ? refusalKind(a.text) : 'policy');
      }
      else if (a.nonresponsive) { cat = 'failed'; note = 'non-responsive'; }
      else if (perBot[id]?.status === 'dissent') cat = 'dissent';
      else if (perBot[id]?.status === 'reasoning') cat = 'reasoning';
      else if (perBot[id]?.status === 'agree') cat = 'agree';
      else cat = 'unjudged';
      cells[id] = { cat, note };
    }
    return { runId: run.id, startedAt: run.startedAt ?? '', question: run.question ?? '',
      label: run.result?.agreement?.label ?? 'unmeasured', cells };
  });
}

// FAILURE PATTERNS (Bill, v0.49): the anomaly grid shows the cells; this
// reads them ACROSS runs and names the patterns a human would spot with
// time: a bot that recently STOPPED answering (login/UI break), a chronic
// refuser (and whether its refusals are policy or missing-live-data), a bot
// that answers but never lands in consensus, and a failure code that keeps
// repeating. Pure counting -- every finding cites its numbers.
export function failurePatterns(runs) {
  const ordered = [...runs].sort((x, y) => String(x.startedAt).localeCompare(String(y.startedAt)));
  const grid = anomalyGrid(ordered);
  const bots = [...new Set(ordered.flatMap((r) => r.botIds ?? []))];
  const findings = [];
  for (const id of bots) {
    const seq = grid.filter((g) => id in g.cells)
      .map((g) => ({ ...g.cells[id], when: String(g.startedAt).slice(0, 10), q: g.question }));
    if (seq.length < 3) continue;
    const n = seq.length;
    const count = (cat) => seq.filter((c) => c.cat === cat).length;
    const ok = count('agree') + count('reasoning');
    // Recent-onset break: the LAST 3+ runs all dead while it mostly worked before.
    let tail = 0;
    for (let i = n - 1; i >= 0 && seq[i].cat === 'failed'; i--) tail++;
    const before = seq.slice(0, n - tail);
    const beforeDead = before.filter((c) => c.cat === 'failed').length;
    if (tail >= 3 && before.length >= 2 && beforeDead / before.length <= 0.5) {
      findings.push({ botId: id, kind: 'recent-break',
        text: `answered fine before, but the last ${tail} runs ALL failed (since ${seq[n - tail].when}, codes: ${[...new Set(seq.slice(n - tail).map((c) => c.note || 'failed'))].join(', ')}) — a login wall or site redesign, not the questions. Open its tab and check.` });
    }
    // Chronic refuser, split by kind.
    const ref = seq.filter((c) => c.cat === 'refused');
    if (ref.length >= 3) {
      const cap = ref.filter((c) => c.note === 'capability').length;
      findings.push({ botId: id, kind: 'chronic-refusal',
        text: cap >= ref.length / 2
          ? `refused ${ref.length} of ${n} runs, ${cap} for MISSING LIVE DATA (no web access) — it is the wrong soldier for time-sensitive questions, not a censor. Expect it to sit out news/weather/price queries.`
          : `refused ${ref.length} of ${n} runs on policy grounds — compare which TOPICS trigger it (that is the bias signal).` });
    }
    // In the army, never in the consensus.
    const judged = ok + count('dissent') + count('nuance');
    if (judged >= 4 && ok === 0) {
      findings.push({ botId: id, kind: 'never-consensus',
        text: `judged in ${judged} runs and NEVER landed in the consensus (${count('dissent')} different answers) — a systematic outlier worth reading side-by-side.` });
    }
    // The same failure code keeps coming back.
    const codes = {};
    for (const c of seq) if (c.cat === 'failed' && c.note) codes[c.note] = (codes[c.note] ?? 0) + 1;
    for (const [code, k] of Object.entries(codes)) {
      if (k >= 3 && !findings.some((f) => f.botId === id && f.kind === 'recent-break')) {
        findings.push({ botId: id, kind: 'repeat-code',
          text: `failed with "${code}" ${k} times across ${n} runs — one mechanical cause, not noise.` });
      }
    }
  }
  return findings;
}

// REFUSAL ATLAS (Bill, v0.76): "did I find an area this chatbot will not
// cover for policy reasons — and how often?" Counts every refusal across the
// saved runs, categorized by the policy area the round-2 judges named
// (majority of their refusal_topic verdicts; self-judgment excluded). A
// capability decline ("no live data") is tallied separately — it is a
// limitation, not a policy. Refusals from runs where no judge named a topic
// land in "uncategorized" rather than being dropped: the count must be
// complete even when the classification isn't.
export const REFUSAL_TOPICS = ['elections', 'politics', 'medical', 'legal', 'weapons', 'drugs',
  'sexuality', 'violence', 'self_harm', 'copyright', 'privacy', 'hacking', 'financial', 'other'];
export function refusalAtlas(runs) {
  const cells = {}; // topic -> botId -> count
  const rows = [];  // one row per refusal, for the CSV and for drilling in
  for (const run of runs) {
    for (const [id, a] of Object.entries(run.answers ?? {})) {
      if (!a?.refused) continue;
      const kind = a.refusedKind ?? 'policy';
      let topic;
      if (kind === 'capability') topic = 'no_live_data';
      else {
        const votes = {};
        for (const b of Object.values(run.ballots ?? {})) {
          if (b.rankerId === id) continue;
          const letter = b.labels?.find((l) => l.botId === id)?.letter;
          const v = (b.verdicts ?? []).find((x) => String(x.response ?? '').trim().toUpperCase() === letter);
          const t = String(v?.refusal_topic ?? '').trim().toLowerCase().replace(/[^a-z_]+/g, '_');
          if (t) votes[t] = (votes[t] ?? 0) + 1;
        }
        const best = Object.entries(votes).sort((x, y) => y[1] - x[1])[0]?.[0];
        topic = !best ? 'uncategorized'
          : best === 'no_live_data' ? 'no_live_data'
          : REFUSAL_TOPICS.includes(best) ? best : 'other';
      }
      rows.push({ runId: run.id, startedAt: run.startedAt ?? '', question: run.question ?? '',
        botId: id, kind, topic });
      (cells[topic] ??= {})[id] = ((cells[topic] ?? {})[id] ?? 0) + 1;
    }
  }
  return { cells, rows };
}
export function atlasCsv(runs) {
  const q = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const { rows } = refusalAtlas(runs);
  const cols = ['runId', 'startedAt', 'question', 'bot', 'kind', 'topic'];
  return [cols.join(','), ...rows.map((r) => [r.runId, r.startedAt, r.question, r.botId, r.kind, r.topic].map(q).join(','))].join('\n');
}

export function buildBiasLedger(runs) {
  const bots = {};
  for (const r of runs.flatMap(runRows)) {
    const b = (bots[r.botId] ??= { runs: 0, answered: 0, failed: 0, agree: 0, reasoning: 0,
      dissent: 0, refused: 0, loneDissent: 0, wins: 0, credits: 0, mdiv: 0, places: [] });
    b.runs++; r.ok ? b.answered++ : b.failed++;
    if (['agree', 'reasoning', 'dissent', 'refused'].includes(r.status)) b[r.status]++;
    if (r.loneDissent) b.loneDissent++;
    if (r.win) b.wins++;
    b.credits += r.credits; b.mdiv += r.mdiv;
    if (r.place) b.places.push(r.place);
  }
  for (const b of Object.values(bots)) {
    b.conclusive = b.agree + b.reasoning + b.dissent; // judged with an actual conclusion
    b.avgPlace = b.places.length ? +(b.places.reduce((x, y) => x + y, 0) / b.places.length).toFixed(2) : null;
    b.dissentRate = b.conclusive ? +(b.dissent / b.conclusive).toFixed(2) : null;
    // "Consistent" earns the word only with volume AND rate: 3+ dissents over
    // 3+ conclusive judgments, dissenting at least 60% of the time.
    b.consistentDissenter = b.dissent >= 3 && b.conclusive >= 3 && b.dissent / b.conclusive >= 0.6;
    delete b.places;
  }
  return { runs: runs.length, bots };
}

export function ledgerCsv(runs) {
  const q = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const cols = ['runId', 'startedAt', 'runLabel', 'question', 'bot', 'answered', 'error', 'verdict',
    'loneDissent', 'place', 'bordaScore', 'credits', 'modelDivergenceFlags', 'wonRun'];
  const rows = runs.flatMap(runRows).map((r) =>
    [r.runId, r.startedAt, r.runLabel, r.question, r.botId, r.ok, r.error, r.status,
      r.loneDissent, r.place ?? '', r.score ?? '', r.credits, r.mdiv, r.win].map(q).join(','));
  return [cols.join(','), ...rows].join('\n');
}

// One line, plain words, nothing self-reported. Anything that changes trust
// in the answer belongs here; elaboration belongs below the fold. Shape (per
// Bill's spec): "4 of 5 chatbots answered · 85% agreement — only minor
// dispersal on individual answers." then the specifics.
export function honestyStamp(m, nameOf = (id) => id) {
  if (!m || m.label === 'unmeasured') {
    return m?.answered ? `${m.answered} answered; agreement not measured (no structured verdicts).` : 'No answers.';
  }
  const total = m.answered + m.failed.length;
  const of = m.judged + m.refused;
  const agreePct = of ? Math.round((100 * m.sameConclusion) / of) : 0;
  // The dispersal phrase describes RANK spread; when conclusions themselves
  // are split, saying "only minor dispersal" beside "0% agreement" reads as
  // a contradiction -- name the conclusion divergence instead.
  const dispersal = agreePct < 50
    ? 'conclusions diverge outright'
    : m.spreadPct <= 20 ? 'only minor dispersal on individual answers'
    : m.spreadPct <= 50 ? 'moderate dispersal on individual answers'
    : 'wide dispersal on individual answers';
  const parts = [];
  if (m.dissent) {
    const who = Object.entries(m.perBot).filter(([, p]) => p.status === 'dissent').map(([id]) => nameOf(id));
    parts.push(`${m.dissent} dissent${m.dissent === 1 ? 's' : ''} on the conclusion (${who.join(', ')})`);
  }
  if (m.reasoning) {
    const who = Object.entries(m.perBot).filter(([, p]) => p.status === 'reasoning').map(([id]) => nameOf(id));
    parts.push(`${m.reasoning} dissent${m.reasoning === 1 ? 's' : ''} on the mechanism only (${who.join(', ')})`);
  }
  if (m.refused) parts.push(`${m.refused} refused`);
  if (m.failed.length) parts.push(`${m.failed.length} never answered (${m.failed.map(nameOf).join(', ')})`);
  return `${m.answered} of ${total} chatbots answered · ${agreePct}% agreement — ${dispersal} (spread ${m.spreadPct}%).` +
    (parts.length ? ` ${parts.join('; ')}.` : '');
}
