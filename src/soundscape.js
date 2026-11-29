// The workshop radio's soundscapes: the engine's ambience (gs.sound Ambience: engine/src/kit/ambience.js), six layers
// mixed in code (rain, fire, cafe, waves, wind, binaural beats) with no audio files, and Reverie's words for what plays.
// (It plays through the page's sound, so the echo canceller takes it out of what the mic hears too.)
import { Ambience, AMBIENCE_LAYERS, AMBIENCE_PRESETS, BINAURAL_MODES } from '../engine/src/kit/ambience.js';

export const LAYERS = AMBIENCE_LAYERS;
export { BINAURAL_MODES };
export const SOUNDSCAPE_PRESETS = AMBIENCE_PRESETS;

export function makeSoundscapeMixer() {
  const a = Ambience();
  return {
    get active() { return a.active; },
    get levels() { return a.levels; },
    get binauralMode() { return a.binauralMode; },
    mix: (patch, mode) => a.mix(patch, mode),
    preset(name) {
      const key = String(name || '').toLowerCase().trim().replace(/[\s-]+/g, '_');
      if (!a.preset(name)) return { error: `Unknown soundscape preset "${name}". Presets: ${Object.keys(AMBIENCE_PRESETS).join(', ')}.` };
      return { text: `Playing "${AMBIENCE_PRESETS[key].label}" soundscape (${a.summary()}).` };
    },
    stop: () => a.stop(),
    summary: () => a.summary(),
  };
}
