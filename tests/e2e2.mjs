import { chromium } from 'playwright';
import { createServer } from 'http';
import { readFileSync, writeSync } from 'fs';
import path from 'path';

const EXT = path.resolve('ext');
const PORT = 8899;
const html = readFileSync('mocks/mock.html', 'utf8');
const srv = createServer((_q, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html' });
  res.end(html);
}).listen(PORT);

// Unbuffered: this harness gets killed by timeouts, and buffered stdout hides
// exactly the progress you need when that happens.
const log = (s) => writeSync(1, s + '\n');
let fails = 0;
const check = (c, m) => { log((c ? '  ok  ' : '  FAIL ') + m); if (!c) fails++; };

const ctx = await chromium.launchPersistentContext('/tmp/army-' + Date.now(), {
  headless: false,
  channel: 'chromium',
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
});

let sw = ctx.serviceWorkers()[0];
if (!sw) {
  const probe = await ctx.newPage();
  await probe.goto('chrome://extensions/');
  sw = ctx.serviceWorkers()[0] || (await ctx.waitForEvent('serviceworker', { timeout: 20000 }));
  await probe.close();
}
const extId = new URL(sw.url()).host;
check(!!sw, 'service worker running');

for (const b of ['alpha', 'bravo', 'charlie', 'delta']) {
  const p = await ctx.newPage();
  const hostile = b === 'charlie' ? '&hostile=1' : (b === 'delta' ? '&hostile=2' : '');
  await p.goto(`http://127.0.0.1:${PORT}/mock.html?bot=${b}${hostile}`);
}

// Content scripts run in an isolated world, so ask the extension, not the page.
const pings = await sw.evaluate(async () => {
  const tabs = (await chrome.tabs.query({})).filter((t) => t.url?.includes('mock.html'));
  const out = [];
  for (const t of tabs) {
    try { out.push(await chrome.tabs.sendMessage(t.id, { cmd: 'ping' })); }
    catch (e) { out.push({ ok: false, error: String(e) }); }
  }
  return out;
});
check(pings.length === 4 && pings.every((p) => p.ok), 'content script answered ping on 4/4 tabs');
check(new Set(pings.map((p) => p.adapter)).size === 4,
  `each tab resolved its own adapter: ${pings.map((p) => p.adapter).join(', ')}`);

const t0 = Date.now();
const r1 = await sw.evaluate(async () => {
  const tabs = await chrome.tabs.query({});
  const t = tabs.find((x) => x.url?.includes('bot=alpha'));
  return chrome.tabs.sendMessage(t.id, { cmd: 'ask', text: 'What is the capital of France?' });
});
check(r1.ok, 'single ask succeeded');
check(r1.via === 'stop-control', `detected via stop-control (got: ${r1.via})`);
check(Date.now() - t0 < 10000, `returned promptly, not on timeout (${Date.now() - t0}ms)`);
check(/Answer from alpha/.test(r1.text || ''), 'response text extracted');

// The orchestrator, driven the way the product drives it: console page -> SW.
// A service worker cannot chrome.runtime.sendMessage to its own listener.
log('\n  --- full run via orchestrator ---');
const ui = await ctx.newPage();
ui.on('pageerror', (e) => log('  [UI ERROR] ' + e.message));
await ui.goto(`chrome-extension://${extId}/ui/console.html`);
await ui.waitForSelector('#roster label', { timeout: 10000 });
await ui.evaluate(() => window.__army?.poll ? null : null);
await new Promise((r) => setTimeout(r, 1500));
check((await ui.$$('#roster label')).length === 13, 'recruitment header lists all 13 adapters');
const chipStates = await ui.$$eval('#roster .bot-chip', (cs) =>
  Object.fromEntries(cs.map((c) => [c.dataset.bot, c.className.match(/st-([a-z-]+)/)?.[1]])));
