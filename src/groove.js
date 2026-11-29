// Dancing to music it hears: the engine's beat from the mic (gs.hear Groove and BeatTracker: engine/src/kit/groove.js).
// makeGroove() listens for a beat (start() from a tap or once the mic is allowed; now() gives { beat, phase, bpm, sure }
// or null); freeBeat() is a steady tempo of its own for when it can't hear one.
import { Groove, BeatTracker } from '../engine/src/kit/groove.js';

export { BeatTracker };
/** Listens for a beat through the microphone (raw, with no echo cancelling). ahead: seconds to dance ahead of what was heard. */
export const makeGroove = ({ ahead = .06 } = {}) => new Groove({ ahead });

/**
 * A beat with no microphone: a steady tempo of its own, for dancing when it can't hear (refused, or no mic).
 * now(t) in seconds gives { beat, phase, bpm }.
 */
export const freeBeat = (bpm = 116) => ({ bpm, now: t => { const b = t * bpm / 60; return { beat: Math.floor(b), phase: b - Math.floor(b), bpm, sure: 0 }; } });
