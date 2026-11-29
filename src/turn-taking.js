// Taking turns in a conversation with Reverie: the engine's rules (gs.hear turns: engine/src/kit/turns.js) with
// Reverie's name, which stops it too ("hey Reverie"), and the short answers its games expect, taken as finished sooner.
// Pure (no DOM / Three.js), testable in Node.
//   - Instant 1-2 word barge-in detection while Reverie is speaking
//   - Smart adaptive endpointing (snappy for short commands, patient on trailing hesitations)
//   - Pure hush detection ("stop", "shush", "quiet")
//   - Backchannels ("yeah", "mm-hm", "oh wow"): the little sounds of someone listening, which don't take the turn
import * as turns from '../engine/src/kit/turns.js';

const NAMES = ['reverie'];
// (its games' answers: blackjack, coin flips, dice, battleships squares a1 to f6)
const QUICK = ['hit', 'stand', 'flip', 'throw it', 'clear', 'roll', 'roll a die', 'roll dice',
  ...'abcdef'.split('').flatMap(c => [1, 2, 3, 4, 5, 6].map(n => `${c} ?${n}`))];

export const isBackchannel = turns.isBackchannel;
/** Do these words (heard while Reverie speaks) talk over it? h: brain.yours(text), or null with no echo check. */
export const isBargeIn = (text, h = null) => turns.isBargeIn(text, h, { names: NAMES });
/** Only asking it to stop talking ("stop", "shush", "Reverie, quiet"): nothing more to answer. */
export const isPureHush = text => turns.isPureHush(text, { names: NAMES });
/** How long (ms) a pause must last before the player is taken as finished. */
export const settleDelay = text => turns.settleDelay(text, { quick: QUICK });
