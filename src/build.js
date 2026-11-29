// Build together: one bigger thing put together from parts asked for one at a time ("a red roof on top", "a round
// door on the front"). Each part is made by the generator on its own, then fixed where it was asked: stood on top of
// what is there (on the surface the rays find, so a chimney sits on a sloping roof), against a front, back or side
// (turned to face out, so a door or a window faces the way that side does), or underneath. What is kept is each
// part's words, seed and where it went, so the whole thing comes back the same from its recipe next time.
//
// Only the layout is here, in the creation's own space: the first part (the base) is 1 unit at its longest side, its
// front towards +z. world.js holds it, carries it and keeps it in the room. No world, no engine state in here.
import gs from '../engine/src/gamescroll.js';

export const MAX_PARTS = 10;
export const WHERE = ['top', 'front', 'back', 'left', 'right', 'under'];
/** How big a part is, as a share of the longest side of what it goes on; full: as wide as that side (a roof). */
export const SIZES = { tiny: .14, small: .26, medium: .42, large: .65, full: null };
const TURN = { front: 0, back: Math.PI, left: -Math.PI / 2, right: Math.PI / 2, top: 0, under: 0 };
const SAID = { top: 'on top', front: 'on the front', back: 'on the back', left: 'on the left side', right: 'on the right side', under: 'underneath' };

const T = () => gs.hd.THREE;
const round = x => +x.toFixed(4);
function boundsOf(o) { o.updateMatrixWorld(true); return new (T().Box3)().setFromObject(o); }

/**
 * Where on a face a spot's words point: across (-1 left .. 1 right), depth (-1 back .. 1 front) and height (-1 low ..
 * 1 high), each 0 when not said. "low left", "high", "at the back", "middle".
 */
export function spotOf(words = '') {
  const t = ` ${String(words).toLowerCase()} `;
  const has = re => re.test(t);
  return {
    across: has(/\bleft\b/) ? -1 : has(/\bright\b/) ? 1 : 0,
    depth: has(/\b(front|forward)\b/) ? 1 : has(/\b(back|rear|behind)\b/) ? -1 : 0,
    height: has(/\b(low|bottom|ground|floor|base)\b/) ? -1 : has(/\b(high|top|upper)\b/) ? 1 : 0,
  };
}

/** The index of the part a few words name ("the roof", "door"), newest first; -1 for none. */
export function findPart(words, parts) {
  const t = String(words || '').toLowerCase().replace(/^(the|a|an|that|this)\s+/, '').trim();
  if (!t) return -1;
  const ws = t.split(/\s+/).filter(w => w.length > 2);
  for (let i = parts.length - 1; i >= 0; i--) if (`${parts[i].words} ${parts[i].short || ''}`.toLowerCase().includes(t)) return i;
  for (let i = parts.length - 1; i >= 0; i--) if (ws.some(w => `${parts[i].words} ${parts[i].short || ''}`.toLowerCase().includes(w))) return i;
  return -1;
}

