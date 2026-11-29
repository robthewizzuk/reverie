// Talking to it feels fluid: checks the turn-taking with a stand-in speech recogniser (the page's own Listener, fed
// words as a browser's recogniser would give them) and the scripted Claude.
//   REVERIE_FAKE=1 npm run dev -- --port 5179   then   node tests/fluid.mjs [url]
// What it checks:
//   1. words that stop are answered after the pause (SETTLE_MS), not when the recogniser is sure (here 2.5 s later),
//      and the recogniser's final for the same words is not asked again
//   2. a pause mid-sentence ("can you make me" ... "a blue teapot") is one question, not two
//   3. the recogniser ending a session with words still unfinished doesn't lose them
//   4. the first thing said after a quiet spell starts on its first clause; later sentences go whole
//   5. a dropped connection before any reply is tried again unseen (no "Oops")
//   6. the voice and the prompt cache are warmed while it wakes
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');

const url = process.argv[2] || 'http://localhost:5179/?debug';
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
const page = await browser.newPage({ viewport: { width: 420, height: 820 }, deviceScaleFactor: 1, permissions: ['microphone'] });
await page.route('**/api.bigdatacloud.net/**', r => r.fulfill({ json: { city: 'Leeds', countryName: 'United Kingdom', countryCode: 'GB' } }));
await page.route('**/api.open-meteo.com/**', r => r.abort());
let warmed = 0, failNext = 0, turns = 0;
await page.route('**/api/warm', r => { warmed++; r.continue(); });
await page.route('**/api/turn', r => { turns++; if (failNext > 0) { failNext--; return r.abort('connectionreset'); } r.continue(); });

// a recogniser that says what the test tells it to: window.__heard(text, final) and window.__end()
const fakeRecogniser = () => {
  Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false });
  window.__gsOwnVoice = false;   // (the built-in voice can't download here: the browser's own, or the bubble alone)
  class FakeRec {
    start() { window.__rec = this; this.results = []; setTimeout(() => { this.onstart?.(); this.onaudiostart?.(); }, 10); }
    stop() { this.abort(); }
    abort() { if (window.__rec === this) window.__rec = null; setTimeout(() => this.onend?.(), 5); }
  }
  // Chrome's recogniser on the device (the only browser recogniser Reverie uses): ?ondevice=no makes it a Chrome without one
  FakeRec.prototype.processLocally = false;
  FakeRec.available = async () => /ondevice=no/.test(location.search) ? 'unavailable' : 'available';
  FakeRec.install = async () => true;
  window.SpeechRecognition = FakeRec;
  const ev = rec => { const results = rec.results.map(r => Object.assign([{ transcript: r.t }], { isFinal: r.final })); return { resultIndex: rec.from, results }; };
  window.__heard = (t, final = false) => {
    const rec = window.__rec; if (!rec) return false;
    rec.from ??= 0;
    if (rec.results.length && !rec.results.at(-1).final) rec.results.at(-1).t = t, rec.results.at(-1).final = final;
    else rec.results.push({ t, final });
    rec.onresult?.(ev(rec));
    if (final) rec.from = rec.results.length;
    return true;
  };
  window.__end = () => { const rec = window.__rec; if (!rec) return; window.__rec = null; rec.onend?.(); };
};
await page.addInitScript(fakeRecogniser);

const errors = [], logs = [];
page.on('pageerror', e => errors.push(String(e)));
page.on('console', m => { const t = m.text(); if (/\[reverie\]/.test(t)) { logs.push(t); if (process.env.ALLMIC || !/mic: (sound|audio|speech|start)/.test(t)) console.log('  page:', t.slice(0, 200)); } });
let failed = 0;
const fail = msg => { console.error('FAIL:', msg); failed++; process.exitCode = 1; };
const ok = msg => console.log('ok:', msg);
const wait = ms => page.waitForTimeout(ms);
const said = () => page.evaluate(() => window.__reverie.brain.history.filter(m => m.role === 'user' && typeof m.content === 'string').map(m => m.content.split('\n').slice(1).join(' ')));
const quiet = () => page.waitForFunction(() => !window.__reverie.brain.busy && !window.__reverie.brain.speaking, null, { timeout: 60000 });

