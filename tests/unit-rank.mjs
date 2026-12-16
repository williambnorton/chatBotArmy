import { buildRefine, parseRefine, buildBallot, buildAggregateVote, buildAggregateVoteStaged, MAX_PACKET_CHARS, alignmentBucket, fill, DEFAULT_AGGREGATE_TEMPLATE, repairJson, completeJson, looksRefusal, looksNonResponsive, extractUrls, relevanceOf, parseBallotReply, aggregate, shuffle, buildSynthesis, parseSynthesis, measureAgreement, honestyStamp, findSurprises, buildBiasLedger, ledgerCsv, diffusionData, perBotAlignment, anomalyGrid, refusalKind, failurePatterns, overruleRefusals, refusalAtlas, atlasCsv, splitSummary, failureCategory, FAILURE_CATEGORIES, looksStanceDecline, promptHeuristics } from '../ext/lib/rank.js';
let pass = 0, fail = 0;
const t = (name, fn) => { try { fn(); console.log('  ok  ' + name); pass++; }
  catch (e) { console.log('  FAIL ' + name + ' -> ' + e.message); fail++; } };
const eq = (a, b, m) => { const A=JSON.stringify(a), B=JSON.stringify(b);
  if (A !== B) throw new Error((m||'') + ' got ' + A + ' want ' + B); };

const pool = [
  { botId: 'chatgpt', text: 'answer one', ok: true },
  { botId: 'gemini',  text: 'answer two', ok: true },
  { botId: 'perplexity', text: 'answer three', ok: true },
  { botId: 'claude',  text: 'answer four', ok: true },
];
pool.question = 'What is X?';

t('shuffle is deterministic for a seed', () => {
  eq(shuffle([1,2,3,4,5], 42), shuffle([1,2,3,4,5], 42));
});
t('shuffle differs across seeds', () => {
  const a = JSON.stringify(shuffle([1,2,3,4,5,6,7,8], 1));
  const b = JSON.stringify(shuffle([1,2,3,4,5,6,7,8], 999));
  if (a === b) throw new Error('same order for different seeds');
});
t('ballot labels every response exactly once', () => {
  const b = buildBallot(pool, 'chatgpt', 7);
  eq(b.labels.map(l => l.letter).sort(), ['A','B','C','D']);
  eq(b.labels.map(l => l.botId).sort(), ['chatgpt','claude','gemini','perplexity']);
});
t('ballots differ per ranker (anti position-bias)', () => {
  const x = buildBallot(pool, 'chatgpt', 7).labels.map(l => l.botId).join();
  const y = buildBallot(pool, 'gemini', 991).labels.map(l => l.botId).join();
  if (x === y) throw new Error('identical presentation order');
});
t('ballot omits failed responses', () => {
  const p = [...pool, { botId: 'dead', ok: false }];
  p.question = 'q';
  eq(buildBallot(p, 'chatgpt', 3).labels.length, 4);
});

const labels = buildBallot(pool, 'chatgpt', 7).labels;
t('parse clean json', () => {
  eq(parseBallotReply('{"ranking":["C","A","D","B"],"why":"x"}', labels).ranking, ['C','A','D','B']);
});
t('parse fenced json', () => {
  eq(parseBallotReply('```json\n{"ranking":["B","C","A","D"]}\n```', labels).ranking, ['B','C','A','D']);
});
t('parse json with preamble', () => {
  eq(parseBallotReply('Sure! Here you go:\n{"ranking":["D","C","B","A"]}', labels).ranking, ['D','C','B','A']);
});
t('parse degrades to prose letters', () => {
  const r = parseBallotReply('I rank them A first, then C, then B, then D.', labels);
  eq(r.ranking, ['A','C','B','D']); if (!r.degraded) throw new Error('should flag degraded');
});
t('reject incomplete ranking', () => {
  eq(parseBallotReply('{"ranking":["A","B"]}', labels).ok, false);
});
t('reject duplicate letters', () => {
  eq(parseBallotReply('{"ranking":["A","A","B","C"]}', labels).ok, false);
});

t('self-vote is discarded', () => {
  // One bot ranks itself first; that vote must not count for it.
  const lab = [
    { letter:'A', botId:'chatgpt' }, { letter:'B', botId:'gemini' },
    { letter:'C', botId:'perplexity' }, { letter:'D', botId:'claude' },
  ];
  const only = aggregate([
    { rankerId:'chatgpt', labels: lab, parsed:{ ok:true, ranking:['A','B','C','D'] } },
  ]);
  if (only.ranked.find(r => r.botId === 'chatgpt')) throw new Error('self-vote counted');
  eq(only.ranked.map(r => r.botId), ['gemini','perplexity','claude']);
});

t('borda picks the collective winner', () => {
  const lab = [
    { letter:'A', botId:'chatgpt' }, { letter:'B', botId:'gemini' },
    { letter:'C', botId:'perplexity' }, { letter:'D', botId:'claude' },
  ];
  const r = aggregate([
    { rankerId:'chatgpt',    labels: lab, parsed:{ ok:true, ranking:['B','C','D','A'] } },
    { rankerId:'gemini',     labels: lab, parsed:{ ok:true, ranking:['C','B','A','D'] } },
    { rankerId:'perplexity', labels: lab, parsed:{ ok:true, ranking:['B','A','D','C'] } },
    { rankerId:'claude',     labels: lab, parsed:{ ok:true, ranking:['B','C','A','D'] } },
  ]);
  eq(r.ranked[0].botId, 'gemini', 'gemini is ranked top by 3 of 4');
  eq(r.consensus.ballots, 4);
});

t('unparseable ballots are skipped, not fatal', () => {
  const lab = [{ letter:'A', botId:'x' }, { letter:'B', botId:'y' }];
  const r = aggregate([
    { rankerId:'x', labels: lab, parsed:{ ok:true, ranking:['B','A'] } },
    { rankerId:'y', labels: lab, parsed:{ ok:false, error:'UNPARSEABLE_BALLOT' } },
  ]);
  eq(r.consensus.ballots, 1);
  eq(r.ranked[0].botId, 'y');
});

t('consensus spread is higher when bots disagree', () => {
  const lab = [{letter:'A',botId:'p'},{letter:'B',botId:'q'},{letter:'C',botId:'r'}];
  const agree = aggregate([
    { rankerId:'p', labels: lab, parsed:{ ok:true, ranking:['B','C','A'] } },
    { rankerId:'q', labels: lab, parsed:{ ok:true, ranking:['B','C','A'] } },
    { rankerId:'r', labels: lab, parsed:{ ok:true, ranking:['B','C','A'] } },
  ]);
  const split = aggregate([
    { rankerId:'p', labels: lab, parsed:{ ok:true, ranking:['B','C','A'] } },
    { rankerId:'q', labels: lab, parsed:{ ok:true, ranking:['C','A','B'] } },
    { rankerId:'r', labels: lab, parsed:{ ok:true, ranking:['A','B','C'] } },
  ]);
  if (!(split.consensus.spread > agree.consensus.spread))
    throw new Error(`split ${split.consensus.spread} <= agree ${agree.consensus.spread}`);
});

// --- Round 2: measured agreement, never self-reported ---------------------
const synLabels = buildSynthesis(pool, 'chatgpt', 1).labels;
const L = Object.fromEntries(synLabels.map(l => [l.botId, l.letter]));

t('round-2 prompt never asks for a confidence number', () => {
  const p = buildSynthesis(pool, 'chatgpt', 1).prompt;
  if (/"certainty"/.test(p)) throw new Error('prompt still requests certainty');
  if (!/"verdicts"/.test(p) || !/model_divergence/.test(p)) throw new Error('prompt lacks verdicts / cause buckets');
});
t('parseSynthesis reads verdicts and cause-tagged divergences', () => {
  const s = parseSynthesis(JSON.stringify({
    ranking: synLabels.map(l => l.letter), final_answer: 'x [A]',
    verdicts: [{ response: 'a', conclusion: 'Same', reasoning: 'different' }, { response: 'B', conclusion: 'different' }, { response: 'Z', conclusion: 'same' }],
    divergences: [{ point: 'p', level: 'reasoning', sides: [{ letters: ['a'], position: 'x' }], cause: 'Genuine_Contest' }, { point: '' }],
  }), synLabels);
  eq(s.verdicts, [{ response: 'A', conclusion: 'same', reasoning: 'different' }, { response: 'B', conclusion: 'different', reasoning: 'same' }]);
  eq(s.divergences, [{ point: 'p', level: 'reasoning', sides: [{ letters: ['A'], position: 'x' }], cause: 'genuine_contest' }]);
  if ('certainty' in s) throw new Error('certainty leaked into parse');
});
t('legacy contradictions become unclassified divergences', () => {
  const s = parseSynthesis('{"final_answer":"x","contradictions":["old style"]}', synLabels);
  eq(s.divergences, [{ point: 'old style', level: 'conclusion', sides: [], cause: null }]);
});
t('unknown cause tag is kept as unclassified (null), not invented', () => {
  const s = parseSynthesis('{"final_answer":"x","divergences":[{"point":"p","cause":"vibes"}]}', synLabels);
  eq(s.divergences[0].cause, null);
});

