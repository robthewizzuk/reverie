// Cosy evenings test (evening.js): the hour's cosiness and which evening it is (no browser), then in the page at
// 10:30 pm on its clock: the lamp goes down, after a quiet while Reverie yawns and offers a bedtime story or rain
// sounds with buttons; Rain sounds plays the rain (on the window too) with a fade-away timer and the lights a bit
// lower; Stop rain puts the real sky back; a reload doesn't offer again; Bedtime story tells Claude; by day nothing
// changes. Pictures of the night room at each dim in tests/out/evening-*.png.
//   REVERIE_FAKE=1 npm run dev -- --port 5179   then   node tests/evening.mjs [--gl] [--quick] [url]
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { cosyAt, eveningOf, makeEveningState, left } from '../src/evening-state.js';
const argv = process.argv.slice(2), gl = argv.includes('--gl');
const fail = msg => { console.error('FAIL:', msg); process.exitCode = 1; };

// ---- 1. the parts with no page
if (cosyAt(12) !== 0 || cosyAt(20) !== 0 || cosyAt(22) !== 1 || cosyAt(2) !== 1 || cosyAt(7) !== 0) fail('cosyAt is wrong at noon / 8 pm / 10 pm / 2 am / 7 am');
if (Math.abs(cosyAt(21.25) - .5) > .01) fail('cosyAt(9:15 pm) should be .5');
if (eveningOf(new Date(2026, 10, 29, 23, 0)) !== '2026-11-29' || eveningOf(new Date(2026, 10, 30, 1, 0)) !== '2026-11-29') fail('1 am should belong to the evening before');
if (left(1700) !== '29 min' || left(40) !== '40 s') fail('left() words');
{
  const m = new Map(), store = { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) };
  const a = makeEveningState(store), night = new Date(2026, 10, 29, 22, 30);
  if (a.offered(night)) fail('offered before it was');
  a.mark(night, 'rain');
  const b = makeEveningState(store);
  if (!b.offered(new Date(2026, 10, 30, 0, 30)) || b.picked !== 'rain') fail('the offer is not kept for the rest of the evening');
  if (b.offered(new Date(2026, 10, 30, 22, 0))) fail('the next evening should offer again');
}
console.log('evening-state ok');
if (argv.includes('--quick')) process.exit();