/** A part's thing in a node of its own: its middle at the node's middle, its longest side `size` long. */
function nodeFor(thing, size) {
  const node = new (T().Group)(); node.name = 'build:part';
  thing.removeFromParent(); thing.position.set(0, 0, 0); thing.scale.setScalar(1);
  const s = boundsOf(thing).getSize(new (T().Vector3)());
  thing.scale.setScalar(size / Math.max(1e-4, s.x, s.y, s.z));
  const c = boundsOf(thing).getCenter(new (T().Vector3)());
  thing.position.sub(c);
  thing.traverse(m => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
  node.add(thing);
  return node;
}

/** The whole thing again from its kept parts; make(words, seed) resolves a generated thing (or null). */
export async function rebuild(parts, make) {
  const g = new (T().Group)(); g.name = 'build';
  const things = await Promise.all(parts.map(p => Promise.resolve(make(p.words, p.seed)).catch(() => null)));
  parts.forEach((p, i) => {
    if (!things[i]) return;
    const node = nodeFor(things[i], p.size);
    node.position.set(...p.at); node.rotation.y = p.ry || 0; node.scale.z = p.stretch || 1;
    node.userData.part = i; g.add(node);
  });
  return g.children.length ? g : null;
}

/** The first part: the base everything else goes on, 1 unit at its longest side, standing on y = 0. */
export function startWith(group, thing, rec) {
  const node = nodeFor(thing, 1), h = boundsOf(node).getSize(new (T().Vector3)()).y;
  node.position.set(0, h / 2, 0); node.userData.part = 0; group.add(node);
  return { ...rec, size: 1, at: [0, round(h / 2), 0], ry: 0, where: 'base' };
}

const ray = () => (ray.r ||= new (T().Raycaster)());
// the nearest point of these meshes along a ray, or null
function hitOn(targets, from, dir) {
  const r = ray(); r.set(from, dir); r.far = 50;
  const hits = r.intersectObjects(targets, true).filter(h => h.object.visible !== false && h.object.isMesh);
  return hits[0]?.point || null;
}

/**
 * Puts a new part's thing on the group as asked. o: { where, on (index of the part it goes on, or -1 for the whole
 * thing), spot (words), size (a SIZES key), facing ('out' or 'front') }. The group must be at its own origin (not
 * scaled or moved). Returns the part's record to keep: { size, at, ry, where, on }.
 */
export function addTo(group, thing, rec, o = {}) {
  const THREE = T(), V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
  const where = WHERE.includes(o.where) ? o.where : 'top';
  group.removeFromParent();   // (its own frame is the world's while it is laid out: not the hands it is held in)
  group.position.set(0, 0, 0); group.rotation.set(0, 0, 0); group.scale.setScalar(1); group.updateMatrixWorld(true);
  const targets = o.on >= 0 ? group.children.filter(n => n.userData.part === o.on) : group.children;
  const B = new THREE.Box3(); for (const n of targets) B.union(boundsOf(n));
  const ts = B.getSize(V()), tc = B.getCenter(V()), longest = Math.max(ts.x, ts.y, ts.z);
  const ry = o.facing === 'front' ? 0 : TURN[where];
  // its size: a share of what it goes on, or as wide as the side it covers
  const probe = nodeFor(thing, 1); probe.rotation.y = ry;
  const p1 = boundsOf(probe).getSize(V());
  let size, stretch = 1;
  if (o.size === 'full') {
    // as wide as the side it covers; on top or underneath, drawn out front to back to cover that way too (a roof on a
    // cube of a crate), by half again at most either way
    const flat = where === 'top' || where === 'under', k = flat ? ts.x / p1.x * 1.06 : where === 'left' || where === 'right' ? ts.z / p1.z : ts.x / p1.x;
    size = Math.min(k, 1.5 * longest / Math.max(p1.x, p1.y, p1.z));
    if (flat) stretch = Math.min(1.5, Math.max(.67, ts.z * 1.06 / (p1.z * size)));
  } else size = (SIZES[o.size] ?? SIZES.medium) * longest;
  const node = nodeFor(thing, size); node.rotation.y = ry; node.scale.z = stretch; node.userData.part = group.children.length ? Math.max(...group.children.map(n => n.userData.part)) + 1 : 0;
  const ps = boundsOf(node).getSize(V());
  // where on the face: a spot's words move it towards an edge, never off it
  const s = spotOf(o.spot), slide = (u, t, p, k = .9) => u * Math.max(0, (t - p) / 2) * k;
  let x = tc.x, y = tc.y, z = tc.z;
  if (where === 'top' || where === 'under') {
    x += slide(s.across, ts.x, ps.x); z += slide(s.depth, ts.z, ps.z);
    if (where === 'top') {
      // stood on what is there: the surface a ray down its middle finds (a sloping roof, a dome), a little sunk in
      const hit = hitOn(targets, V(x, B.max.y + 1, z), V(0, -1, 0));
      y = (hit ? hit.y : B.max.y) - .08 * ps.y + ps.y / 2;
    } else y = B.min.y + .06 * ps.y - ps.y / 2;
  } else {
    // against a side: low puts its bottom at the bottom of what it goes on (a door), high near the top (a window)
    y = s.height < 0 ? B.min.y + ps.y / 2 : tc.y + slide(s.height, ts.y, ps.y, .8);
    const side = where === 'front' || where === 'back';
    if (side) x += slide(s.across, ts.x, ps.x); else z += slide(s.depth, ts.z, ps.z);
    const out = { front: V(0, 0, 1), back: V(0, 0, -1), left: V(-1, 0, 0), right: V(1, 0, 0) }[where];
    // the side as it stands under the part: rays in at its middle and towards its corners, the outermost hit (a
    // crate's frame and brace stand proud of its slats: a door on the slats was hidden behind them; a pumpkin's middle)
    let face = null;
    for (const [du, dv] of [[0, 0], [-.4, -.4], [.4, -.4], [-.4, .4], [.4, .4]]) {
      const a = side ? x + du * ps.x : z + du * ps.z, h = y + dv * ps.y;
      const from = V(side ? a : out.x > 0 ? B.max.x + 1 : B.min.x - 1, h, side ? (out.z > 0 ? B.max.z + 1 : B.min.z - 1) : a);
      const hit = hitOn(targets, from, out.clone().negate()); if (!hit) continue;
      const f = side ? hit.z * out.z : hit.x * out.x;
      if (face === null || f > face) face = f;
    }
    face = face === null ? (side ? (out.z > 0 ? B.max.z : -B.min.z) : out.x > 0 ? B.max.x : -B.min.x) : face;
    face *= side ? out.z : out.x;
    const half = (side ? ps.z : ps.x) / 2, sink = .25 * (side ? ps.z : ps.x);
    if (side) z = face + (out.z > 0 ? 1 : -1) * (half - sink); else x = face + (out.x > 0 ? 1 : -1) * (half - sink);
  }
  node.position.set(x, y, z); group.add(node);
  return { ...rec, size: round(size), at: [round(x), round(y), round(z)], ry: round(ry), where, ...(stretch !== 1 ? { stretch: round(stretch) } : {}), ...(o.on >= 0 ? { on: o.on } : {}) };
}

/** Where a part went, in words: "on top of the roof". */
export function whereSaid(p, parts) {
  const of = p.on >= 0 && parts[p.on] ? parts[p.on].short || parts[p.on].words : '';
  if (p.where === 'base') return 'as the base';
  return !of ? SAID[p.where] : p.where === 'under' ? `underneath ${of.replace(/^an? /, 'the ')}` : `${SAID[p.where]} of ${of.replace(/^an? /, 'the ')}`;
}

/** What it is made of, for Claude: "a wooden crate (the base), a red roof on top, a round door on the front". */
export function partsLine(parts) {
  return parts.map(p => `${p.short || p.words} ${p.where === 'base' ? '(the base)' : whereSaid(p, parts)}`).join(', ');
}