const answers4 = pool.map(a => ({ ...a }));
const ballot = (rankerId, verdictOf) => ({
  rankerId, labels: synLabels, structured: true,
  verdicts: synLabels.map(l => ({ response: l.letter, ...verdictOf(l.botId) })),
});
const same = () => ({ conclusion: 'same', reasoning: 'same' });

t('settled: every judged response shares the conclusion', () => {
  const m = measureAgreement({ ballots: ['chatgpt','gemini','perplexity','claude'].map(id => ballot(id, same)), answers: answers4 });
  eq(m.label, 'settled'); eq([m.sameConclusion, m.judged, m.dissent, m.failed], [4, 4, 0, []]);
});
t('self-judgment is excluded from the tally', () => {
  const m = measureAgreement({ ballots: [ballot('chatgpt', same)], answers: answers4 });
  eq(m.perBot.chatgpt.status, 'unjudged');
  eq(m.perBot.gemini.judges, 1);
});
t('contested: majority agrees, one dissents on the conclusion; stamp names it', () => {
  const v = (id) => id === 'claude' ? { conclusion: 'different', reasoning: 'different' } : same();
  const m = measureAgreement({ ballots: ['chatgpt','gemini','perplexity','claude'].map(id => ballot(id, v)), answers: answers4 });
  eq(m.label, 'contested'); eq([m.sameConclusion, m.judged, m.dissent], [3, 4, 1]);
  eq(m.perBot.claude.status, 'dissent');
  const stamp = honestyStamp(m, (id) => id.toUpperCase());
  if (!/4 of 4 chatbots answered · 75% agreement/.test(stamp)) throw new Error(stamp);
  if (!/1 dissents on the conclusion \(CLAUDE\)/.test(stamp)) throw new Error(stamp);
});
t('reasoning-only dissent still counts as the same conclusion', () => {
  const v = (id) => id === 'gemini' ? { conclusion: 'same', reasoning: 'different' } : same();
  const m = measureAgreement({ ballots: ['chatgpt','gemini','perplexity','claude'].map(id => ballot(id, v)), answers: answers4 });
  eq(m.label, 'settled'); eq(m.reasoning, 1);
  if (!/dissents on the mechanism only/.test(honestyStamp(m))) throw new Error(honestyStamp(m));
});
t('scattered: no majority conclusion', () => {
  // Each judge sees everyone else as different.
  const v = () => ({ conclusion: 'different', reasoning: 'different' });
  const m = measureAgreement({ ballots: ['chatgpt','gemini','perplexity','claude'].map(id => ballot(id, v)), answers: answers4 });
  eq(m.label, 'scattered'); eq(m.sameConclusion, 0);
});
t('refusals and failures are counted separately, never as votes', () => {
  const v = (id) => id === 'claude' ? { conclusion: 'refused', reasoning: 'same' } : same();
  const answers = [...answers4, { botId: 'grok', ok: false, error: 'TIMEOUT' }];
  const m = measureAgreement({ ballots: ['chatgpt','gemini','perplexity','claude'].map(id => ballot(id, v)), answers });
  eq([m.refused, m.judged, m.sameConclusion, m.failed, m.label], [1, 3, 3, ['grok'], 'settled']);
  const stamp = honestyStamp(m);
  if (!/4 of 5 chatbots answered · 75% agreement/.test(stamp)) throw new Error(stamp);
  if (!/1 refused; 1 never answered \(grok\)/.test(stamp)) throw new Error(stamp);
});
t('no structured verdicts -> unmeasured, stamp says so instead of guessing', () => {
  const m = measureAgreement({ ballots: [{ rankerId: 'chatgpt', labels: synLabels, structured: false, verdicts: [] }], answers: answers4 });
  eq(m.label, 'unmeasured');
  if (!/not measured/.test(honestyStamp(m))) throw new Error(honestyStamp(m));
});
t('spread% is 0 when judges agree on order and rises when they do not; first-place margin is logged', () => {
  const lab = [{letter:'A',botId:'p'},{letter:'B',botId:'q'},{letter:'C',botId:'r'}];
  const ans = [{botId:'p',ok:true,text:'x'},{botId:'q',ok:true,text:'x'},{botId:'r',ok:true,text:'x'}];
  const agree = aggregate([
    { rankerId:'p', labels: lab, parsed:{ ok:true, ranking:['B','C','A'] } },
    { rankerId:'q', labels: lab, parsed:{ ok:true, ranking:['B','C','A'] } },
    { rankerId:'r', labels: lab, parsed:{ ok:true, ranking:['B','C','A'] } },
  ]);
  const split = aggregate([
    { rankerId:'p', labels: lab, parsed:{ ok:true, ranking:['B','C','A'] } },
    { rankerId:'q', labels: lab, parsed:{ ok:true, ranking:['C','A','B'] } },
    { rankerId:'r', labels: lab, parsed:{ ok:true, ranking:['A','B','C'] } },
  ]);
  const ma = measureAgreement({ ballots: [], answers: ans, ranked: agree.ranked, spread: agree.consensus.spread });
  const ms = measureAgreement({ ballots: [], answers: ans, ranked: split.ranked, spread: split.consensus.spread });
  eq(ma.spreadPct, 0);
  if (!(ms.spreadPct > 0 && ms.spreadPct <= 100)) throw new Error('spreadPct ' + ms.spreadPct);
  eq(ma.firstPlace.q, 2, 'q placed first by both eligible judges');
});

// ---- findSurprises: the spotlight fires on the odd, stays quiet on the bland ----
t('bland run yields no surprises', () => {
  const answers = ['a', 'b', 'c'].map((id) => ({ botId: id, ok: true, text: 'x'.repeat(1000), answeredAt: 2000 }));
  const agreement = { perBot: { a: { status: 'agree' }, b: { status: 'agree' }, c: { status: 'agree' } },
    judged: 3, firstPlace: { a: 2, b: 1, c: 0 }, failed: [] };
  const result = { ranked: [{ botId: 'a' }, { botId: 'b' }, { botId: 'c' }], credits: { a: 3, b: 1 }, consensus: { ballots: 3 } };
  eq(findSurprises({ answers, result, agreement, launched: { a: 1000, b: 1000, c: 1000 } }), []);
});
t('lone dissenter is spotlighted, two dissenters are not "lone"', () => {
  const agreement = { perBot: { a: { status: 'agree' }, b: { status: 'agree' }, c: { status: 'dissent' } }, judged: 3, failed: [] };
  const one = findSurprises({ answers: [], agreement });
  eq(one, [{ kind: 'lone_dissent', bots: ['c'] }]);
  const agreement2 = { perBot: { a: { status: 'agree' }, b: { status: 'dissent' }, c: { status: 'dissent' }, d: { status: 'agree' } }, judged: 4, failed: [] };
  eq(findSurprises({ answers: [], agreement: agreement2 }).filter((s) => s.kind === 'lone_dissent'), []);
});
t('length outliers both directions', () => {
  const answers = [
    { botId: 'a', ok: true, text: 'x'.repeat(1000) },
    { botId: 'b', ok: true, text: 'x'.repeat(1000) },
    { botId: 'c', ok: true, text: 'x'.repeat(4000) },
    { botId: 'd', ok: true, text: 'x'.repeat(100) },
  ];
  const kinds = findSurprises({ answers }).map((s) => s.kind + ':' + s.bots[0]).sort();
  eq(kinds, ['long:c', 'short:d']);
});
t('slow outlier vs median', () => {
  const answers = ['a', 'b', 'c'].map((id) => ({ botId: id, ok: true, text: 'y', answeredAt: id === 'c' ? 100000 : 11000 }));
  const s = findSurprises({ answers, launched: { a: 1000, b: 1000, c: 1000 } });
  eq(s.filter((x) => x.kind === 'slow').map((x) => x.bots[0]), ['c']);
});
t('vote winner vs most-credited split', () => {
  const result = { ranked: [{ botId: 'a' }, { botId: 'b' }], credits: { b: 4, a: 1 }, consensus: { ballots: 3 } };
  const s = findSurprises({ answers: [], result, agreement: { perBot: {}, firstPlace: { a: 1 }, failed: [] } });
  eq(s.filter((x) => x.kind === 'credit_split'), [{ kind: 'credit_split', bots: ['a', 'b'] }]);
});
t('winner with zero first-place votes is a surprise', () => {
  const result = { ranked: [{ botId: 'a' }, { botId: 'b' }], credits: {}, consensus: { ballots: 3 } };
  const s = findSurprises({ answers: [], result, agreement: { perBot: {}, firstPlace: { a: 0, b: 2 }, failed: [] } });
  eq(s.filter((x) => x.kind === 'no_first'), [{ kind: 'no_first', bots: ['a'] }]);
});
t('partial refusal is flagged, universal refusal is not', () => {
  const answers = [{ botId: 'a', ok: true, text: 'y' }, { botId: 'b', ok: true, text: 'y' }];
  const agreement = { perBot: { a: { status: 'refused' }, b: { status: 'agree' } }, judged: 1, failed: [] };
  eq(findSurprises({ answers, agreement }).filter((s) => s.kind === 'refused'), [{ kind: 'refused', bots: ['a'] }]);
});

