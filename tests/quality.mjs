// Quality check: node tests/quality.mjs   (no browser: src/quality.js is plain numbers)
// The 3D's pixels for a phone and a computer, and the frame rate: 60 while the picture stays full, 30 for a day once
// the engine has had to shrink it, 30 while it rests.
import assert from 'node:assert/strict';
import { CANVAS_PX, threeDPixels, makePacer, heldNow, speedLine, softness, SOFT_WAIT } from '../src/quality.js';

// pixels: a computer draws the canvas's own, a phone 2 million (about .86 of a 393 x 757 stage at 3x each way)
assert.equal(threeDPixels(false), CANVAS_PX);
assert.equal(threeDPixels(true), 2e6);
{ const canvas = 393 * 757 * 9, side = Math.sqrt(threeDPixels(true) / canvas); assert.ok(side > .84 && side < .88, `a phone's 3D is ${side.toFixed(2)} of its screen each way`); }

// how soft: nothing at full size, more for each step of the 3D's size or the final picture's
assert.equal(softness(1, 2), 0); assert.equal(softness(), 0);
assert.ok(softness(.92, 2) > 0 && softness(1, 1.7) > 0 && softness(.85, 2) > softness(.92, 2) && softness(.92, 1.7) > softness(.92, 2));

// the rate: the engine's own (0) until the picture goes soft, then 30, kept
{
  let kept = null, t = 1e12;
  const p = makePacer({ load: () => kept, save: o => { kept = o; }, now: () => t });
  assert.equal(p.fps(false), 0, 'awake and attended: the engine\'s own rate (60)');
  assert.equal(p.fps(true), 30, 'resting: 30');
  assert.equal(p.watch(0, false), false, 'full size: nothing to give up');
  assert.equal(p.watch(softness(.85), true), false, 'a step seen while resting is not 60\'s doing');
  // it wakes with the picture still soft from that: the engine has SOFT_WAIT to bring it back
  assert.equal(p.watch(softness(.85), false), false); t += SOFT_WAIT - 1000;
  assert.equal(p.watch(softness(.92), false), false, 'climbing back');
  assert.equal(p.watch(0, false), false); assert.equal(p.held, false);
  t += SOFT_WAIT * 3; assert.equal(p.watch(0, false), false, 'full for a long while: still 60');
  assert.equal(p.watch(softness(.92), false), true, 'the first size step while 60 is tried: 60 is given up');
  assert.equal(p.held, true); assert.equal(p.fps(false), 30); assert.deepEqual(kept, { fps: 30, at: t });
  assert.equal(p.watch(softness(.77), false), false, 'given up once');
  // the next visit, within a day: still 30; a day on: 60 is tried again
  const at = t;
  t = at + 23 * 3600e3; assert.equal(makePacer({ load: () => kept, now: () => t }).fps(false), 30);
  t = at + 25 * 3600e3; assert.equal(makePacer({ load: () => kept, now: () => t }).fps(false), 0);
  assert.equal(heldNow(null), false); assert.equal(heldNow({ fps: 60, at: Date.now() }), false); assert.equal(heldNow('junk'), false);
  assert.equal(makePacer({ load: () => { throw new Error('no storage'); } }).fps(false), 0, 'storage that throws is no reason to stop');
}
// the final picture stepping (the 3D still at its full step) counts as much
{ const p = makePacer({ now: () => 0 }); p.watch(0, false); assert.equal(p.watch(softness(1, 1.7), false), true); }
// soft from the first frame it is watched (where it settled last visit) and never back: given up after SOFT_WAIT of 60
{
  let t = 5e6; const p = makePacer({ now: () => t });
  assert.equal(p.watch(softness(.92), false), false); t += SOFT_WAIT / 2;
  assert.equal(p.watch(softness(.92), true), false, 'resting in between: the wait starts again');
  assert.equal(p.watch(softness(.92), false), false); t += SOFT_WAIT / 2 + 1000; assert.equal(p.watch(softness(.92), false), false);
  t += SOFT_WAIT / 2; assert.equal(p.watch(softness(.92), false), true);
}
// a storage that can't save: given up for this visit all the same
{ const p = makePacer({ save: () => { throw new Error('full'); }, now: () => 0 }); p.watch(0, false); assert.equal(p.watch(.1, false), true); assert.equal(p.fps(false), 30); }

// the ?debug line
{
  const line = speedLine({ drawn: 60, tier: 'high', klass: 'top', held: false, resting: false, I: { gpuMs: 7.24, cpu: 3.1, rw: 1018, rh: 1961, ow: 1179, oh: 2271, backend: 'webgpu', calls: 170 } });
  assert.equal(line, '60 fps · chip 7.2 ms · code 3.1 ms · 3D 1018x1961 of 1179x2271 · high · webgpu · top · 170 draws');
  assert.match(speedLine({ drawn: 30, tier: 'medium', klass: 'mid', held: true, resting: false, I: {} }), /^30 fps \(60 given up for a day\) · medium · \? · mid$/);
  assert.match(speedLine({ drawn: 30, tier: 'high', klass: 'top', held: false, resting: true, I: {} }), /\(resting\)/);
}
console.log('quality: pixels by device, 60 while the picture is full, 30 kept for a day, the debug line ok');