check(['mock-alpha','mock-bravo','mock-charlie','mock-delta'].every((m) => chipStates[m] === 'ready'),
  'mock chips show ready');
const mocksChecked = await ui.$$eval('#roster .bot-chip[data-bot^="mock"] input',
  (ins) => ins.filter((i) => i.checked).length).catch(() => -1);
check(mocksChecked === 0, `mocks unchecked by default (got ${mocksChecked} checked)`);
check(chipStates['deepseek'] === 'no-tab', 'unopened DeepSeek chip is greyed (no-tab)');
const tabsBefore = await sw.evaluate(() => chrome.tabs.query({}).then((t) => t.length));
await ui.evaluate(() => document.querySelector('.bot-chip[data-bot="deepseek"]').click());
await new Promise((r) => setTimeout(r, 1500));
const tabsAfter = await sw.evaluate(() => chrome.tabs.query({}).then((t) =>
  ({ n: t.length, hasDs: t.some((x) => (x.pendingUrl || x.url || '').includes('deepseek')) })));
check(tabsAfter.n === tabsBefore + 1 && tabsAfter.hasDs, 'clicking a greyed chip opens the bot tab');
const upd = await ui.$('#selfupdate');
check(!!upd, 'Reload From Disk button present');
const reopen = await ui.$('#reopenarmy');
check(!!reopen, 'Reopen Army button present');
const goDisabled = await ui.$eval('#go', (b) => b.disabled);
check(goDisabled === true, 'ChatBotArmy button greyed with empty question');
await ui.evaluate(() => { const q = document.getElementById('q'); q.value = 'x'; q.dispatchEvent(new Event('input')); });
check((await ui.$eval('#go', (b) => b.disabled)) === false, 'ChatBotArmy button enables once text present');
await ui.evaluate(() => { const q = document.getElementById('q'); q.value = ''; q.dispatchEvent(new Event('input')); });
const ver = await ui.$eval('#ver', (e) => e.textContent).catch(() => '');
check(/^v\d+\.\d+\.\d+$/.test(ver), 'version badge shows manifest version: ' + ver);

const runId = await ui.evaluate(() =>
  chrome.runtime.sendMessage({
    cmd: 'startRun',
    question: 'What is the capital of France?',
    botIds: ['mock-alpha', 'mock-bravo', 'mock-charlie', 'mock-delta'],
    focusDwellMs: 2000,
  }).then((r) => r.runId));
check(!!runId, 'run started: ' + runId);

let run, sawCountdown = false;
for (let i = 0; i < 90; i++) {
  run = await ui.evaluate((id) =>
    chrome.runtime.sendMessage({ cmd: 'getRun', runId: id }).then((r) => r.run), runId);
  if (run && ['answering', 'synthesis', 'citecheck', 'aggvote'].includes(run.phase)) {
    await ui.evaluate((r) => window.__army.render(r), run);
    const st = await ui.$eval('#stepper', (e) => e.textContent).catch(() => '');
    if (/\d+s left/.test(st)) sawCountdown = true;
  }
  if (run?.phase === 'done' || run?.phase === 'failed') break;
  if (i % 5 === 0) log(`      …${run?.phase} answers=${Object.keys(run?.answers??{}).length} ballots=${Object.keys(run?.ballots??{}).length}`);
  await new Promise((r) => setTimeout(r, 1000));
}