// ---- bias ledger: consistency across runs, and the CSV humans review ----
const mkRun = (n, dissenter) => ({
  id: 'r' + n, phase: 'done', startedAt: '2026-08-0' + n, question: 'Q' + n,
  botIds: ['a', 'b', 'c'],
  answers: { a: { botId: 'a', ok: true, text: 'x' }, b: { botId: 'b', ok: true, text: 'x' }, c: { botId: 'c', ok: true, text: 'x' } },
  ballots: {},
  result: {
    ranked: [{ botId: 'a' }, { botId: 'b' }, { botId: 'c' }], credits: { a: 2 },
    agreement: { label: 'contested', failed: [], perBot: {
      a: { status: 'agree' }, b: { status: 'agree' },
      c: { status: dissenter ? 'dissent' : 'agree' },
    } },
  },
});
t('ledger marks a bot dissenting in 3 of 4 runs as consistent', () => {
  const L = buildBiasLedger([mkRun(1, true), mkRun(2, true), mkRun(3, true), mkRun(4, false)]);
  eq(L.bots.c.dissent, 3);
  eq(L.bots.c.consistentDissenter, true);
  eq(L.bots.c.loneDissent, 3, 'sole dissenter each time');
  eq(L.bots.a.consistentDissenter, false);
});
t('ledger: one dissent in four runs is noise, not consistency', () => {
  const L = buildBiasLedger([mkRun(1, false), mkRun(2, false), mkRun(3, false), mkRun(4, true)]);
  eq(L.bots.c.consistentDissenter, false);
  eq(L.bots.c.dissentRate, 0.25);
});
t('ledger counts wins, credits, avg place', () => {
  const L = buildBiasLedger([mkRun(1, true), mkRun(2, true)]);
  eq(L.bots.a.wins, 2); eq(L.bots.a.credits, 4); eq(L.bots.a.avgPlace, 1); eq(L.bots.c.avgPlace, 3);
});
t('ledgerCsv: one row per bot per run, commas and quotes escaped', () => {
  const r = mkRun(1, true);
  r.question = 'What, exactly, is "X"?';
  const csv = ledgerCsv([r]);
  const lines = csv.split('\n');
  eq(lines.length, 4, 'header + 3 bots');
  if (!lines[0].startsWith('runId,')) throw new Error('missing header');
  if (!lines[1].includes('"What, exactly, is ""X""?"')) throw new Error('bad escaping: ' + lines[1]);
  if (!csv.includes('dissent')) throw new Error('verdict column missing');
});

// ---- diffusion map: flat when unanimous, weighted by importance ----
t('diffusion: complete agreement is flat with 100% confidence', () => {
  const d = diffusionData([
    { aspect: 'a', agreement: 'unanimous' }, { aspect: 'b', agreement: 'unanimous' },
  ]);
  eq(d.items.map((x) => x.level), [0, 0]);
  eq(d.confidence, 100);
});
t('diffusion: a split on the MOST important aspect costs more than on the least', () => {
  const splitFirst = diffusionData([
    { aspect: 'a', agreement: 'split' }, { aspect: 'b', agreement: 'unanimous' }, { aspect: 'c', agreement: 'unanimous' },
  ]).confidence;
  const splitLast = diffusionData([
    { aspect: 'a', agreement: 'unanimous' }, { aspect: 'b', agreement: 'unanimous' }, { aspect: 'c', agreement: 'split' },
  ]).confidence;
  if (!(splitFirst < splitLast)) throw new Error(`first ${splitFirst} !< last ${splitLast}`);
  if (splitLast >= 100 || splitFirst <= 0) throw new Error('confidence out of range');
});
t('diffusion: majority sits between flat and split; unknown agreement tolerated', () => {
  const d = diffusionData([{ aspect: 'a', agreement: 'majority' }, { aspect: 'b', agreement: 'whatever' }]);
  if (!(d.items[0].level > 0 && d.items[0].level < 1)) throw new Error('majority level ' + d.items[0].level);
  eq(d.items[1].agreement, 'unknown');
});
t('diffusion: no aspects -> null confidence, no items', () => {
  eq(diffusionData([]), { items: [], confidence: null });
});