await page.goto(url);
await page.waitForFunction(() => window.__reverie, null, { timeout: 180000 });
await page.waitForSelector('#wake:not([hidden])', { timeout: 120000 });
if (warmed) ok('the prompt cache is warmed while it wakes'); else fail('no /api/warm before the first tap');
await page.click('#wake');
await page.waitForFunction(() => window.__rec, null, { timeout: 20000 }).catch(() => fail('the recogniser never started'));
await quiet(); await wait(300);

// 1. answered at the pause
let n0 = (await said()).length;
const t0 = Date.now();
await page.evaluate(() => window.__heard('make me a red dragon'));
await page.waitForFunction(n => window.__reverie.brain.history.filter(m => m.role === 'user' && typeof m.content === 'string').length > n, n0, { timeout: 5000 }).catch(() => {});
const took = Date.now() - t0;
if (took < 1500) ok(`answered ${took} ms after the words stopped (the recogniser's final came 2500 ms after)`); else fail(`took ${took} ms to answer`);
await wait(2500 - took);
await page.evaluate(() => window.__heard('make me a red dragon', true));
await quiet(); await wait(500);
let s = await said();
if (s.filter(x => /red dragon/.test(x)).length === 1) ok('the final for the same words was not asked again'); else fail('asked twice: ' + JSON.stringify(s.slice(n0)));

// 2. a pause mid-sentence is one question
n0 = s.length;
await page.evaluate(() => window.__heard('can you make me'));
await wait(900);                        // (settled: a turn has started)
await page.evaluate(() => window.__heard('can you make me a blue teapot'));
await wait(300);
await page.evaluate(() => window.__heard('can you make me a blue teapot', true));
await wait(400);   // (the next frame takes the final: before it, the turn it stopped looks quiet)
await quiet(); await wait(500);
s = (await said()).slice(n0);
if (s.length === 1 && /can you make me a blue teapot/.test(s[0])) ok('a pause mid-sentence is one question: ' + JSON.stringify(s[0].slice(0, 60)));
else fail('a pause split the question: ' + JSON.stringify(s));
const hist = await page.evaluate(() => window.__reverie.brain.history.map(m => m.role + ':' + (typeof m.content === 'string' ? 'text' : m.content.map(b => b.type).join(','))).join(' '));
if (/user:text user:text/.test(hist)) fail('two of their messages in a row: ' + JSON.stringify(await page.evaluate(() => window.__reverie.brain.history.map(m => m.role + ': ' + JSON.stringify(m.content).slice(0, 140)))));

// 3. a session that ends with words unfinished
n0 = (await said()).length;
await page.evaluate(() => window.__heard('throw it'));
await wait(150);
await page.evaluate(() => window.__end());
await page.waitForFunction(n => window.__reverie.brain.history.filter(m => m.role === 'user' && typeof m.content === 'string').length > n, n0, { timeout: 3000 })
  .then(() => ok('words still being heard when the session ended were answered'), () => fail('words lost when the recogniser session ended'));
await quiet(); await wait(400);
await page.waitForFunction(() => window.__rec, null, { timeout: 5000 }).catch(() => fail('the recogniser did not start again'));

// 4. the first clause goes first, on its own, only after a quiet spell
const lines = await page.evaluate(async () => {
  const { makeSpeaker } = await import('/src/brain.js');
  const out = [];
  const creature = { state: {}, face: { hush() {} }, say: line => { out.push(line); return new Promise(r => setTimeout(() => r(true), 700)); } };
  const sp = makeSpeaker(creature, () => {});
  for (const w of 'Ooh, a dragon is a wonderful thing to make, let me see what I can do. Here it comes, nice and big, with wings and a tail. '.split(/(?<= )/)) sp.feed(w);   // (all at once: on this slow test machine a pause between words outlasts a line)
  sp.flush(); await sp.done(); return out;
});
if (lines[0] === 'Ooh, a dragon is a wonderful thing to make,' && lines[1] === 'let me see what I can do.' && lines.includes('Here it comes, nice and big, with wings and a tail.')) ok('first clause first: ' + JSON.stringify(lines));
else fail('lines were ' + JSON.stringify(lines));

