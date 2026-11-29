// Build together test: starts a little house from a crate, adds a roof on top, a door low on the front, a window high
// on the left of the front and a chimney on the roof; takes a part off and puts it back; names it; puts it on the
// shelf; reloads and checks it came back from its parts; fetches it back and adds one more. Pictures in tests/out/build-*.png.
//   REVERIE_FAKE=1 npm run dev -- --port 5179   then   node tests/build.mjs [url]
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import { mkdirSync } from 'node:fs';

const url = process.argv[2] || 'http://localhost:5179/?debug';
mkdirSync('tests/out', { recursive: true });
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'] });
const page = await browser.newPage({ viewport: { width: 420, height: 820 }, deviceScaleFactor: 1 });
await page.route('**/api.bigdatacloud.net/**', r => r.fulfill({ json: {} }));
await page.route('**/api.open-meteo.com/**', r => r.fulfill({ json: {} }));
const errors = [];
page.on('pageerror', e => errors.push(String(e)));
page.on('console', m => { if (m.type() === 'error') console.log('  page:', m.text().slice(0, 300)); });
const shot = name => page.screenshot({ path: `tests/out/build-${name}.png` });
const fail = msg => { console.error('FAIL:', msg); process.exitCode = 1; };
const R = (fn, arg) => page.evaluate(fn, arg);
const lastResult = () => R(() => { const h = window.__reverie.brain.history; for (let i = h.length - 1; i >= 0; i--) { const c = h[i].content; if (Array.isArray(c)) { const r = c.find(b => b.type === 'tool_result'); if (r) return String(r.content); } } return ''; });
const settled = () => !window.__reverie.brain.busy && !window.__reverie.world.walking;
const building = () => R(() => window.__reverie.world.building);

async function wake() {
  await page.waitForFunction(() => window.__reverie, null, { timeout: 180000 });
  await page.waitForSelector('#wake:not([hidden])', { timeout: 60000 });
  await page.click('#wake');
  await page.waitForTimeout(800);
}
async function ask(text, until = settled, timeout = 120000) {
  await page.fill('#say', text); await page.press('#say', 'Enter');
  await page.waitForTimeout(400);
  await page.waitForFunction(until, null, { timeout }).catch(() => fail(`"${text}" did not finish`));
  await page.waitForTimeout(700);
  const r = await lastResult(); console.log(`  ${text}\n    -> ${r.slice(0, 260)}`);
  return r;
}
// the newest part's box against the rest of the thing, in the creation's own frame
const lastPartBox = () => R(() => {
  const h = window.__reverie.world.held, g = h?.pivot.userData.thing; if (!g) return null;
  h.pivot.rotation.set(0, 0, 0); h.pivot.updateMatrixWorld(true);   // (it spins in its hands: boxes are taken square on)
  const THREE = window.__reverie.gs.hd.THREE, inv = new THREE.Matrix4().copy(g.matrixWorld).invert();
  const boxOf = o => { const b = new THREE.Box3().setFromObject(o).applyMatrix4(inv); return { min: b.min.toArray(), max: b.max.toArray() }; };
  const nodes = g.children, last = nodes[nodes.length - 1];
  const rest = new THREE.Box3(); for (const n of nodes.slice(0, -1)) rest.union(new THREE.Box3().setFromObject(n));
  rest.applyMatrix4(inv);
  return { last: boxOf(last), rest: { min: rest.min.toArray(), max: rest.max.toArray() }, n: nodes.length };
});

await page.goto(url); await wake();
await R(() => { localStorage.removeItem('reverie.room.v1'); localStorage.removeItem('reverie.achievements.v1'); });
await page.reload(); await wake();

// 1. the base, in its hands
await ask("let's build a little house from a wooden crate");
let b = await building();
if (b?.parts.length !== 1 || b.name !== 'a little house') fail('the build did not start with a base: ' + JSON.stringify(b));

// 2. a roof stood on top, as wide as the crate
await ask('add a red roof on top full');
let box = await lastPartBox();
if (!box || box.n !== 2) fail('the roof was not added: ' + JSON.stringify(box));
else {
  const { last, rest } = box, w = v => v.max[0] - v.min[0];
  if (last.min[1] < rest.max[1] - .35 * (last.max[1] - last.min[1]) - .01 || last.max[1] < rest.max[1] + .1) fail('the roof is not on top: ' + JSON.stringify(box));   // (its eaves come down over the walls a little)
  if (last.max[2] - last.min[2] < .95 * (rest.max[2] - rest.min[2])) fail('a full roof does not cover the crate front to back: ' + JSON.stringify(box));
  if (w(last) < .9 * w(rest)) fail('a full roof is narrower than the crate: ' + JSON.stringify(box));
}