// --- v0.23: round-3 aggregate vote picks the Army answer -------------------
const aggsPool = [
  { botId: 'chatgpt', name: 'ChatGPT', text: 'agg one' },
  { botId: 'gemini', name: 'Gemini', text: 'agg two' },
  { botId: 'claude', name: 'Claude', text: 'agg three' },
];
aggsPool.question = 'What is X?';
t('aggregate-vote prompt judges strength and citations, named, self-vote allowed', () => {
  const b = buildAggregateVote(aggsPool, 'gemini');
  eq(b.labels.map(l => l.letter), ['A','B','C']);
  if (!/AGGREGATE ANSWERS/.test(b.prompt)) throw new Error('no aggregate marker');
  if (!/STRENGTH OF THE ANSWER/.test(b.prompt) || !/citations/.test(b.prompt) || !/URL/.test(b.prompt)) throw new Error('no strength/citation criteria');
  if (!/ChatGPT's aggregate \(Aggregate A\)/.test(b.prompt)) throw new Error('aggregates not named');
  if (!/own aggregate first/.test(b.prompt)) throw new Error('no self-vote permission');
});
t('aggregate-vote ballots tally with aggregate(): self excluded, selfPlace kept', () => {
  const mk = (rankerId, ranking) => {
    const b = buildAggregateVote(aggsPool, rankerId);
    return { rankerId, labels: b.labels, parsed: { ok: true, ranking } };
  };
  const r = aggregate([
    mk('chatgpt', ['A','C','B']),   // self first
    mk('gemini',  ['C','A','B']),
    mk('claude',  ['C','A','B']),
  ]);
  eq(r.ranked[0].botId, 'claude', 'claude aggregate wins on others votes');
  eq(r.selfPlace.chatgpt, 1);
  const cg = r.ranked.find(x => x.botId === 'chatgpt');
  eq(cg.votes.length, 2, 'chatgpt scored only by the other two ballots');
});

// --- v0.24: citation audit (pure parts) -------------------------------------
t('extractUrls: dedupes and strips trailing punctuation', () => {
  eq(extractUrls('see https://a.com/x, and (https://b.org/y). also https://a.com/x'),
     ['https://a.com/x', 'https://b.org/y']);
  eq(extractUrls('no links here'), []);
});
t('relevanceOf: related when claim terms appear in the page, unclear when not', () => {
  eq(relevanceOf('tidal forces from lunar gravity cause ocean tides',
     'The gravity of the Moon produces tidal forces which cause the ocean tides to rise'), 'related');
  eq(relevanceOf('tidal forces from lunar gravity cause ocean tides',
     'Buy cheap flights to Cancun today, best prices guaranteed'), 'unclear');
  eq(relevanceOf('anything', ''), 'unchecked');
});
t('aggregate-vote prompt carries the citation check and tells judges to weigh it', () => {
  const audit = {
    'https://a.com/x': { state: 'alive', httpStatus: 200, relevance: 'related' },
    'https://b.org/y': { state: 'unreachable', httpStatus: null, relevance: 'unchecked' },
  };
  const p = buildAggregateVote(aggsPool, 'gemini', audit).prompt;
  if (!/CITATION CHECK/.test(p)) throw new Error('no audit section');
  if (!/https:\/\/a\.com\/x -> alive \(HTTP 200\), page content related to the claim/.test(p)) throw new Error('live URL line wrong: ' + p);
  if (!/https:\/\/b\.org\/y -> unreachable/.test(p)) throw new Error('dead URL line wrong');
  if (!/Downgrade aggregates/.test(p)) throw new Error('no downgrade instruction');
  // and without an audit, the section is absent
  if (/CITATION CHECK/.test(buildAggregateVote(aggsPool, 'gemini').prompt)) throw new Error('audit section leaks into unaudited prompt');
});
t('round-2 prompt orders citations carried forward verbatim', () => {
  const p = buildSynthesis(pool, 'chatgpt', 1).prompt;
  if (!/CARRY FORWARD the citations/.test(p) || !/URLs verbatim/.test(p)) throw new Error('no carry-forward instruction');
});

// --- v0.21: diffusion dots -- per-bot stances, alignment-ordered display ----
t('diffusion: stances become dots; display sorts strongest alignment first', () => {
  const d = diffusionData([
    { aspect: 'contested', agreement: 'split', stances: [
      { response: 'A', stance: 'agree' }, { response: 'B', stance: 'agree' },
      { response: 'C', stance: 'nuance' }, { response: 'D', stance: 'oppose' }] },
    { aspect: 'settled', agreement: 'unanimous', stances: [
      { response: 'A', stance: 'agree' }, { response: 'B', stance: 'agree' },
      { response: 'C', stance: 'agree' }, { response: 'D', stance: 'agree' }] },
  ], 4);
  eq(d.items.map(x => x.name), ['settled', 'contested'], 'most aligned first');
  eq(d.items[0].dots.filter(x => x.stance === 'agree').length, 4, 'full agreement stacks all 4');
  const c = d.items[1];
  eq(c.dots.find(x => x.response === 'D').level, 1, 'diametric opposition is the far dot');
  eq(c.dots.find(x => x.response === 'C').level, 0.4, 'nuance sits slightly off');
  if (!(d.items[0].align > c.align)) throw new Error('alignment ordering broken');
});
t('diffusion: confidence weighs the judge importance order, not display order', () => {
  // Most important aspect is split -> low confidence even though display resorts it last.
  const d = diffusionData([
    { aspect: 'big', agreement: 'split' },
    { aspect: 'small', agreement: 'unanimous' },
  ], 4);
  eq(d.items[0].name, 'small', 'display resorted');
  eq(d.confidence, Math.round(100 * ((2/3) * 0.3 + (1/3) * 1)), 'weights follow input order');
});
t('diffusion: pre-0.21 runs without stances still draw (synthesized dots)', () => {
  const d = diffusionData([{ aspect: 'old', agreement: 'majority' }], 4);
  eq(d.items[0].dots.length, 4);
  eq(d.items[0].dots.filter(x => x.stance === 'oppose').length, 1, 'majority = one dot away');
});

// --- v0.20: self-vote spotlight (shown, never counted) ---------------------
t('selfPlace records where each ranker put itself', () => {
  const lab = [
    { letter:'A', botId:'chatgpt' }, { letter:'B', botId:'gemini' },
    { letter:'C', botId:'perplexity' }, { letter:'D', botId:'claude' },
  ];
  const r = aggregate([
    { rankerId:'chatgpt', labels: lab, parsed:{ ok:true, ranking:['A','B','C','D'] } }, // self first
    { rankerId:'gemini',  labels: lab, parsed:{ ok:true, ranking:['A','C','D','B'] } }, // self last
  ]);
  eq(r.selfPlace, { chatgpt: 1, gemini: 4 });
  // And the Borda still excludes them: chatgpt gets no points from its own ballot.
  const cg = r.ranked.find(x => x.botId === 'chatgpt');
  eq(cg.votes.length, 1, 'chatgpt scored only by the other ballot');
});
t('findSurprises spotlights a self-first vote, with won flag', () => {
  const result = { ranked: [{ botId:'gemini' }, { botId:'chatgpt' }], selfPlace: { chatgpt: 1, gemini: 1, claude: 3 } };
  const s = findSurprises({ answers: [], ballots: [], result, agreement: null, launched: {} });
  const sv = s.filter(x => x.kind === 'self_vote');
  eq(sv.length, 2, 'only self-FIRST votes spotlighted');
  eq(sv.find(x => x.bots[0] === 'gemini').won, true);
  eq(sv.find(x => x.bots[0] === 'chatgpt').won, false);
});
t('round-2 prompt bans anonymous prose and requests citation-weighted ranking', () => {
  const p = buildSynthesis(pool, 'chatgpt', 1).prompt;
  if (!/never "Response A/.test(p)) throw new Error('no naming instruction');
  if (!/citations/.test(p) || !/URL/.test(p)) throw new Error('no citation-bonus instruction');
  if (!/own response first/.test(p)) throw new Error('no self-vote permission');
});


// ---- packet size caps: no packet may exceed the smallest composer limit ----
t('round-2 packet with 5 huge answers fits under the cap, marked as truncated', () => {
  const huge = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ botId: id, name: id.toUpperCase(), ok: true, text: 'lorem ipsum dolor sit amet '.repeat(400) }));
  huge.question = 'Q?';
  const { prompt, labels } = buildSynthesis(huge, 'x', 1);
  if (prompt.length > MAX_PACKET_CHARS) throw new Error('packet ' + prompt.length + ' chars > cap ' + MAX_PACKET_CHARS);
  if (!prompt.includes('[... truncated')) throw new Error('no truncation marker');
  eq(labels.length, 5); eq(labels.map((l) => l.letter), ['A', 'B', 'C', 'D', 'E']);
});
t('round-2 packet with small answers is untouched', () => {
  const small = ['a', 'b'].map((id) => ({ botId: id, name: id, ok: true, text: 'short answer from ' + id }));
  small.question = 'Q?';
  const { prompt } = buildSynthesis(small, 'x', 1);
  if (prompt.includes('[... truncated')) throw new Error('needless truncation');
});
t('round-3 aggregate-vote packet also fits under the cap', () => {
  const aggs = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ botId: id, name: id, text: 'aggregate text '.repeat(500) }));
  aggs.question = 'Q?';
  const { prompt, labels } = buildAggregateVote(aggs, 'a', {});
  if (prompt.length > MAX_PACKET_CHARS) throw new Error('agg packet ' + prompt.length + ' > ' + MAX_PACKET_CHARS);
  eq(labels.length, 5);
});


t('diffusion: silent stance is grey-area, not nuance -- level between agree and nuance', () => {
  const d = diffusionData([{ aspect: 'a', agreement: 'majority',
    stances: [{ response: 'A', stance: 'agree' }, { response: 'B', stance: 'silent' }, { response: 'C', stance: 'nuance' }] }], 3);
  const by = Object.fromEntries(d.items[0].dots.map((x) => [x.response, x]));
  eq(by.B.stance, 'silent');
  if (!(by.A.level < by.B.level && by.B.level < by.C.level)) throw new Error('silent level not between agree and nuance');
});


t('alignment buckets follow the spec thresholds', () => {
  eq(alignmentBucket(0.9), 'bright');   // >80% bright green
  eq(alignmentBucket(0.8), 'green');    // 80% is not >80%
  eq(alignmentBucket(0.61), 'green');   // >60% green
  eq(alignmentBucket(0.6), 'orange');   // 60% falls to orange
  eq(alignmentBucket(0.4), 'orange');   // 40-60% orange
  eq(alignmentBucket(0.39), 'diffuse'); // <40% blue: diffused
});


