// Workshop radio test (radio.js): every station is heard. In the page, tunes the radio to each of its six stations in
// turn (and by tapping through them) and measures the page's sound with an analyser: each must be louder than
// silence, and the radio must not have logged a failed start. (Before the fix, only lo-fi made a sound: the five
// noise stations took audio()'s { ctx, out } for the AudioContext and threw.)
//   REVERIE_FAKE=1 npm run dev -- --port 5179   then   node tests/radio.mjs [url]
import { createRequire } from 'node:module';
import { STATION_NAMES } from '../src/radio-state.js';
const argv = process.argv.slice(2);
const fail = msg => { console.error('FAIL:', msg); process.exitCode = 1; };

const { chromium } = createRequire(import.meta.url)('playwright');
const url = argv.find(a => !a.startsWith('--')) || 'http://localhost:5179/';
const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 420, height: 820 }, deviceScaleFactor: 1 });
await page.route('**/api.bigdatacloud.net/**', r => r.fulfill({ json: {} }));
await page.route('**/api.open-meteo.com/**', r => r.fulfill({ json: {} }));
const errors = [], warns = [];
page.on('pageerror', e => errors.push(String(e)));
page.on('console', m => { if (/\[radio\]/.test(m.text())) warns.push(m.text()); });
const R = (fn, arg) => page.evaluate(fn, arg);

await page.goto(url);
await page.waitForFunction(() => window.__reverie?.radio, null, { timeout: 180000 });
// an analyser on the page's sound (the same audio() the radio plays through)
await R(async () => {
  const { audio } = await import('/engine/src/sfx.js');
  const a = audio(); await a.ctx.resume();
  const an = a.ctx.createAnalyser(); an.fftSize = 2048; a.out.connect(an);
  const buf = new Float32Array(an.fftSize);
  window.__level = async () => {
    let peak = 0;
    for (let i = 0; i < 20; i++) {
      await new Promise(r => setTimeout(r, 50));
      an.getFloatTimeDomainData(buf);
      let s = 0; for (const v of buf) s += v * v;
      peak = Math.max(peak, Math.sqrt(s / buf.length));
    }
    return peak;
  };
});

const quiet = await R(async () => { window.__reverie.radio.stop(); await new Promise(r => setTimeout(r, 300)); return window.__level(); });
console.log('off', quiet.toFixed(5));
if (quiet > .002) fail(`the room is not quiet with the radio off (${quiet})`);

for (const st of STATION_NAMES) {
  const r = await R(async st => {
    const text = await window.__reverie.radio.command({ action: 'play', station: st });
    await new Promise(r => setTimeout(r, st === 'lofi' ? 2500 : 400));
    return { text, station: window.__reverie.radio.state.station, level: await window.__level() };
  }, st);
  console.log(st.padEnd(10), r.level.toFixed(5), r.text);
  if (r.station !== st) fail(`asked for ${st}, tuned to ${r.station}`);
  if (!(r.level > .003)) fail(`${st} is silent (level ${r.level})`);
}

// tapping through: off, then each station in turn, then off again
await R(() => window.__reverie.radio.stop());
for (let i = 0; i <= STATION_NAMES.length; i++) {
  const r = await R(async () => {
    const t = await window.__reverie.radio.command({ action: 'next' });
    await new Promise(r => setTimeout(r, 400));
    const { radio } = window.__reverie;
    return { t, playing: radio.state.playing, station: radio.state.station, level: await window.__level() };
  });
  const want = STATION_NAMES[i];
  if (want) {
    if (!r.playing || r.station !== want) fail(`tap ${i + 1} should play ${want}, got ${r.playing ? r.station : 'off'}`);
    else if (want !== 'lofi' && !(r.level > .003)) fail(`tap ${i + 1} (${want}) is silent`);
  } else if (r.playing) fail('the tap after the last station should switch the radio off');
}
await R(() => window.__reverie.radio.stop());

if (warns.length) fail(`radio warnings: ${warns.join(' | ')}`);
if (errors.length) fail(`page errors: ${errors.join(' | ')}`);
await browser.close();
console.log(process.exitCode ? 'radio FAILED' : 'radio ok');