// ---- 2. in the page
const { chromium } = createRequire(import.meta.url)('playwright');
const url = argv.find(a => !a.startsWith('--')) || 'http://localhost:5179/';
mkdirSync('tests/out', { recursive: true });
const icd = join(dirname(chromium.executablePath()), 'vk_swiftshader_icd.json');
const browser = await chromium.launch(gl ? { args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'] }
  : { args: ['--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader', '--use-angle=vulkan', '--enable-features=Vulkan'], env: { ...process.env, VK_ICD_FILENAMES: icd } });
const page = await browser.newPage({ viewport: { width: 420, height: 820 }, deviceScaleFactor: 1 });
await page.route('**/api.bigdatacloud.net/**', r => r.fulfill({ json: {} }));
await page.route('**/api.open-meteo.com/**', r => r.fulfill({ json: {} }));
const errors = [];
page.on('pageerror', e => errors.push(String(e)));
const R = (fn, arg) => page.evaluate(fn, arg);
const quiet = () => page.waitForFunction(() => !window.__reverie.brain.busy && !window.__reverie.brain.speaking, null, { timeout: 90000 });
// (the page draws ~2 frames a second in a software browser: the evening is run on by hand, as the garden test does)
const run = s => R(s => { const { evening } = window.__reverie; for (let i = 0; i < s * 10; i++) evening.update(.1); }, s);
const st = () => R(() => { const { evening: e, world, radio } = window.__reverie, d = world.daylight.state; return { cosy: e.cosy, dim: +d.dim.toFixed(2), on: e.on, bar: e.bar()?.text || '', rain: radio.mixer.levels.rain, weather: d.asked.weather, idle: world.creature.idling }; });
const at = h => R(h => { const e = window.__reverie.evening; e.clock = () => { const d = new Date(); d.setHours(Math.floor(h), Math.round(h % 1 * 60), 0, 0); return d; }; e.recheck(); }, h);

async function open() {
  await page.goto(url);
  await page.waitForFunction(() => window.__reverie?.evening, null, { timeout: 180000 });
  await page.waitForSelector('#wake:not([hidden])', { timeout: 120000 });
  await R(() => { document.querySelector('#caption').style.display = 'none'; });
}
await open();
await R(() => localStorage.removeItem('reverie.evening.v1'));
await open();

// pictures of the night room: plain night, cosy, and at bedtime (the window kept on night, straight there)
const v = () => page.waitForFunction(() => { const v = window.__reverie.world.view; return v.ready && v.shadersLeft === 0; }, null, { timeout: 300000, polling: 500 });
await v();
await R(async () => { const d = window.__reverie.world.daylight; await d.set({ time: 'night', weather: 'clear' }); d.settle(); });
await page.waitForTimeout(20000);   // (the traced bounce light settles over a few seconds)
for (const [name, dim] of [['0-night', 0], ['1-cosy', .6], ['2-bedtime', 1]]) {
  await R(async dim => { const d = window.__reverie.world.daylight; await d.set({ time: 'night', weather: 'clear' }); d.dim = dim; d.settle(); window.__reverie.evening.update = () => {}; }, dim);
  await page.waitForTimeout(15000);
  await page.screenshot({ path: `tests/out/evening-${name}.png` }); console.log('saved', `tests/out/evening-${name}.png`);
}
await open();   // (a fresh page: the pictures' stand-ins gone)

// by day: no dimming and no offer
await at(14);
await R(() => { window.__reverie.evening.FEEL.afterWake = 2; window.__reverie.evening.FEEL.quiet = 2; });
await page.click('#wake'); await quiet();
await run(25);
let s = await st(); console.log('afternoon:', JSON.stringify(s));
if (s.cosy !== 0 || s.dim !== 0 || s.on) fail('the afternoon should not be cosy');

// 10:30 pm: dimmed, then a yawn and the offer
await page.waitForFunction(() => !window.__reverie.world.creature.busy, null, { timeout: 60000 });   // (its wave first)
await at(22.5);
await run(.3);
s = await st(); console.log('10:30 pm, just offered:', JSON.stringify(s));
if (s.cosy !== 1) fail('10:30 pm should be fully cosy');
if (s.idle !== 'stretch') fail('it should yawn (stretch) as it offers');
await run(2); await quiet();
s = await st(); console.log('after the yawn:', JSON.stringify(s));
if (s.bar !== 'Bedtime?') fail('the Bedtime story / Rain sounds buttons should show');
// (the real window shows the afternoon in this browser's clock, so dim is only applied as much as it is night: set night)
await R(() => window.__reverie.world.daylight.set({ time: 'live', weather: 'live' }));
s = await st();
if (Math.abs(s.dim - .6) > .01) fail(`cosy dim should be .6, is ${s.dim}`);
await page.waitForSelector('#gamebar:not([hidden])', { timeout: 10000 });
const labels = await page.$$eval('#gamebar button', b => b.map(x => x.textContent));
console.log('buttons:', labels.join(', '));
if (labels.join() !== 'Bedtime story,Rain sounds,Not now') fail('the offer buttons are wrong');

// Rain sounds
await page.click('#gamebar button[data-id="evening_rain"]'); await quiet();
s = await st(); console.log('rain on:', JSON.stringify(s));
if (s.rain !== 60 || s.weather !== 'rain' || !/^Rain sounds · fading in 30 min/.test(s.bar) || s.dim !== 1) fail('Rain sounds should play rain (on the window too), show the timer and dim a bit more');
if (!/Bedtime rain is playing/.test(await R(() => window.__reverie.world.scene()))) fail('Claude is not told the bedtime rain is on');
// the fade at the end
await R(() => { window.__reverie.evening.FEEL.sleep = 70; window.__reverie.evening.command({ what: 'rain' }); });
await run(40);
s = await st(); console.log('fading:', JSON.stringify(s));
if (!(s.rain > 0 && s.rain < 60)) fail('the rain should be fading in its last minute');
await R(() => { window.__reverie.evening.FEEL.sleep = 30 * 60; window.__reverie.evening.command({ what: 'rain' }); });
// Stop rain
await page.waitForSelector('#gamebar button[data-id="evening_stop"]', { timeout: 10000 });
await page.click('#gamebar button[data-id="evening_stop"]');
s = await st(); console.log('rain stopped:', JSON.stringify(s));
if (s.rain !== 0 || s.weather !== 'live' || s.on || s.dim !== .6) fail('Stop rain should stop it and put the real sky back');

// a reload the same evening doesn't offer again
await open(); await at(22.5);
await R(() => { window.__reverie.evening.FEEL.afterWake = 2; window.__reverie.evening.FEEL.quiet = 2; });
await page.click('#wake'); await quiet();
await run(30);
s = await st(); console.log('after a reload:', JSON.stringify(s));
if (s.on) fail('it offered twice in one evening');

// Bedtime story (from the offer, asked for again) tells Claude, who starts a story
await R(() => window.__reverie.evening.command({ what: 'offer' }));
await page.waitForSelector('#gamebar button[data-id="evening_story"]', { timeout: 10000 });
await page.click('#gamebar button[data-id="evening_story"]');
await page.waitForTimeout(600); await quiet();
const story = await R(() => !!window.__reverie.storytime.on);
console.log('story on:', story, JSON.stringify(await st()));
if (!story) fail('Bedtime story should start a story');
if ((await st()).dim !== 1) fail('the lights should be at bedtime low during the story');

const bad = errors.filter(e => !/doodle\.js/.test(e));
if (bad.length) fail('page errors: ' + bad.join(' | ').slice(0, 600));
await browser.close();
console.log(process.exitCode ? 'evening: FAILED' : 'evening: all good');