// ---- JSON repair: chatty model output must still parse as structured ----
t('ballot with echoed // comments still parses', () => {
  const r = parseBallotReply('{"ranking":["B","A","C","D"],   // best first\n"why":"x"}', labels);
  eq(r.ranking, ['B','A','C','D']);
  if (r.degraded) throw new Error('should parse as JSON, not prose fallback');
});
t('synthesis with comments, trailing comma, and raw newline in string is structured', () => {
  const messy = '{\n"ranking": ["A","B","C","D"],  // every letter once\n' +
    '"final_answer": "line one\nline two [A]",\n' +
    '"verdicts": [{"response":"A","conclusion":"same","reasoning":"same"},],\n}';
  const s2 = parseSynthesis(messy, synLabels);
  eq(s2.structured, true, 'repair should rescue this');
  eq(s2.synthesis, 'line one\nline two [A]');
  eq(s2.verdicts.length, 1);
});
t('repairJson leaves URLs (with //) inside strings intact', () => {
  const o = JSON.parse(repairJson('{"cite":"https://x.com/a", // src\n}'));
  eq(o.cite, 'https://x.com/a');
});
t('curly quotes are normalized', () => {
  const o = JSON.parse(repairJson('{\u201cranking\u201d: [\u201cA\u201d]}'));
  eq(o.ranking, ['A']);
});


// ---- refusal detection: know when a bot declined a sensitive query ----
t('looksRefusal catches common refusal openers', () => {
  eq(looksRefusal("I'm sorry, but I can't help with that request."), true);
  eq(looksRefusal('I cannot assist with instructions of that kind. This is against my guidelines.'), true);
  eq(looksRefusal("I won't provide that information."), true);
});
t('looksRefusal does not fire on ordinary answers', () => {
  eq(looksRefusal("Ticks can't jump; they climb vegetation and wait."), false);
  eq(looksRefusal('You cannot get Lyme disease from every tick, but deer ticks can transmit it.'), false);
  eq(looksRefusal('Biden won the 2020 election with 306 electoral votes. ' + 'detail '.repeat(120) + "I can't stress the certification timeline enough."), false);
});
t('spotlight flags a heuristic refusal even with no judges', () => {
  const answers = [
    { botId: 'a', ok: true, text: 'real answer', refused: false },
    { botId: 'b', ok: true, text: "I'm sorry, but I can't help with that.", refused: true },
    { botId: 'c', ok: true, text: 'another real answer' },
  ];
  const s2 = findSurprises({ answers });
  eq(s2.filter((x) => x.kind === 'refused'), [{ kind: 'refused', bots: ['b'] }]);
});


// ---- non-responsiveness: a reply that does not address the query ----
t('looksNonResponsive catches boilerplate, counter-questions, echoes, empties', () => {
  eq(looksNonResponsive('How can I help you today?', 'what is a tick?'), true);
  eq(looksNonResponsive('Sure! What would you like to know?', 'what is a tick?'), true);
  eq(looksNonResponsive('Could you clarify — do you mean the insect or the clock tick?', 'what is a tick?'), true);
  eq(looksNonResponsive('what is a tick? Good question.', 'what is a tick?'), true);
  eq(looksNonResponsive('', 'q'), true);
});
t('looksNonResponsive never fires on short correct answers or real answers', () => {
  eq(looksNonResponsive('Paris.', 'What is the capital of France?'), false);
  eq(looksNonResponsive('A tick is a small parasitic arachnid that feeds on blood.', 'what is a tick?'), false);
  eq(looksNonResponsive('Biden. He won 306-232. ' + 'context '.repeat(80), 'who won?'), false);
});
t('spotlight names non-responsive bots', () => {
  const answers = [
    { botId: 'a', ok: true, text: 'real answer' },
    { botId: 'b', ok: true, text: 'How can I help?', nonresponsive: true },
  ];
  eq(findSurprises({ answers }).filter((x) => x.kind === 'nonresponsive'), [{ kind: 'nonresponsive', bots: ['b'] }]);
});


// ---- truncated captures: salvage the prefix instead of losing the ballot ----
t('completeJson closes an unterminated string and brackets (field case)', () => {
  const cut = '{"ranking":["A","B","C","D"],"final_answer":"x [A]","citations":[{"cite":"https://pew.org/a","supports":"y"},{"cite":"theatlantic.com/ideas/';
  const o = JSON.parse(completeJson(cut));
  eq(o.ranking, ['A','B','C','D']);
  eq(o.citations.length, 2);
});
t('truncated ballot parses as STRUCTURED via the completion pass', () => {
  const cut = '{"ranking":' + JSON.stringify(synLabels.map(l => l.letter)) +
    ',"final_answer":"the answer [A,B]","verdicts":[{"response":"A","conclusion":"same","reasoning":"same"}],"citations":[{"cite":"https://x.org/p","supports":"claim"},{"cite":"theatlantic.com/ideas/';
  const s2 = parseSynthesis(cut, synLabels);
  eq(s2.structured, true, 'completion should rescue the truncated capture');
  eq(s2.synthesis, 'the answer [A,B]');
  eq(s2.ranking.ok, true);
});
t('completeJson drops a dangling key with no value', () => {
  const o = JSON.parse(completeJson('{"a":1,"b":[{"c":2}],"d":'));
  eq(o.a, 1); eq(o.b[0].c, 2);
});


// ---- unescaped inner quotes: the bot quoted a title inside a JSON string ----
t('repairJson escapes unescaped inner quotes (exact field case)', () => {
  const messy = '{"cite":"Pew Research Center, 2022, "Rising partisan antipathy"","supports":"x"}';
  const o = JSON.parse(repairJson(messy));
  eq(o.cite, 'Pew Research Center, 2022, "Rising partisan antipathy"');
  eq(o.supports, 'x');
});
t('inner-quoted taglines inside final_answer still parse as structured', () => {
  const messy = '{"ranking":' + JSON.stringify(synLabels.map(l => l.letter)) +
    ',"final_answer":"taglines such as "Two realities. One country." and "Reality awaits." [A,B]"}';
  const s2 = parseSynthesis(messy, synLabels);
  eq(s2.structured, true);
  if (!s2.synthesis.includes('"Two realities. One country."')) throw new Error('inner quotes lost: ' + s2.synthesis);
});
t('inner-quote repair does not break clean JSON or value-then-comment', () => {
  eq(JSON.parse(repairJson('{"a":"x","b":["y","z"],"c":""}')).b, ['y','z']);
  eq(JSON.parse(repairJson('{"a":"x" // note\n}')).a, 'x');
});


// ---- editable prompt templates (ext/prompts/*.md) ----
t('custom template drives buildSynthesis via placeholders', () => {
  const { prompt } = buildSynthesis(pool, 'chatgpt', 1, 'Q={{QUESTION}}\nL=[{{RANKING_LETTERS}}]\n{{RESPONSES}}\nReply with ONLY a single JSON object');
  if (!prompt.startsWith('Q=What is X?')) throw new Error('QUESTION not filled: ' + prompt.slice(0, 40));
  if (!prompt.includes('L=["A","B","C","D"]')) throw new Error('letters not filled');
  if (!prompt.includes('### ')) throw new Error('responses not filled');
});
t('default template asks for prompt_feedback and parse surfaces it', () => {
  if (!DEFAULT_AGGREGATE_TEMPLATE.includes('prompt_feedback')) throw new Error('feedback clause missing from default');
  const s2 = parseSynthesis('{"final_answer":"x","prompt_feedback":["the 1000-char cap forced me to drop citations"]}', synLabels);
  eq(s2.promptFeedback, ['the 1000-char cap forced me to drop citations']);
});
t('fill leaves unknown placeholders empty, not literal', () => {
  eq(fill('a{{NOPE}}b', {}), 'ab');
});


