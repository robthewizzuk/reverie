// Props that move like they're alive: the engine's springy props (gs.models Springy: engine/src/kit/models/springy.js),
// a squash and stretch as they pop into its hands, land where it puts them and vanish, a wobble when tapped or bumped,
// and their own small movements (an animal breathes, a fan's blades turn, a flag flies, a lamp glows). Every prop's
// shape sits in a "flex" group at its base (flexFor), so it squashes onto the surface it stands on.
import { Springy, flexFor, squashScale, FEEL as BASE } from '../engine/src/kit/models/springy.js';

export { flexFor, squashScale };
// how each move feels: the engine's, with a prop's own light toned to the room. About the desk lamp's, a small pool on
// what is near it. (The engine's own, 6 reaching a couple of metres, is for a game's lantern outdoors; on a shelf against
// the pale wall at night it burnt a big white blot into the wall and washed out everything round it.)
export const FEEL = { ...BASE, glow: { i: .35, reach: .85 } };

export const makeMotion = ({ view, fx, sound = () => {} }) => Springy({ view, fx, feel: FEEL, sound });
