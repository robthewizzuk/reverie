// Story time test: asks for a story, and Reverie dims the room, makes a tower and a little dragon that hop down onto the
// rug, speaks as the dragon in its own voice and back, and puts two choices on buttons. Tapping one steers the story;
// a castle is added; the dragon leaves; "the end" clears the stage and brings back its own voice and the real sky. Then
// a calm bedtime story starts softer and slower and Done puts it all away. Pictures in tests/out/story-*.png.
//   REVERIE_FAKE=1 npm run dev -- --port 5179   then   node tests/story.mjs [--gl] [url]
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
const { chromium } = createRequire(import.meta.url)('playwright');
const argv = process.argv.slice(2), gl = argv.includes('--gl');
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
page.on('console', m => { if (m.type() === 'error') console.log('  ' + m.text().slice(0, 300)); });
const fail = msg => { console.error('FAIL:', msg); process.exitCode = 1; };
const R = (fn, arg) => page.evaluate(fn, arg);
const quiet = () => page.waitForFunction(() => !window.__reverie.brain.busy && !window.__reverie.brain.speaking, null, { timeout: 120000 });
const until = (fn, what, timeout = 120000) => page.waitForFunction(fn, null, { timeout }).catch(() => fail(what));
async function say(text) { await page.fill('#say', text); await page.press('#say', 'Enter'); await page.waitForTimeout(400); await quiet(); }
const told = () => R(() => window.__reverie.brain.history.map(m => typeof m.content === 'string' ? m.content : m.content.map(b => b.text || b.content || '').join(' ')).join('\n'));
const stage = () => R(() => window.__reverie.world.stage.all.map(c => c.name));
const voice = () => R(() => JSON.parse(localStorage.getItem('reverie.looks.v1') || '{}').voice || null);
// (frames are slow in a software renderer: the stage's own time is moved on by hand, so things have hopped down)
const settle = () => R(() => { for (let i = 0; i < 50; i++) window.__reverie.world.update(.05); });
async function shot(name) { await settle(); await page.waitForTimeout(1200); await page.screenshot({ path: `tests/out/story-${name}.png` }); console.log('saved', `tests/out/story-${name}.png`); }

await page.goto(url);
await page.waitForFunction(() => window.__reverie?.storytime, null, { timeout: 180000 });
await page.waitForSelector('#wake:not([hidden])', { timeout: 120000 });
await R(() => { document.querySelector('#caption').style.display = 'none'; });
await page.click('#wake');
await quiet();
const loose = () => R(() => { let n = 0; window.__reverie.world.view.scene.traverse(o => { if (o.userData?.flex && o.parent === window.__reverie.world.view.scene) n++; }); return n; });
const before = await loose();
const own = (await voice()) || { name: '', size: .92, lively: .65, effect: 'none', pitch: 1, speed: 1, echo: 'none' };
const same = (a, b) => !!a && !!b && Object.keys({ ...a, ...b }).every(k => a[k] === b[k]);

// a story: the sky dims, a tower and a dragon come out and stand on the rug, the dragon speaks in its own voice
await say('tell me a story');
await until(() => window.__reverie.storytime.on && window.__reverie.world.stage.all.length >= 2 && window.__reverie.storytime.state.active.choices.length === 2, 'the story did not start with a tower, a dragon and two choices');
let t = await told();
if (!/now standing on the rug/.test(t)) fail('nothing stood on the rug');
if (!/You are speaking as Pip now/.test(t)) fail('it never spoke as Pip');
if (await R(() => window.__reverie.world.daylight.state.asked.time) !== 'night') fail('the room did not go to night');
await settle();
if (await R(() => window.__reverie.world.seat?.pos?.[2] !== 2.6)) fail('the camera did not move back to see the stage');
if (await R(() => !!window.__reverie.world.held)) fail('a story thing was left in its hands');
const pipVoice = await R(() => window.__reverie.storytime.state.active.cast[0]?.voice);
const narr = await voice();
if (!pipVoice || pipVoice.pitch === (narr?.pitch ?? 1)) fail('Pip has no voice of its own: ' + JSON.stringify(pipVoice));
if (!same(narr, own)) fail('the narrator voice was not its own again: ' + JSON.stringify({ narr, own }));
console.log('on the stage:', await stage());
await shot('1-stage');

// the choices are buttons; tapping one carries the story on with it
const buttons = await page.$$eval('#gamebar button', b => b.map(x => x.textContent));
if (buttons.join() !== 'Fly to the moon,Dig for treasure,Done') fail('the buttons were ' + buttons.join());
await page.click('#gamebar button[data-id="story_pick_0"]');
await page.waitForTimeout(400); await quiet();
t = await told();
if (!/They tapped a choice: "Fly to the moon"/.test(t)) fail('Claude did not hear the choice');
if (await R(() => window.__reverie.storytime.state.active.choices.length)) fail('the choices stayed after one was picked');
if (await R(() => window.__reverie.world.daylight.state.asked.time) !== 'dawn') fail('the scene did not move to dawn');
if (await page.$$eval('#gamebar button', b => b.length) !== 1) fail('the choice buttons did not go');

// more scenery, then the dragon leaves
await say('make a castle for the story');
await until(() => window.__reverie.world.stage.all.some(c => /castle/.test(c.name)), 'no castle on the stage');
await shot('2-castle');
await say('the dragon flies away');
await until(() => !window.__reverie.world.stage.all.some(c => c.name === 'Pip'), 'Pip did not leave the stage');
console.log('after Pip left:', await stage());

// the end: the stage empties, its own voice and the real sky come back
await say('the end');
await until(() => !window.__reverie.storytime.on && window.__reverie.world.stage.all.length === 0, 'the story did not end with an empty stage');
await page.waitForTimeout(1500);
await settle(); await settle();
const left = await loose();
if (await R(() => window.__reverie.world.daylight.state.asked.time) !== 'live') fail('the real sky did not come back');
if (!same(await voice(), own)) fail('its own voice did not come back');
if (!/went away in puffs/.test(await told())) fail('Claude was not told the stage was cleared');
if (await R(() => !!window.__reverie.world.seat)) fail('the camera stayed at the story seat');
if (left !== before) fail(`${left - before} story things were left in the room`);
await shot('3-end');

// a calm bedtime story: the narrator softer and slower; Done puts it away
await say('tell me a bedtime story');
await until(() => window.__reverie.storytime.state.active?.calm && window.__reverie.world.stage.all.length >= 2, 'the bedtime story did not start');
const calmV = await voice();
if (!(calmV?.speed < 1)) fail('the bedtime narrator is not slower: ' + JSON.stringify(calmV));
await shot('4-bedtime');
await page.click('#gamebar button[data-id="story_end"]');
await until(() => !window.__reverie.storytime.on && window.__reverie.world.stage.all.length === 0, 'Done did not put the story away');
if (!same(await voice(), own)) fail('its own voice did not come back after Done');

// the page's own way in, for cosy evenings
const news = await R(() => window.__reverie.storytime.bedtime({ theme: 'a sleepy owl' }));
if (!/^\[story\] They asked for a bedtime story about a sleepy owl\. A calm bedtime story started/.test(news)) fail('bedtime() said ' + news);
await R(() => window.__reverie.storytime.command({ action: 'end' }));

if (errors.length) fail('page errors: ' + errors.join(' | '));
console.log(process.exitCode ? 'story: FAILED' : 'story: ok');
await browser.close();
