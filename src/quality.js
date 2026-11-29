// How hard Reverie drives the graphics chip on this device: how many pixels its 3D is drawn at, and how many frames a
// second. No engine imports, so node can test it (tests/quality.mjs); main.js hands it what it needs.
//
// The picture comes first: a frame rate is only kept while the engine can hold it at the full picture. Where a device
// can't draw 60 frames a second without the engine shrinking the picture, Reverie goes back to a steady 30 at full
// size (what every device had before) and keeps that for a day, as the engine keeps its own steps.

/** The most pixels the page's canvas has (the screen's own up to here: crisp on Retina, not 8 million on a 4K window). */
export const CANVAS_PX = 3.6e6;
// The 3D's own pixels on high and ultra (the engine's HD.leastPx; SGSR 2 makes the rest and is the edge smoothing).
// A computer: the canvas's own, so nothing is upscaled (a laptop's pixels are big enough to see an upscaled edge step).
// A phone or tablet: 2 million, about .86 of a phone screen each way. Its pixels are less than half a laptop's size and
// held closer, so a 3D pixel there still covers less of the eye's view than a laptop's own pixel does, and the chip
// shades a quarter fewer of them 60 times a second.
export const COMPUTER_3D_PX = CANVAS_PX, TOUCH_3D_PX = 2e6;
/** The 3D's pixels for this device (touch: its main pointer is a finger). */
export const threeDPixels = touch => (touch ? TOUCH_3D_PX : COMPUTER_3D_PX);

// What the engine gives up when frames run late (hd3d.js decide): effects drawn smaller first (measured as lost in the
// frame-to-frame difference), then the picture's size: the 3D's own (HD.res: 1, .92, .85... of each side) or the final
// picture (HD.out: 2, 1.7, 1.45 times the 3D's size at most). The first size step of either kind also holds the final
// picture to 2.4 million pixels, a third fewer than a full canvas, so one step is already plain to see: that is where
// 60 is given up for 30.
export const FULL_OUT = 2;
/** How far the picture is under full size (0: full; more for each step the engine has taken). */
export const softness = (res = 1, out = FULL_OUT) => Math.max(0, 1 - res) + Math.max(0, FULL_OUT - out);
// A picture already soft when 60 starts being tried (it stepped while resting, or last visit) is the engine's to bring
// back: half a minute's hold and a few seconds a step. Still soft after this long at 60, it isn't coming back.
export const SOFT_WAIT = 90000;
const DAY = 24 * 3600 * 1000;
/** Is a kept "30 a second" still good (a day, as the engine keeps where a game settled)? */
export const heldNow = (kept, now = Date.now()) => !!kept && kept.fps === 30 && Math.abs(now - kept.at) < DAY;

/**
 * The frame rate to ask of the engine. load() / save(o): where "30 for a day" is kept ({ fps: 30, at }); now(): ms.
 * Returns { fps(resting), watch(soft, resting), held }:
 *   fps(resting): 30 while it rests (asleep before the tap, or dozing with nobody about) or 60 has been given up;
 *     else 0, the engine's own rate for the device (60 on phones and in browsers, 30 on the weakest).
 *   watch(soft, resting): tell it how soft the picture is now (softness(HD.res, HD.out)), each frame. 60 is given up
 *     when the picture gets softer while 60 is being tried, or has stayed soft for SOFT_WAIT of it; true when that
 *     happened this call. What it does while resting (30 already) is not 60's doing.
 */
export function makePacer({ load = () => null, save = () => {}, now = Date.now } = {}) {
  // (storage that throws, a private window: nothing is kept, and 60 is tried again each visit)
  let held = false; try { held = heldNow(load(), now()); } catch { /* nothing kept */ }
  let last = Infinity, since = 0;   // (last: how soft it was a frame ago; not known yet counts as already soft)
  const give = () => { held = true; try { save({ fps: 30, at: now() }); } catch { /* this visit only */ } return true; };
  return {
    get held() { return held; },
    fps: resting => (held || resting ? 30 : 0),
    watch(soft, resting) {
      if (held) return false;
      const was = last; last = soft;
      if (resting || !(soft > 0)) { since = 0; return false; }
      if (soft > was + 1e-6) return give();
      const t = now(); if (!since) since = t;
      return t - since > SOFT_WAIT ? give() : false;
    },
  };
}

/** One line of what the chip is doing, for ?debug (I: the engine's HD.info, drawn: frames drawn in the last second). */
export function speedLine({ drawn, tier, klass, held, resting, I = {} }) {
  const ms = I.gpuMs != null ? ` · chip ${I.gpuMs.toFixed(1)} ms` : '', cpu = I.cpu != null ? ` · code ${I.cpu.toFixed(1)} ms` : '';
  const size = I.rw ? ` · 3D ${I.rw}x${I.rh} of ${I.ow}x${I.oh}` : '';
  const why = resting ? ' (resting)' : held ? ' (60 given up for a day)' : '';
  return `${drawn} fps${why}${ms}${cpu}${size} · ${tier} · ${I.backend || '?'} · ${klass}${I.calls ? ` · ${I.calls} draws` : ''}`;
}