// 5. a dropped connection before any reply is tried again
n0 = (await said()).length;
failNext = 1;
await page.evaluate(() => window.__heard('hello little friend', true));
await wait(400);   // (as above: the final is taken on the next frame)
await quiet(); await wait(300);
const last = await page.evaluate(() => JSON.stringify(window.__reverie.brain.history.at(-1)));
if (/fuzzy/.test(last) || !/assistant/.test(last)) fail('the dropped connection showed: ' + last.slice(-300)); else ok('a dropped connection was tried again, unseen');

// 6. conversation mode: "mm-hm" while it talks is listening, not a turn; it carries on
const LONG = 'Once upon a time a small round creature lived in a cosy workshop corner, making teapots and dragons and paper boats for anyone who came by to visit.';
await quiet(); await wait(300);
n0 = (await said()).length;
await page.evaluate(t => window.__reverie.brain.speak(t), LONG);
await page.waitForFunction(() => window.__reverie.brain.speaking, null, { timeout: 5000 });
await wait(800);
await page.evaluate(() => window.__heard('mm hmm', true));
await wait(1200);
const still = await page.evaluate(() => window.__reverie.brain.speaking);
if (still && (await said()).length === n0) ok('"mm hmm" while it talks: it carries on, and no new turn'); else fail(`"mm hmm" stopped it (speaking ${still}, turns ${(await said()).length - n0})`);

