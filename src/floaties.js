// Little things that float up and fade: hearts when Reverie gets happier or its pet is patted, and a sleepy "z" over a
// pet that has curled up. The engine's (gs.fx3d Floaties: engine/src/kit/floaties.js), at Reverie's own size.
import { Floaties } from '../engine/src/kit/floaties.js';

export const makeFloaties = scene => Floaties(scene);
