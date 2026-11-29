// How hard Reverie drives the graphics chip on this device: how many pixels its 3D is drawn at, and how many frames a
// second. No engine imports, so node can test it (tests/quality.mjs); main.js hands it what it needs.

/** The most pixels the page's canvas has (the screen's own up to here: crisp on Retina, not 8 million on a 4K window). */
export const CANVAS_PX = 3.6e6;
// The 3D's own pixels on high and ultra (the engine's HD.leastPx; SGSR 2 makes the rest and is the edge smoothing).
// A computer: the canvas's own, so nothing is upscaled (a laptop's pixels are big enough to see an upscaled edge step).
// A phone or tablet: 2 million, about .86 of a phone screen each way. Its pixels are less than half a laptop's size and
// held closer, so a 3D pixel there still covers less of the eye's view than a laptop's own pixel does, and the chip
// shades a quarter fewer of them each frame.
export const COMPUTER_3D_PX = CANVAS_PX, TOUCH_3D_PX = 2e6;
/** The 3D's pixels for this device (touch: its main pointer is a finger). */
export const threeDPixels = touch => (touch ? TOUCH_3D_PX : COMPUTER_3D_PX);

/** Frames a second, on every device and at all times (Rob's choice, 2026-11-29). A creature that breathes and waves
 * looks smooth at 30, and half the frames of 60 is half the chip's work and heat; the engine keeps its quality budget
 * to this rate, so it can keep a fuller picture where 60 would have made it step effects or size down. */
export const FPS = 30;

/** One line of what the chip is doing, for ?debug (I: the engine's HD.info, drawn: frames drawn in the last second). */
export function speedLine({ drawn, tier, klass, I = {} }) {
  const ms = I.gpuMs != null ? ` · chip ${I.gpuMs.toFixed(1)} ms` : '', cpu = I.cpu != null ? ` · code ${I.cpu.toFixed(1)} ms` : '';
  const size = I.rw ? ` · 3D ${I.rw}x${I.rh} of ${I.ow}x${I.oh}` : '';
  return `${drawn} fps${ms}${cpu}${size} · ${tier} · ${I.backend || '?'} · ${klass}${I.calls ? ` · ${I.calls} draws` : ''}`;
}