// 7. talking over it stops it, and the next turn says how far it got
await page.evaluate(() => window.__heard('wait can we do a blue teapot instead', true));
await page.waitForFunction(() => !window.__reverie.brain.speaking, null, { timeout: 3000 }).then(() => ok('talking over it stopped its voice'), () => fail('it kept talking over them'));
await page.waitForFunction(n => window.__reverie.brain.history.filter(m => m.role === 'user' && typeof m.content === 'string').length > n, n0, { timeout: 5000 }).catch(() => {});
const over = await page.evaluate(() => window.__reverie.brain.history.filter(m => m.role === 'user' && typeof m.content === 'string').at(-1)?.content || '');
const m7 = /\(They talked over you: you got as far as "…([^"]*)" and never said: "([^"]*)"/.exec(over);
if (m7 && LONG.includes(m7[1]) && LONG.endsWith(m7[2]) && LONG.indexOf(m7[1]) + m7[1].length < LONG.length - m7[2].length + 2) ok(`the next turn says where it was cut: "…${m7[1].slice(-30)}" | "${m7[2].slice(0, 30)}…"`);
else if (/\(They talked over you before you said/.test(over)) ok('the next turn says what it never said (cut before its first word was heard)');
else fail('no note of where it was cut off: ' + over.slice(-260));
await quiet(); await wait(300);

// 8. a "yeah" said as it asks something is the answer to it
n0 = (await said()).length;
await page.evaluate(() => window.__reverie.brain.speak('Shall we play a game of chess together?'));
await page.waitForFunction(() => window.__reverie.brain.speaking, null, { timeout: 5000 });
await wait(600);
await page.evaluate(() => window.__heard('yeah', true));
await page.waitForFunction(n => window.__reverie.brain.history.filter(m => m.role === 'user' && typeof m.content === 'string').length > n, n0, { timeout: 15000 })
  .then(async () => { const t = (await said()).at(-1); if (/yeah/.test(t)) ok('"yeah" as it asked a question was taken as the answer'); else fail('took something else: ' + t); },
    () => fail('"yeah" said as it asked a question was lost'));
await quiet(); await wait(300);

// 9. one mode: the mic button shows whose turn it is, and its own voice goes through the echo canceller (Chromium)
const conv = await page.evaluate(() => ({ state: window.__reverie.talk.state, echo: window.__reverie.talk.echo }));
if (conv.state === 'listening') ok('back to listening after its turn'); else fail('state after its turn: ' + conv.state);
if (await page.evaluate(() => window.__rec?.processLocally === true && window.__reverie.voice.mode === 'chrome')) ok("Chrome's recogniser runs on the device"); else fail('the recogniser is not on the device');
if (conv.echo.live) ok('its voice plays through the echo canceller'); else fail('its voice is not echo cancelled: ' + conv.echo.why);

// 10. never hears itself: where its voice isn't echo cancelled (?echo=off, as on a phone or Safari), the recogniser
// is stopped while it talks and started again just after, so its own words never reach it
{
  const p2 = await browser.newPage({ viewport: { width: 420, height: 820 }, deviceScaleFactor: 1, permissions: ['microphone'] });
  await p2.addInitScript(fakeRecogniser);
  p2.on('pageerror', e => errors.push(String(e)));
  p2.on('console', m => { if (process.env.ALLMIC && /mic:/.test(m.text())) console.log('  p2:', m.text().slice(0, 160)); });
  await p2.goto(url + (url.includes('?') ? '&' : '?') + 'echo=off');
  await p2.waitForSelector('#wake:not([hidden])', { timeout: 120000 });
  await p2.click('#wake');
  await p2.waitForFunction(() => window.__rec && !window.__reverie.brain.busy && !window.__reverie.brain.speaking, null, { timeout: 60000 });
  await p2.waitForTimeout(500);
  const before = await p2.evaluate(() => window.__reverie.brain.history.filter(m => m.role === 'user').length);
  await p2.evaluate(() => window.__reverie.brain.speak('Shall we make a little paper boat together today?'));
  await p2.waitForFunction(() => window.__reverie.brain.speaking, null, { timeout: 5000 });
  await p2.waitForTimeout(400);
  const during = await p2.evaluate(() => ({ rec: !!window.__rec, deaf: window.__reverie.voice.deaf, heard: window.__heard('shall we make a little paper boat', true) }));
  if (!during.rec && during.deaf && !during.heard) ok('without the echo canceller it stops listening while it talks'); else fail('it listened while its voice was not echo cancelled: ' + JSON.stringify(during));
  await p2.waitForFunction(() => !window.__reverie.brain.speaking, null, { timeout: 30000 });
  await p2.waitForFunction(() => window.__rec || window.__reverie.brain.speaking, null, { timeout: 6000 }).then(() => ok('and listens again just after'), () => fail('it did not listen again after talking'));
  await p2.waitForTimeout(800);
  const after = await p2.evaluate(() => window.__reverie.brain.history.filter(m => m.role === 'user').length);
  if (after === before) ok('no turn from its own voice'); else fail('its own voice made a turn');
  await p2.close();
}

// 11. all on the device: a Chrome with no on-device recogniser never falls back to the cloud one
{
  const p3 = await browser.newPage({ viewport: { width: 420, height: 820 }, deviceScaleFactor: 1, permissions: ['microphone'] });
  await p3.addInitScript(fakeRecogniser);
  await p3.goto(url + (url.includes('?') ? '&' : '?') + 'ondevice=no');
  await p3.waitForSelector('#wake:not([hidden])', { timeout: 120000 });
  await p3.click('#wake');
  await p3.waitForTimeout(3000);
  const st = await p3.evaluate(() => ({ rec: !!window.__rec, mode: window.__reverie.voice.mode, problem: window.__reverie.voice.problem }));
  if (!st.rec && st.mode !== 'chrome') ok(`no cloud recogniser when Chrome has none on the device (${st.mode || st.problem})`); else fail('a browser recogniser started without the device flag: ' + JSON.stringify(st));
  await p3.close();
}

if (errors.length) fail('page errors: ' + errors.join(' | '));
const timing = logs.filter(l => /taken .* first words/.test(l));
console.log(timing.slice(-4).map(l => '  ' + l).join('\n'));
console.log(failed ? `${failed} failed` : 'all passed');
await browser.close();