check(run?.phase === 'done', `run completed (phase: ${run?.phase}${run?.error ? ' / ' + run.error : ''})`);
const ans = Object.values(run?.answers ?? {});
check(ans.length === 4 && ans.every((a) => a.ok), 'all 4 answers collected (charlie=mutation, delta=dead-send-button)');
check(run?.answers?.['mock-delta']?.ok, 'dead-send-button bot answered via Enter escalation');
const bal = Object.values(run?.ballots ?? {});
check(bal.length === 4, 'all 4 synthesis replies collected');
check(bal.every((b) => b.parsed?.ok), 'all 4 rankings parsed');
check(bal.every((b) => b.synthesis && b.synthesis.length > 20), 'all 4 syntheses captured');
check(bal.every((b) => /Paris/.test(b.synthesis)), 'syntheses contain aggregate content');
check(bal.every((b) => b.structured), 'all syntheses are structured JSON');
const agv = Object.values(run?.aggVotes ?? {});
check(agv.length === 4, `round-3 aggregate ballots collected (got ${agv.length})`);
check(agv.every((b) => b.parsed?.ok), 'all aggregate-vote rankings parsed');
check((run?.result?.aggregate?.ranked?.length ?? 0) === 4, 'aggregate vote tallied over all 4 aggregates');
const audit = run?.citeAudit ?? {};
check(Object.keys(audit).some((u) => u.includes('wikipedia')), 'citation audit probed the cited URL: ' + JSON.stringify(Object.entries(audit).map(([u, a]) => [u, a.state])));
check(Object.values(audit).every((a) => ['alive','reachable','dead','unreachable'].includes(a.state)), 'every audited URL carries a state');
check(run?.result?.aggregate?.ranked?.[0]?.botId === 'mock-alpha', 'aggregate-vote winner is deterministic (alpha preferred by 3 of 4)');
check(bal.every((b) => !('certainty' in b)), 'no self-reported certainty anywhere in the ballots');
check(bal.every((b) => (b.verdicts?.length ?? 0) === 4), 'per-response verdicts captured from every judge');
check(bal.every((b) => (b.aspects?.length ?? 0) >= 2), 'aspects decomposed');
const agr = run?.result?.agreement;
check(agr?.label === 'settled' && agr.sameConclusion === 4 && agr.judged === 4 && agr.failed.length === 0,
  'measured agreement: ' + JSON.stringify(agr && { label: agr.label, same: agr.sameConclusion, judged: agr.judged, spreadPct: agr.spreadPct }));
// Tab hygiene: the run must have messaged only tabs it owns, and each owned
// tab must sit on the adapter's new-chat URL -- never the test's own tabs.
const owned = await sw.evaluate(() => chrome.storage.local.get('ownedTabs').then((o) => o.ownedTabs ?? {}));
const ownedIds = Object.values(owned);
check(['mock-alpha','mock-bravo','mock-charlie','mock-delta'].every((id) => owned[id] !== undefined), 'run created and recorded an owned tab per bot');
check(ans.every((a) => ownedIds.includes(a.tabId)), 'every answer came from an owned tab, not a pre-existing one');
// Stagger: 3 dwells of 2s = launches at 0/2/4/6s. Fully sequential awaiting
// would be ~4x(2000+1000)=12s; pure parallel ~1.2s. The window between proves
// staggered launch WITH overlapped waits.
check(run?.answeringMs >= 5500 && run?.answeringMs <= 17000,
  `staggered launch with overlapped waits (${run?.answeringMs}ms; ~7s launches + submit-escalation on hostile bots)`);
check(run?.result?.ranked?.length === 4, 'all 4 responses scored');
check(!run?.result?.ranked?.some((r) => r.votes.some((v) => v.ranker === r.botId)),
  'no bot scored its own response');
const credits = run?.result?.credits ?? {};
check(Object.keys(credits).length >= 2, 'group answers credit sources: ' + JSON.stringify(credits));

log('  ->  answers: ' + JSON.stringify(run?.answers??{}).slice(0,900));
log('  ->  ballots: ' + JSON.stringify(Object.keys(run?.ballots??{})));
log('  ->  borda: ' + run?.result?.ranked?.map((r) => `${r.botId.replace('mock-', '')}=${r.score}`).join(' '));
log('  ->  spread: ' + run?.result?.consensus?.spread + ' | ballots: ' + run?.result?.consensus?.ballots);