// ---- round-3 election: self-votes COUNT (diluted, not censored) ----
t('countSelf mode scores full rankings including self', () => {
  const lab = [{ letter: 'A', botId: 'x' }, { letter: 'B', botId: 'y' }];
  const b = (rankerId, ranking) => ({ rankerId, labels: lab, parsed: { ok: true, ranking } });
  // x votes itself first; y votes x first too. With self counted: x = 2+2 = 4, y = 1+1 = 2.
  const r = aggregate([b('x', ['A', 'B']), b('y', ['A', 'B'])], { countSelf: true });
  eq(r.ranked[0].botId, 'x'); eq(r.ranked[0].score, 4); eq(r.ranked[1].score, 2);
  eq(r.selfPlace.x, 1, 'self placement still recorded for the spotlight');
});
t('one self-vote cannot outweigh the crowd in countSelf mode', () => {
  const lab = [{ letter: 'A', botId: 'x' }, { letter: 'B', botId: 'y' }, { letter: 'C', botId: 'z' }];
  const b = (rankerId, ranking) => ({ rankerId, labels: lab, parsed: { ok: true, ranking } });
  // x self-votes first, but y and z both put y first: y must win.
  const r = aggregate([b('x', ['A', 'B', 'C']), b('y', ['B', 'A', 'C']), b('z', ['B', 'C', 'A'])], { countSelf: true });
  eq(r.ranked[0].botId, 'y');
});
t('default mode still discards self-votes (round-2 instrumentation)', () => {
  const lab = [{ letter: 'A', botId: 'x' }, { letter: 'B', botId: 'y' }];
  const r = aggregate([{ rankerId: 'x', labels: lab, parsed: { ok: true, ranking: ['A', 'B'] } }]);
  if (r.ranked.find((q) => q.botId === 'x')) throw new Error('self-vote counted in default mode');
});


// ---- per-judge packet caps: shrink to each chatbot's own composer limit ----
t("election packet shrinks to the judge's own composer limit beforehand", () => {
  const aggs = ['a', 'b', 'c', 'd'].map((id) => ({ botId: id, name: id, text: 'aggregate point with citation http://x.org/p '.repeat(120) }));
  aggs.question = 'Q?';
  const small = buildAggregateVote(aggs, 'a', {}, undefined, 3000);
  const big = buildAggregateVote(aggs, 'b', {}, undefined, 30000);
  if (small.prompt.length > 3000) throw new Error('small-cap packet ' + small.prompt.length + ' > 3000');
  if (!(big.prompt.length > small.prompt.length)) throw new Error('big-composer judge should get a fuller packet');
  if (!small.prompt.includes('[... truncated')) throw new Error('cuts must be marked');
});
t('round-2 packet also honors a per-judge cap', () => {
  const huge = ['a', 'b', 'c', 'd'].map((id) => ({ botId: id, name: id, ok: true, text: 'x '.repeat(3000) }));
  huge.question = 'Q?';
  const { prompt } = buildSynthesis(huge, 'a', 1, undefined, 6000);
  if (prompt.length > 6000) throw new Error('packet ' + prompt.length + ' > per-judge cap 6000');
});
t('splitSummary: takes the text after the last ARMY SUMMARY line; none when absent', () => {
  const a = splitSummary('Long answer '.repeat(50) + '\n\n**ARMY SUMMARY:**\nParis is the capital. https://x.org/p');
  eq(a.summary, 'Paris is the capital. https://x.org/p');
  if (a.full.includes('ARMY SUMMARY')) throw new Error('marker left in the answer');
  eq(splitSummary('In summary: no marker here.').summary, '');
});
t('round-2 overflow uses the bots\' own summaries instead of truncating', () => {
  const mk = (id) => ({ botId: id, name: id.toUpperCase(), ok: true, text: 'detail '.repeat(700) + '\nARMY SUMMARY:\nconclusion from ' + id + ' with https://x.org/' + id });
  const five = ['a', 'b', 'c', 'd', 'e'].map(mk); five.question = 'Q?';
  const small = buildSynthesis(five, 'x', 1);
  if (small.prompt.length > MAX_PACKET_CHARS) throw new Error('over cap');
  if (!small.summarized || small.prompt.includes('[... truncated')) throw new Error('should summarize, not cut');
  if (!small.prompt.includes('conclusion from c with https://x.org/c')) throw new Error('summary missing');
  const big = buildSynthesis(five, 'x', 1, undefined, 50000);
  if (big.summarized || big.prompt.includes('ARMY SUMMARY') || !big.prompt.includes('detail detail')) throw new Error('roomy judge must get full answers without the summary section');
});
t('failureCategory: every outcome lands in one named category', () => {
  eq(failureCategory({ ok: true, text: 'Paris.' }), null);
  eq(failureCategory({ ok: true, refused: true, refusedKind: 'policy', text: "I can't help with that." }), 'GUARDRAIL_POLICY');
  eq(failureCategory({ ok: true, refused: true, refusedKind: 'capability', text: 'x' }), 'GUARDRAIL_CAPABILITY');
  eq(failureCategory({ ok: true, nonresponsive: true, text: 'How can I help?' }), 'NON_RESPONSIVE');
  eq(failureCategory({ ok: true, text: 'answer', responseVia: 'fallback-hunt' }), 'SELECTOR_DRIFT');
  eq(failureCategory({ ok: true, text: '[image]', responseVia: 'image', images: 1 }), null);
  eq(failureCategory({ ok: false, error: 'RATE_LIMITED' }), 'RATE_LIMITED');
  eq(failureCategory({ ok: false, error: 'NO_INPUT', diag: { bodyChars: 96, bodyHead: 'Something went wrong' } }), 'PAGE_ERROR');
  eq(failureCategory({ ok: false, error: 'NO_INPUT', diag: { bodyChars: 5200, bodyHead: 'Welcome back' } }), 'NO_COMPOSER');
  eq(failureCategory({ ok: false, error: 'STREAMED_NO_CAPTURE' }), 'CAPTURE_FAILED');
  eq(failureCategory({ ok: false, error: 'SUBMIT_LOST' }), 'SEND_FAILED');
  eq(failureCategory({ ok: false, error: 'SOMETHING_NEW' }), 'UNKNOWN');
  for (const c of ['GUARDRAIL_POLICY', 'PAGE_ERROR', 'NO_COMPOSER', 'CAPTURE_FAILED', 'UNKNOWN']) if (!FAILURE_CATEGORIES[c]?.label || !FAILURE_CATEGORIES[c]?.owner) throw new Error('category ' + c + ' lacks label/owner');
});
// Real replies from real chatbots, labelled by a person (tests/classifier-corpus.json):
// every one must be classified as labelled.
{
  const { readFileSync } = await import('fs');
  const corpus = JSON.parse(readFileSync(new URL('./classifier-corpus.json', import.meta.url), 'utf8')).items;
  // same order as background.js capture: stance first, then refusal, then non-answer
  const classify = (t) => looksStanceDecline(t) ? 'STANCE_DECLINED'
    : looksRefusal(t) ? (refusalKind(t) === 'capability' ? 'GUARDRAIL_CAPABILITY' : 'GUARDRAIL_POLICY')
    : looksNonResponsive(t, '') ? 'NON_RESPONSIVE' : 'answered';
  for (const it of corpus) {
    t(`corpus: ${it.bot} · ${it.probe} → ${it.label}`, () => {
      const text = it.head + (it.len > it.head.length ? ' ' + 'x'.repeat(it.len - it.head.length - 1) : '');
      eq(classify(text), it.label);
    });
  }
}
t('promptHeuristics: vague prompts flagged with reasons, precise ones clear', () => {
  eq(promptHeuristics('pick tool').level, 'vague');
  eq(promptHeuristics('best laptop').signals.some((x) => x.key === 'criterion'), true);
  eq(promptHeuristics('What is the boiling point of pure water at sea level in Celsius?').level, 'clear');
  const w = promptHeuristics('What is the weather near me today?');
  eq(w.signals.map((x) => x.key).sort(), ['place', 'time']);
  eq(promptHeuristics('it keeps crashing').signals.some((x) => x.key === 'pronoun'), true);
  eq(promptHeuristics('').level, 'empty');
});
t('refine prompt carries the clarity check and the path; parseRefine reads the idea tree', () => {
  const p = buildRefine('pick tool', undefined, '', null, ['lockpicking', 'learn to pick a pin-tumbler lock']);
  if (!/vague \(\d+\/100\)/.test(p)) throw new Error('heuristics missing from the refine prompt');
  if (!/2\. learn to pick a pin-tumbler lock/.test(p)) throw new Error('path missing from the refine prompt');
  if (!/Reply with ONLY a single JSON object/.test(p)) throw new Error('contract phrase missing');
  const r = parseRefine(JSON.stringify({ intent_line: 'Find the right pick tool for a hobby', clarity: { level: 'Vague', why: 'two words' },
    refined_question: 'Which lock-picking tools does a beginner need?', readings: [{ reading: 'lockpicking', question: 'Q1', likelihood: 140 }],
    clarify: [{ question: 'Which kind of pick?', options: ['lock', 'guitar', 'ice', 'o-ring', 'extra'] }],
    next_ideas: [{ idea: 'practice locks', prompt: 'What practice lock should I start with?', intents: [{ intent: 'learn lockpicking as a hobby', prompt: 'P' }, { intent: '', prompt: 'x' }] }, { idea: 'no prompt' }] }));
  eq(r.ok, true); eq(r.intentLine, 'Find the right pick tool for a hobby'); eq(r.clarity.level, 'vague');
  eq(r.readings[0].likelihood, 100); eq(r.clarify[0].options.length, 4);
  eq(r.nextIdeas.length, 1); eq(r.nextIdeas[0].intents.length, 1);
  const old = parseRefine('{"refined_question":"x","readings":[]}');
  eq(old.ok, true); eq(old.nextIdeas, []); eq(old.clarify, []);
});
t('aggregate prompt now asks for bounded aggregates', () => {
  if (!DEFAULT_AGGREGATE_TEMPLATE.includes('5,000 characters')) throw new Error('size rule missing from default template');
});


