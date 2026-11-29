// Quality check: node tests/quality.mjs   (no browser: src/quality.js is plain numbers)
// The 3D's pixels for a phone and a computer, the frame rate (30 everywhere) and the ?debug line.
import assert from 'node:assert/strict';
import { CANVAS_PX, FPS, threeDPixels, speedLine } from '../src/quality.js';

// pixels: a computer draws the canvas's own, a phone 2 million (about .86 of a 393 x 757 stage at 3x each way)
assert.equal(threeDPixels(false), CANVAS_PX);
assert.equal(threeDPixels(true), 2e6);
{ const canvas = 393 * 757 * 9, side = Math.sqrt(threeDPixels(true) / canvas); assert.ok(side > .84 && side < .88, `a phone's 3D is ${side.toFixed(2)} of its screen each way`); }

// the rate: 30 on every device
assert.equal(FPS, 30);

// the ?debug line
{
  const line = speedLine({ drawn: 30, tier: 'high', klass: 'top', I: { gpuMs: 7.24, cpu: 3.1, rw: 1018, rh: 1961, ow: 1179, oh: 2271, backend: 'webgpu', calls: 170 } });
  assert.equal(line, '30 fps · chip 7.2 ms · code 3.1 ms · 3D 1018x1961 of 1179x2271 · high · webgpu · top · 170 draws');
  assert.equal(speedLine({ drawn: 30, tier: 'medium', klass: 'mid', I: {} }), '30 fps · medium · ? · mid');
}
console.log('quality: pixels by device, 30 frames a second, the debug line ok');
