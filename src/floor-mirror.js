// Freestanding arched brass cheval floor mirror. The glass is the engine's upright mirror (gs.hd Mirror:
// engine/src/kit/hd-mirror.js): a polished mirror in the traced reflections where the engine ray traces them (WebGPU on
// the best computers), drawn in the same pass as the room with no second drawing of the scene (Rob, 2026-11-29);
// elsewhere (phones, WebGL, lower tiers, or a chip that lost its tracing) a planar mirror, the scene drawn again from
// the mirrored camera every frame.
import gs from '../engine/src/gamescroll.js';

function archShape(THREE, w, h) {
  const sh = new THREE.Shape(), hw = w / 2, hh = h / 2, r = hw;
  sh.moveTo(-hw, -hh);
  sh.lineTo(hw, -hh);
  sh.lineTo(hw, hh - r);
  sh.absarc(0, hh - r, r, 0, Math.PI, false);
  sh.lineTo(-hw, -hh);
  return sh;
}

/**
 * Builds a freestanding arched brass cheval mirror resting flush on the floor (y = 0).
 * Returns { group, glass, upgrade(v), mirror } where upgrade(v) (each frame) settles how the glass reflects (mirror.state).
 * around(drawing): called round each drawing of the planar mirror's picture (light.js mirrorBounce).
 */
export function makeFloorMirror({ brassMat, woodMat, x = -1.05, z = -.42, ry = .80, around = null }) {
  const { THREE, pbr, rbox, Mirror } = gs.hd;
  const group = new THREE.Group();
  group.name = 'floor-mirror';
  group.position.set(x, 0, z);
  group.rotation.y = ry;

  const standW = .255; // half-width between the two side uprights
  // Two low oak sled feet on the floor (y = 0 .. 0.038). One sinks into the rug's edge: at the rug's own height
  // (0.024) their tops lay in the rug's top and flickered against it, so they stand clear above it.
  for (const side of [-1, 1]) {
    const foot = new THREE.Mesh(rbox(.038, .038, .32, .01), woodMat);
    foot.position.set(side * standW, .019, 0);
    foot.castShadow = true; foot.receiveShadow = true;
    group.add(foot);

    // Slim vertical brushed-brass upright rising from each foot
    const post = new THREE.Mesh(new THREE.CylinderGeometry(.0105, .012, .56, 12), brassMat);
    post.position.set(side * standW, .30, 0);
    post.castShadow = true; post.receiveShadow = true;
    group.add(post);

    // Small brass finial cap atop each upright
    const finial = new THREE.Mesh(new THREE.SphereGeometry(.0155, 14, 12), brassMat);
    finial.position.set(side * standW, .585, 0);
    group.add(finial);

    // Brass pivot knob connecting the upright to the mirror frame
    const knob = new THREE.Mesh(new THREE.CylinderGeometry(.013, .013, .036, 12), brassMat);
    knob.rotation.z = Math.PI / 2;
    knob.position.set(side * (standW - .01), .52, 0);
    group.add(knob);
  }

  // Rear horizontal crossbar tying the two uprights together cleanly
  const bar = new THREE.Mesh(new THREE.CylinderGeometry(.0085, .0085, standW * 2, 10), brassMat);
  bar.rotation.z = Math.PI / 2;
  bar.position.set(0, .09, -.055);
  bar.castShadow = true;
  group.add(bar);

  // Tilted mirror body pivoted at y = 0.52 (tilted ~5° back like a real cheval dressing mirror)
  const pivot = new THREE.Group();
  pivot.position.set(0, .52, 0);
  pivot.rotation.x = -.09;
  group.add(pivot);

  const glassGeo = new THREE.ShapeGeometry(archShape(THREE, .42, .80), 28);
  // (a silvered back: all metal and polished past the tracer's mirror line, HD ROUGH_SHARP; a clear coat over it laid the sky's
  // reflection over the traced one as a grey veil)
  const SILVER = ['#e6eaee', { metal: 1, rough: .02 }];
  const fallbackMat = pbr(...SILVER);
  const glass = new THREE.Mesh(glassGeo, fallbackMat);
  glass.name = 'floor-mirror-glass';
  glass.position.z = .017;
  glass.userData.noTrace = true;
  glass.castShadow = false;
  glass.receiveShadow = false;

  const frameOuter = archShape(THREE, .466, .846);
  frameOuter.holes.push(archShape(THREE, .416, .796));
  const frameGeo = new THREE.ExtrudeGeometry(frameOuter, {
    depth: .024, bevelEnabled: true, bevelThickness: .005, bevelSize: .005, bevelSegments: 2, curveSegments: 24,
  });
  const frame = new THREE.Mesh(frameGeo, brassMat);
  frame.castShadow = true; frame.receiveShadow = true;

  const back = new THREE.Mesh(new THREE.ShapeGeometry(archShape(THREE, .45, .83), 24), woodMat);
  back.position.z = -.002;
  back.rotation.y = Math.PI;
  back.castShadow = true; back.receiveShadow = true;

  pivot.add(back, frame, glass);

  // (fresh: a new silvered glass, made after the room's own reflections (v.room() in light.js) were handed to every
  // material in the room: with those, the traced reflection came out as a pale grey veil of the baked room)
  const mirror = Mirror(glass, { hide: [back], fresh: () => pbr(...SILVER), around });
  return { group, glass, upgrade: v => mirror.update(v), mirror };
}