// 3. a door low on the front: its bottom at the crate's bottom, in front
await ask('add a round door on the front low small');
box = await lastPartBox();
if (box) {
  const { last } = box, crate = await R(() => { const h = window.__reverie.world.held; h.pivot.rotation.set(0, 0, 0); h.pivot.updateMatrixWorld(true); const g = h.pivot.userData.thing, THREE = window.__reverie.gs.hd.THREE, inv = new THREE.Matrix4().copy(g.matrixWorld).invert(); const b = new THREE.Box3().setFromObject(g.children[0]).applyMatrix4(inv); return { min: b.min.toArray(), max: b.max.toArray() }; });
  if (Math.abs(last.min[1] - crate.min[1]) > .03 * (crate.max[1] - crate.min[1]) + .01) fail('the door is not at the bottom: ' + JSON.stringify({ last, crate }));
  if (last.max[2] < crate.max[2] - .1 * (crate.max[2] - crate.min[2])) fail('the door is not on the front: ' + JSON.stringify({ last, crate }));   // (on the slats, which sit a little inside the crate's frame)
}

// 4. a window, a chimney on the roof; undo one, put it back
await ask('add a little window on the front high left small');
await ask('add a brick chimney on top of the roof right small');
b = await building();
if (b?.parts.length !== 5) fail('not five parts: ' + JSON.stringify(b?.parts.map(p => p.words)));
if (b && !(b.parts[4].on === 1)) fail('the chimney is not on the roof: ' + JSON.stringify(b.parts[4]));
await ask('take the last part off');
if ((await building())?.parts.length !== 4) fail('undo did not take the chimney off');
await ask('add a brick chimney on top of the roof right small');
await ask('call it the cosy cottage');
b = await building();
if (b?.name !== 'the cosy cottage' || b.parts.length !== 5) fail('not named or lost parts: ' + JSON.stringify(b));
await page.waitForTimeout(800);
await shot('1-in-hands');
const badges = await R(() => window.__reverie.achievements?.earned?.().map(a => a.id) || []);
if (!badges.includes('build_2')) fail('no Builder badge: ' + badges);

// 5. onto the shelf, kept with its parts
await ask('put it on the shelf');
let room = await R(() => window.__reverie.world.room);
const kept = room.find(i => i.spot === 'on the shelf');
if (!kept || kept.parts?.length !== 5 || kept.words !== 'the cosy cottage') fail('the cottage is not kept on the shelf with its parts: ' + JSON.stringify(room));
if (!/the cosy cottage \(on the shelf\)/.test(await R(() => window.__reverie.world.scene()))) fail('Claude is not told the cottage is on the shelf');
await page.waitForTimeout(800);
await shot('2-on-shelf');

// 6. after a reload it is back, made again from its parts
await page.reload(); await wake();
await page.waitForFunction(() => window.__reverie.world.kept.length === 1, null, { timeout: 120000 }).catch(() => fail('the cottage did not come back after a reload'));
const parts = await R(() => window.__reverie.world.kept[0]?.pivot.userData.thing?.children.length);
if (parts !== 5) fail('the cottage came back with ' + parts + ' parts');
await page.waitForTimeout(1500);
await shot('3-after-reload');

// 7. fetched back and one more part added
await ask('bring the cottage back');
await ask('add a yellow flag on top of the chimney tiny');
b = await building();
if (b?.parts.length !== 6 || b.name !== 'the cosy cottage') fail('could not carry on building after fetching it back: ' + JSON.stringify(b));
await page.waitForTimeout(800);
await shot('4-more');

// 8. a new build while holding one starts fresh (the cottage is put down)
await ask("let's build a robot from a tin can");
b = await building();
if (b?.parts.length !== 1 || b.name !== 'a robot') fail('a new build did not start fresh: ' + JSON.stringify(b));

if (errors.length) fail('page errors: ' + errors.join(' | '));
await browser.close();
console.log(process.exitCode ? 'build: failed' : 'build: ok');
