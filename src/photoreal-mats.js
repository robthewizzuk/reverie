// Fine surface detail for the room, drawn in code: the engine's bump and roughness maps (gs.models surface:
// engine/src/kit/models/surface-maps.js). Each set is made once and shared. (THREE is no longer needed: kept in the
// calls so the room's code reads as before.)
import { plasterMaps as plaster, weaveMaps as weave, brushedMaps, ceramicMaps } from '../engine/src/kit/models/surface-maps.js';

/** Soft limewash plaster micro-grain bump + roughness map for workshop walls. */
export const plasterMaps = () => plaster();
/** Woven rug bump + roughness. */
export const weaveMaps = (THREE, repeat = [10, 10]) => weave(repeat);
/** Directional brushed brass roughness + bump map for the mirror frame and the clock. */
export const brushedBrassMaps = () => brushedMaps();
/** Subtle potter's wheel ceramic rings bump map for the vase, mug, and planter. */
export const ceramicBump = () => ceramicMaps().bumpMap;
