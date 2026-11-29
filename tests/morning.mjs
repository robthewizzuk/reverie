// The morning hello (morning.js): the light words and the morning hours on their own, then with a browser (start the
// dev server with REVERIE_FAKE=1) a second day's visit at nine in the morning: it walks to the round window and waves,
// the Skip chip is up, and the briefing it asks for has the light and the garden in it. Then a second morning where
// Skip is tapped at once: no briefing is asked for, and the chip goes.
//   node tests/morning.mjs            the words alone
//   REVERIE_FAKE=1 npm run dev -- --port 5179   then   node tests/morning.mjs --page [url]
import { isMorning, lightWords } from '../src/morning.js';
import { dayOf } from '../src/memory.js';

const fail = msg => { console.error('FAIL:', msg); process.exitCode = 1; };
const ok = (cond, msg) => { if (!cond) fail(msg); };

ok(isMorning(new Date('2026-11-29T09:00')) && isMorning(new Date('2026-11-29T05:00')), 'nine and five are mornings');
ok(!isMorning(new Date('2026-11-29T12:00')) && !isMorning(new Date('2026-11-29T03:00')) && !isMorning(new Date('2026-11-29T18:30')), 'noon, three at night and evening are not');
ok(/still dark/.test(lightWords({ night: .9 })), 'dark before sunrise');
ok(/shining/.test(lightWords({ night: 0, cloud: 0 })), 'sunny');
ok(/raining/.test(lightWords({ night: 0, rain: .8 })), 'rain');
ok(/coming up/.test(lightWords({ night: .4 })), 'dawn');
console.log(process.exitCode ? 'morning words: FAILED' : 'morning words: ok');

if (process.argv.includes('--page')) {
  const { createRequire } = await import('node:module');
  const { chromium } = createRequire(import.meta.url)('playwright');
  const { mkdirSync } = await import('node:fs');
  const url = process.argv.find(a => a.startsWith('http')) || 'http://localhost:5179/?debug';
  mkdirSync('tests/out', { recursive: true });
  // (a time zone where it is about nine in the morning now: Etc/GMT-N is N hours ahead of UTC)
  const off = ((9 - new Date().getUTCHours()) % 24 + 24 + 12) % 24 - 12;
  const timezoneId = off === 0 ? 'Etc/GMT' : `Etc/GMT${off > 0 ? '-' : '+'}${Math.abs(off)}`;
  const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'] });

  async function visit(skip) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 820 }, deviceScaleFactor: 1, timezoneId });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    page.on('console', msg => { if (msg.type() === 'error' || /\[reverie\] (stopped|briefing|morning)/.test(msg.text())) console.log('  page:', msg.text().slice(0, 240)); });
    const shot = name => page.screenshot({ path: `tests/out/${name}.png` });
    // yesterday's diary, as if they came yesterday, and a sunflower on the sill
    const y = new Date(Date.now() - 864e5), yd = dayOf(y);
    const kept = { v: 1, name: 'Rob', facts: [], visits: { first: yd, last: yd, days: 1, streak: 1, best: 1, count: 2 }, records: {}, made: [], days: {}, chat: [], seen: {} };
    await page.addInitScript(k => { if (!sessionStorage.getItem('seeded')) { localStorage.setItem('reverie.memory.v1', k); sessionStorage.setItem('seeded', '1'); } }, JSON.stringify(kept));
    await page.goto(url);
    await page.waitForFunction(() => window.__reverie, null, { timeout: 180000 });
    await page.waitForSelector('#wake:not([hidden])', { timeout: 120000 });
    const hour = await page.evaluate(() => new Date().getHours());
    ok(hour >= 5 && hour < 12, `the page's clock says morning (${hour}:00 in ${timezoneId})`);
    await page.evaluate(() => window.__reverie.garden.command({ action: 'plant', plant: 'sunflower' }));
    await page.waitForFunction(() => window.__reverie.today.surprise, null, { timeout: 60000 }).catch(() => fail('no surprise'));
    await page.click('#wake');
    ok(await page.isVisible('#morning-skip'), 'the Skip chip is up');
    ok(/morning hello/.test(await page.textContent('#morning-skip')), 'it says morning hello');
    if (skip) {
      await page.click('#morning-skip');
      ok(await page.isHidden('#morning-skip'), 'the chip goes when tapped');
      await page.waitForTimeout(16000);
      const asked = await page.evaluate(() => window.__reverie.brain.history.map(m => typeof m.content === 'string' ? m.content : JSON.stringify(m.content)).join('\n'));
      ok(!/\[A new day/.test(asked), 'no briefing after Skip: ' + asked.slice(0, 400));
      const back = await page.evaluate(() => { const p = window.__reverie.world.creature.root.position; return Math.hypot(p.x, p.z); });
      ok(back < .1, `back in the middle after Skip (${back.toFixed(2)} away)`);
      await shot('morning-3-skipped');
    } else {
      // it goes to the window
      await page.waitForFunction(() => window.__reverie.world.creature.root.position.z < -.8, null, { timeout: 30000 }).catch(() => fail('it did not go to the window'));
      await page.waitForTimeout(1200);
      await shot('morning-1-window');
      await page.waitForFunction(() => window.__reverie.brain.history.length >= 2 && !window.__reverie.brain.busy, null, { timeout: 90000 }).catch(() => fail('no briefing'));
      const first = await page.evaluate(() => window.__reverie.brain.history[0].content);
      const text = typeof first === 'string' ? first : JSON.stringify(first);
      console.log('briefing asked for:', text.slice(-900));
      ok(/\[A new day/.test(text), 'the briefing was asked for');
      ok(/It is the morning: you just went to the round window and waved good morning to the light \(/.test(text), 'the light is in it');
      ok(/How the garden is doing: Your windowsill garden: .*sunflower/i.test(text), 'the garden is in it');
      ok(/how the garden on the sill is doing/.test(text), 'it is asked to say how the garden is');
      const back = await page.evaluate(() => { const p = window.__reverie.world.creature.root.position; return Math.hypot(p.x, p.z); });
      ok(back < .1, `back in the middle before the briefing (${back.toFixed(2)} away)`);
      await page.waitForFunction(() => document.querySelector('#morning-skip').hidden, null, { timeout: 30000 }).catch(() => fail('the chip stayed up after the briefing'));
      await shot('morning-2-briefing');
    }
    ok(!errors.length, 'no page errors: ' + errors.join(' | '));
    await ctx.close();
  }
  if (!process.argv.includes("--skip-only")) await visit(false);
  await visit(true);
  await browser.close();
  console.log(process.exitCode ? 'morning page: FAILED' : 'morning page: ok');
}