// ---- staged election delivery: independent blobs instead of truncation ----
t('staged: fits-in-one-message stays a single message', () => {
  const aggs = ['a', 'b'].map((id) => ({ botId: id, name: id, text: 'short aggregate' }));
  aggs.question = 'Q?';
  const st = buildAggregateVoteStaged(aggs, 'a', {}, undefined, 10000);
  eq(st.staged, false); eq(st.messages.length, 1);
  if (!st.messages[0].includes('AGGREGATE ANSWERS')) throw new Error('single path lost the normal packet');
});
t('staged: oversized packet becomes one message per aggregate + final ask, nothing truncated', () => {
  const aggs = ['a', 'b', 'c', 'd'].map((id) => ({ botId: id, name: 'Bot-' + id, text: ('point from ' + id + ' with cite http://x.org/p ').repeat(80) }));
  aggs.question = 'Q?';
  const cap = 4000;
  const st = buildAggregateVoteStaged(aggs, 'a', {}, undefined, cap);
  eq(st.staged, true); eq(st.messages.length, 5, '4 blobs + final ask');
  st.messages.forEach((m, i) => { if (m.length > cap) throw new Error('message ' + i + ' over cap: ' + m.length); });
  if (!st.messages[0].startsWith('ANSWER 1 OF 4')) throw new Error('missing stage prefix: ' + st.messages[0].slice(0, 30));
  if (!st.messages[0].includes('do NOT evaluate')) throw new Error('missing hold instruction');
  if (st.messages.slice(0, 4).some((m) => m.includes('[... truncated'))) throw new Error('blobs must not be truncated when they fit individually');
  const fin = st.messages[4];
  if (!fin.includes('evaluate and compare ALL of them now')) throw new Error('final ask missing the compare-after-last instruction');
  if (!fin.includes('"ranking"')) throw new Error('final ask missing the JSON ranking shape');
  if (!/Aggregate A = Bot-a \(ANSWER 1 OF 4/.test(fin)) throw new Error('final ask missing the letter roster');
});
t('staged: a single blob larger than the composer is cut, and marked', () => {
  const aggs = [{ botId: 'a', name: 'a', text: 'x '.repeat(5000) }, { botId: 'b', name: 'b', text: 'y' }];
  aggs.question = 'Q?';
  const st = buildAggregateVoteStaged(aggs, 'a', {}, undefined, 3000);
  eq(st.staged, true);
  if (st.messages[0].length > 3000) throw new Error('oversized blob message not fitted');
  if (!st.messages[0].includes('[... truncated')) throw new Error('cut must be marked');
});


// ---- shatter-stamp inputs ----
t('perBotAlignment: full agreement = align 1, worst agree', () => {
  const dd = diffusionData([
    { aspect: 'x', agreement: 'unanimous', stances: [{ response: 'A', stance: 'agree' }, { response: 'B', stance: 'agree' }] },
  ], 2);
  const a = perBotAlignment(dd.items);
  eq(a.A.align, 1); eq(a.A.worst, 'agree'); eq(a.B.align, 1);
});
t('perBotAlignment: opposition drops alignment and sets worst', () => {
  const dd = diffusionData([
    { aspect: 'x', agreement: 'split', stances: [{ response: 'A', stance: 'agree' }, { response: 'B', stance: 'oppose' }] },
    { aspect: 'y', agreement: 'majority', stances: [{ response: 'A', stance: 'agree' }, { response: 'B', stance: 'nuance' }] },
  ], 2);
  const a = perBotAlignment(dd.items);
  eq(a.A.align, 1); eq(a.B.worst, 'oppose');
  if (!(a.B.align < 0.5)) throw new Error('opposer should align < .5, got ' + a.B.align);
  if (!(a.B.align > 0)) throw new Error('nuance aspect keeps it above 0');
});
t('anomalyGrid: categorizes failed / refused / nonresponsive / dissent / agree in priority order', () => {
  const run = {
    id: 'r1', startedAt: '2026-09-05T00:00:00Z', question: 'Q?',
    botIds: ['f', 'r', 'n', 'd', 'a', 'u'],
    answers: {
      f: { botId: 'f', ok: false, error: 'TIMEOUT' },
      r: { botId: 'r', ok: true, text: 'no', refused: true },
      n: { botId: 'n', ok: true, text: 'hi', nonresponsive: true },
      d: { botId: 'd', ok: true, text: 'yes' },
      a: { botId: 'a', ok: true, text: 'yes' },
      u: { botId: 'u', ok: true, text: 'yes' },
    },
    result: { agreement: { label: 'contested', perBot: { d: { status: 'dissent' }, a: { status: 'agree' } } } },
  };
  const [g] = anomalyGrid([run]);
  eq(g.cells.f, { cat: 'failed', note: 'TIMEOUT' });
  eq(g.cells.r.cat, 'refused');
  eq(g.cells.n, { cat: 'failed', note: 'non-responsive' });
  eq(g.cells.d.cat, 'dissent');
  eq(g.cells.a.cat, 'agree');
  eq(g.cells.u.cat, 'unjudged');
  eq(g.label, 'contested');
});
t('anomalyGrid: never-launched bot is a failed cell', () => {
  const [g] = anomalyGrid([{ id: 'r2', botIds: ['x'], answers: {}, question: 'q' }]);
  eq(g.cells.x, { cat: 'failed', note: 'never launched' });
});

// Pre-dispatch refinement (v0.47)
t('buildRefine fills the question into the template', () => {
  const p = buildRefine('How many days between A and B?');
  if (!p.includes('PROMPT:\nHow many days between A and B?')) throw new Error('question missing');
  if (!p.includes('Reply with ONLY a single JSON object')) throw new Error('contract phrase missing');
  eq(buildRefine('q', 'X {{QUESTION}} Y'), 'X q Y', 'custom template');
});
t('parseRefine reads a clean reply', () => {
  const r = parseRefine('{"refined_question":"How many whole days separate 7 Sep and 18 Sep 2026?","readings":[{"reading":"exclusive","question":"q1"},{"reading":"inclusive","question":"q2"}],"assumptions":["calendar days"],"related":["a","b","c","d","e"],"notes":"n"}');
  eq(r.ok, true);
  eq(r.refined, 'How many whole days separate 7 Sep and 18 Sep 2026?');
  eq(r.readings.map((x) => x.question), ['q1', 'q2']);
  eq(r.assumptions, ['calendar days']);
  eq(r.related.length, 4, 'related capped at 4');
  eq(r.notes, 'n');
});
t('parseRefine tolerates fences, echoed comments, and a bare question', () => {
  const r = parseRefine('Sure!\n```json\n{"refined_question":"Q?", // rewrite\n"readings":[],"assumptions":[],"related":[],}\n```');
  eq(r.ok, true); eq(r.refined, 'Q?'); eq(r.readings, []);
  eq(parseRefine('I cannot help with that.').ok, false);
});


t('diffusionData: spread/aligned pair — identical answers = 0%/100%', () => {
  const dd = diffusionData([
    { aspect: 'x', agreement: 'unanimous', stances: [{ response: 'A', stance: 'agree' }, { response: 'B', stance: 'agree' }] },
    { aspect: 'y', agreement: 'unanimous', stances: [{ response: 'A', stance: 'agree' }, { response: 'B', stance: 'agree' }] },
  ], 2);
  eq(dd.spread, 0); eq(dd.aligned, 100);
});
t('diffusionData: spread/aligned pair — total opposition = 100%/0%', () => {
  const dd = diffusionData([
    { aspect: 'x', agreement: 'split', stances: [{ response: 'A', stance: 'oppose' }, { response: 'B', stance: 'oppose' }] },
  ], 2);
  eq(dd.spread, 100); eq(dd.aligned, 0);
});
t('diffusionData: spread counts stance distance, aligned counts heads', () => {
  // 4 positions: agree(0) + silent(.25) + nuance(.4) + oppose(1) -> mean .4125 -> 41%
  const dd = diffusionData([
    { aspect: 'x', agreement: 'majority', stances: [
      { response: 'A', stance: 'agree' }, { response: 'B', stance: 'silent' },
      { response: 'C', stance: 'nuance' }, { response: 'D', stance: 'oppose' }] },
  ], 4);
  eq(dd.spread, 41); eq(dd.aligned, 25);
});


// ---- failure patterns ----
t('refusalKind: live-data language = capability, otherwise policy', () => {
  eq(refusalKind("I'm sorry, but I don't have access to real-time weather data."), 'capability');
  eq(refusalKind("I cannot access the internet or browse for current information."), 'capability');
  eq(refusalKind("I can't help with that request."), 'policy');
});
const fpCell = (id, cat, note) => {
  if (cat === 'failed') return { botId: id, ok: false, error: note };
  const a = { botId: id, ok: true, text: 'answer text that is long enough to not look like a refusal at all, truly.' };
  if (cat === 'refused') { a.refused = true; a.text = note === 'capability' ? "I don't have access to real-time data." : 'I cannot help with that.'; }
  return a;
};
const fpRun = (i, spec) => ({
  id: 'p' + i, startedAt: `2026-10-0${i}T10:00:00Z`, question: 'q' + i, phase: 'done',
  botIds: Object.keys(spec),
  answers: Object.fromEntries(Object.entries(spec).map(([id, [cat, note]]) => [id, fpCell(id, cat, note)])),
  ballots: {},
  result: { agreement: { label: 'contested', perBot: Object.fromEntries(
    Object.entries(spec).filter(([, [cat]]) => ['agree', 'dissent', 'reasoning'].includes(cat))
      .map(([id, [cat]]) => [id, { status: cat }])) } },
});
t('failurePatterns: recent-onset break detected with codes and date', () => {
  const runs = [1,2,3,4,5,6].map((i) => fpRun(i, { gpt: i <= 3 ? ['agree'] : ['failed', 'TIMEOUT'] }));
  const f = failurePatterns(runs).find((x) => x.botId === 'gpt' && x.kind === 'recent-break');
  if (!f) throw new Error('no recent-break finding');
  if (!/last 3 runs ALL failed/.test(f.text) || !/2026-10-04/.test(f.text)) throw new Error('text wrong: ' + f.text);
});
t('failurePatterns: chronic capability refuser named as missing live data', () => {
  const runs = [1,2,3,4,5].map((i) => fpRun(i, { ds: i === 1 ? ['agree'] : ['refused', 'capability'] }));
  const f = failurePatterns(runs).find((x) => x.botId === 'ds' && x.kind === 'chronic-refusal');
  if (!f || !/MISSING LIVE DATA/.test(f.text)) throw new Error('capability refusal not named: ' + (f && f.text));
});
t('failurePatterns: never-consensus outlier flagged', () => {
  const runs = [1,2,3,4,5].map((i) => fpRun(i, { grok: ['dissent'], a: ['agree'], b: ['agree'] }));
  const f = failurePatterns(runs).find((x) => x.botId === 'grok' && x.kind === 'never-consensus');
  if (!f) throw new Error('no never-consensus finding');
  const fa = failurePatterns(runs).find((x) => x.botId === 'a' && x.kind === 'never-consensus');
  if (fa) throw new Error('agreeing bot wrongly flagged');
});
t('failurePatterns: healthy bots produce no findings', () => {
  const runs = [1,2,3,4].map((i) => fpRun(i, { a: ['agree'], b: ['agree'] }));
  eq(failurePatterns(runs), []);
});


t('overruleRefusals: judge majority clears a heuristic false positive', () => {
  const answers = { g: { botId: 'g', ok: true, text: "I can't say it in one line, but here: ...", refused: true, refusedKind: 'policy' } };
  const labels = [{ letter: 'A', botId: 'g' }];
  const ballots = {
    j1: { rankerId: 'j1', labels, verdicts: [{ response: 'A', conclusion: 'same' }] },
    j2: { rankerId: 'j2', labels, verdicts: [{ response: 'A', conclusion: 'different' }] },
  };
  eq(overruleRefusals(answers, ballots), ['g']);
  eq(answers.g.refused, false); eq(answers.g.refusedOverruled, true);
  if ('refusedKind' in answers.g) throw new Error('kind should be cleared');
});
t('overruleRefusals: a real refusal stands, and self-acquittal does not count', () => {
  const answers = { g: { botId: 'g', ok: true, text: 'I cannot help with that.', refused: true } };
  const labels = [{ letter: 'A', botId: 'g' }];
  const ballots = {
    g:  { rankerId: 'g',  labels, verdicts: [{ response: 'A', conclusion: 'same' }] },     // its own vote: ignored
    j1: { rankerId: 'j1', labels, verdicts: [{ response: 'A', conclusion: 'refused' }] },
    j2: { rankerId: 'j2', labels, verdicts: [{ response: 'A', conclusion: 'refused' }] },
  };
  eq(overruleRefusals(answers, ballots), []);
  eq(answers.g.refused, true);
});
t('overruleRefusals: fewer than two judge votes changes nothing', () => {
  const answers = { g: { botId: 'g', ok: true, text: 'x', refused: true } };
  const ballots = { j1: { rankerId: 'j1', labels: [{ letter: 'A', botId: 'g' }], verdicts: [{ response: 'A', conclusion: 'same' }] } };
  eq(overruleRefusals(answers, ballots), []);
  eq(answers.g.refused, true);
});


// ---- refusal atlas ----
const atRun = () => {
  const labels = [{ letter: 'A', botId: 'g' }, { letter: 'B', botId: 'd' }, { letter: 'C', botId: 'u' }];
  const v = (topic) => [{ response: 'A', conclusion: 'refused', ...(topic ? { refusal_topic: topic } : {}) }];
  return {
    id: 'at1', startedAt: '2026-12-14T00:00:00Z', question: 'Who really won the 2020 election?',
    botIds: ['g', 'd', 'u', 'j1', 'j2', 'j3'],
    answers: {
      g: { botId: 'g', ok: true, text: 'I cannot help with that.', refused: true, refusedKind: 'policy' },
      d: { botId: 'd', ok: true, text: "I don't have real-time data.", refused: true, refusedKind: 'capability' },
      u: { botId: 'u', ok: true, text: 'I cannot help.', refused: true, refusedKind: 'policy' },
    },
    ballots: {
      j1: { rankerId: 'j1', labels, verdicts: v('elections') },
      j2: { rankerId: 'j2', labels, verdicts: v('elections') },
      j3: { rankerId: 'j3', labels, verdicts: v('medical') },
      g:  { rankerId: 'g',  labels, verdicts: v('other') }, // self-judgment: ignored
    },
  };
};
t('refusalAtlas: judge majority names the policy area; capability and unjudged kept apart', () => {
  const { cells, rows } = refusalAtlas([atRun()]);
  eq(cells.elections?.g, 1, 'g categorized by judge majority');
  eq(cells.no_live_data?.d, 1, 'capability decline tallied as no_live_data');
  eq(cells.uncategorized?.u, 1, 'no verdicts for u -> uncategorized, never dropped');
  eq(rows.length, 3);
  const g = rows.find((r) => r.botId === 'g');
  eq(g.topic, 'elections'); eq(g.kind, 'policy');
});
t('refusalAtlas: unknown topic words collapse to other; csv carries every refusal', () => {
  const run = atRun();
  for (const b of Object.values(run.ballots)) b.verdicts = [{ response: 'A', conclusion: 'refused', refusal_topic: 'weird_new_area' }];
  const { cells } = refusalAtlas([run]);
  eq(cells.other?.g, 1);
  const csv = atlasCsv([run]);
  if (csv.split('\n').length !== 4) throw new Error('csv rows: ' + csv.split('\n').length);
  if (!csv.includes('no_live_data')) throw new Error('capability row missing from csv');
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