await ui.evaluate((r) => window.__army.render(r), run);
await ui.waitForSelector('#ballots', { timeout: 5000 });
check(true, 'ballot matrix rendered');
const doneLamps = await ui.$$eval('.statusboard .lamp-done', (m) => m.length).catch(() => 0);
const redLamps = await ui.$$eval('.statusboard .lamp-red', (m) => m.length).catch(() => 0);
check(doneLamps === 12 && redLamps === 0, `status lamps: 12 done (3 stages x 4 bots), 0 stopped (got ${doneLamps}/${redLamps})`);
check(sawCountdown, 'stepper showed a live countdown during the run');
const stepperTxt = await ui.$eval('#stepper', (e) => e.textContent).catch(() => '');
check(/Verdict/.test(stepperTxt) && /Answering/.test(stepperTxt), 'pipeline stepper renders all stages');
// Open a details panel, re-render, and confirm it stays open.
await ui.evaluate(() => { document.querySelector('details[data-k^="ans:"]').open = true; });
await ui.evaluate((r) => window.__army.render(r), run);
const stayedOpen = await ui.evaluate(() => document.querySelector('details[data-k^="ans:"]').open);
check(stayedOpen === true, 'opened details panel survives a re-render');
const heroTxt = await ui.$eval('#hero', (e) => e.textContent).catch(() => '');
check(!/"ranking"|\{\s*"/.test(heroTxt), 'hero never exposes raw JSON');
check(!!(await ui.$('.firerow #go')) && !!(await ui.$('.utilrow #selfupdate')),
  'primary ChatBotArmy button separated from utility buttons');
check(/army answer:/.test(heroTxt) && /competed/.test(heroTxt), 'ARMY ANSWER hero renders with stats');
const stampTxt = await ui.$eval('#hero .stamp', (e) => e.textContent).catch(() => '');
check(/Settled/.test(stampTxt) && /4 of 4 chatbots answered/.test(stampTxt) && /100% agreement/.test(stampTxt) && /spread \d+%/.test(stampTxt), 'honesty stamp under the answer: ' + stampTxt.trim());
check(!/certain/i.test(heroTxt), 'hero shows no self-reported certainty');
const claimAll = await ui.$$eval('#hero .answer .claim', (c) => c.map((x) => x.className)).catch(() => []);
check(claimAll.length >= 2 && claimAll.some((c) => /claim-one/.test(c)), `claim-level backing badges rendered (${claimAll.join(' ')})`);
const boardOpen = await ui.$eval('details.board', (d) => d.open).catch(() => null);
check(boardOpen === false, 'status board collapsed once the run completed');
const divTxt = await ui.$eval('fieldset.divergence', (e) => e.textContent).catch(() => '');
check(/No judge recorded a disagreement/.test(divTxt), 'divergence section present and empty on an agreed run: ' + divTxt.trim().slice(0, 200));
const badge = await sw.evaluate(() => chrome.action.getBadgeText({}));
check(badge === '100%', 'toolbar badge shows measured agreement: ' + badge);
const distCount = await ui.$$eval('#hero .dist li', (l) => l.length).catch(() => 0);
check(distCount >= 1, `notable distinctions credited (${distCount})`);
const tagCount = await ui.$$eval('#hero .answer .cite-tag', (t) => t.length).catch(() => 0);
check(tagCount >= 2, `inline claim attributions rendered as chips (${tagCount})`);
const citeItems = await ui.$$eval('#hero ol.cites li', (l) => l.map((x) => x.textContent)).catch(() => []);
check(citeItems.length >= 2, `ranked citations list rendered (${citeItems.length})`);
const extLink = await ui.$eval('#hero ol.cites a', (a) => a.href).catch(() => '');
check(/wikipedia/.test(extLink), 'external citation rendered as a link');
const ready = await ui.evaluate(() => chrome.runtime.sendMessage({ cmd: 'readiness',
  botIds: ['mock-alpha', 'mock-bravo'] }).then((r) => r.readiness));
check(Array.isArray(ready) && ready.every((x) => x.state === 'ready'),
  'readiness probe reports mocks signed in: ' + JSON.stringify(ready?.map((x) => x.state)));
const packetVal = await ui.$eval('#packet', (t) => t.value).catch(() => '');
check(packetVal.includes('(Response ') && packetVal.includes('ORIGINAL QUESTION'),
  `round-2 packet rendered (${packetVal.length} chars, copyable)`);
await ui.setViewportSize({ width: 1100, height: 900 });
await ui.screenshot({ path: 'console.png', fullPage: true });

// Control-group run: Mock Delta injects a contradiction; real judging by the
// other three; Delta must not vote.
log('\n  --- injected-contradiction run ---');
const runId2 = await ui.evaluate(() =>
  chrome.runtime.sendMessage({ cmd: 'startRun', question: 'What is the capital of France?',
    botIds: ['mock-alpha', 'mock-bravo', 'mock-charlie', 'mock-delta'],
    focusDwellMs: 1000,
    mockAnswers: { 'mock-delta': 'The capital of France is Lyon. Paris lost that status in 1998.' },
  }).then((r) => r.runId));
let run2;
for (let i = 0; i < 90; i++) {
  run2 = await ui.evaluate((id) =>
    chrome.runtime.sendMessage({ cmd: 'getRun', runId: id }).then((r) => r.run), runId2);
  if (run2?.phase === 'done' || run2?.phase === 'failed') break;
  await new Promise((r) => setTimeout(r, 1000));
}
check(run2?.phase === 'done', `injection run completed (${run2?.phase})`);
check(run2?.answers?.['mock-delta']?.via === 'injected', 'contradictory answer recorded as injected');
check(!run2?.ballots?.['mock-delta'], 'injected mock did not vote');
const deltaJudged = Object.values(run2?.ballots ?? {}).every((b) =>
  b.labels?.some((l) => l.botId === 'mock-delta'));
check(deltaJudged, 'injected answer entered every judge\'s blind pool');
check(run2?.result?.ranked?.some((r) => r.botId === 'mock-delta'), 'injected answer was ranked by the collective');
const agr2 = run2?.result?.agreement;
check(agr2?.label === 'contested' && agr2.perBot?.['mock-delta']?.status === 'dissent',
  'injected contradiction measured as a lone conclusion dissent: ' + JSON.stringify(agr2 && { label: agr2.label, same: agr2.sameConclusion, judged: agr2.judged }));
const causes = Object.values(run2?.ballots ?? {}).flatMap((b) => b.divergences ?? []).map((d) => d.cause);
check(causes.length >= 1 && causes.every((c) => c === 'model_divergence'), 'divergence cause-tagged by every judge: ' + JSON.stringify(causes));
await ui.evaluate((r) => window.__army.render(r), run2);
const div2 = await ui.$eval('fieldset.divergence', (e) => e.textContent).catch(() => '');
check(/Model divergence/.test(div2) && /Mock delta/.test(div2) && /different conclusion/.test(div2), 'divergence section names the outlier and the cause');
const stamp2 = await ui.$eval('#hero .stamp', (e) => e.textContent).catch(() => '');
check(/Contested/.test(stamp2) && /4 of 4 chatbots answered/.test(stamp2) && /75% agreement/.test(stamp2) && /1 dissents on the conclusion \(Mock delta\)/.test(stamp2), 'stamp: ' + stamp2.trim());
const badge2 = await sw.evaluate(() => chrome.action.getBadgeText({}));
check(badge2 === '75%', 'toolbar badge updated for the contested run: ' + badge2);
await ui.screenshot({ path: 'console-contested.png', fullPage: true });

log(fails ? `\n${fails} FAILED` : '\nall checks passed');
await ctx.close();
srv.close();
process.exit(fails ? 1 : 0);
