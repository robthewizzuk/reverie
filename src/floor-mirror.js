// Freestanding arched brass cheval floor mirror.
// Where the engine ray traces reflections (WebGPU on the best computers: v.reflect(), hd3d-gpu-trace.js), the glass is a
// polished mirror in the traced reflections: drawn in the same pass as the room, from the same frame's Reverie, with
// no second drawing of the scene, and its motion read by SGSR 2 the way the rest of the picture's is (Rob, 2026-11-29).
// Elsewhere (phones, WebGL, lower tiers, or a chip that lost its tracing) it falls back to a planar mirror: Three.js
// TSL reflector() on WebGPU, Reflector on WebGL, the scene drawn again from the mirrored camera every frame.
import gs from '../engine/src/gamescroll.js';
import { phoneClass, computer } from '../engine/src/kit/speed.js';
import { traceMay } from '../engine/src/kit/trace-guard.js';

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
 * Returns { group, glass, upgrade(v) } where upgrade(v) swaps the glass to a live planar reflector once backend is known.
 */
export function makeFloorMirror({ brassMat, woodMat, x = -1.05, z = -.42, ry = .80 }) {
  const { THREE, pbr, rbox } = gs.hd;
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

  // Which way the glass reflects, decided once frames are drawing: 'traced' while the engine ray traces it; 'planar'
  // (for good) where it doesn't. HD.info.refl says what the last frame did; tracesHere() is the engine's own test for
  // whether it will (hd3d.js traceWanted, less the steering list), so a phone goes planar at once, not after a wait.
  let state = 'init', HD = null, frames = 0, dry = 0;   // 'init' | 'loading' | 'wait' | 'traced' | 'planar'
  const WAIT = 600, LOST = 90, DRY = 120;   // (frames: for the tracing part to load and build its copy; traced frames missed before giving up; frames with no reflections)
  const tracesHere = () => HD.traced !== false && traceMay(HD.traced === true) && (HD.traced === true || phoneClass() === 'top' && (computer() || HD.tracePhones));
  function upgrade(v) {
    if (!v?.drew || state === 'loading' || state === 'planar') return;
    if (!HD) {
      // a fresh silvered glass, made after the room's own reflections (v.room() in light.js) were handed to every
      // material in the room: with those, the glass counted as having surroundings of its own, and the traced
      // reflection came out as a pale grey veil of the baked room over a see-through Reverie
      glass.material = pbr(...SILVER);
      state = 'loading';
      import('../engine/src/kit/hd3d.js').then(m => { HD = m.HD; state = 'wait'; }, () => { state = 'planar'; });
      return;
    }
    const traced = HD.info.refl === 'traced';
    if (state === 'wait') {
      if (traced) { state = 'traced'; frames = 0; }
      // (no tracing here, or a while with no reflections at all on this tier: HD.info.refl ''. The glass keeps
      // gsReflect true until then: the engine runs reflections only while something shiny is marked)
      else if (HD.info.backend !== 'webgpu' || !tracesHere() || (HD.info.refl ? 0 : ++dry) > DRY || ++frames > WAIT) planar(v);
    } else if (state === 'traced') {
      frames = traced ? 0 : frames + 1;
      if (frames > LOST) planar(v);   // (the tier dropped below high, or the chip lost its tracing: a mirror still)
    }
  }
  function planar(v) {
    state = 'loading';
    (async () => {
      const backend = HD?.info?.backend;
      if (backend === 'webgpu') {
        try {
          const [{ MeshBasicNodeMaterial }, { reflector, vec3 }] = await Promise.all([
            import('../engine/node_modules/three/build/three.webgpu.js'),
            import('../engine/node_modules/three/build/three.tsl.js'),
          ]);
          const mobile = typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
          const refl = reflector({ resolutionScale: .65, bounces: false, samples: 4 });
          glass.add(refl.target);

          // Three.js ReflectorBaseNode uses a forward-depth oblique near-plane clip formula, which inverts the clip
          // plane under HDView's WebGPU reversedDepthBuffer (clipping what's in front of the mirror and showing what's
          // behind it). Patch updateBefore with the exact reversed-depth Lengyel oblique clip (near = 1, far = 0).
          const base = refl.reflector;
          const origUpdateBefore = base.updateBefore.bind(base);
          const _mPos = new THREE.Vector3(), _cPos = new THREE.Vector3(), _norm = new THREE.Vector3();
          const _view = new THREE.Vector3(), _look = new THREE.Vector3(), _targ = new THREE.Vector3();
          const _rotM = new THREE.Matrix4(), _invP = new THREE.Matrix4();
          const _plane = new THREE.Plane(), _C = new THREE.Vector4(), _Q = new THREE.Vector4();
          const MIRROR_RES = mobile ? 512 : 1024;
          let inMirror = false;

          base.updateBefore = function (frame) {
            const { scene, camera, renderer, material } = frame;
            if (!renderer?.reversedDepthBuffer) return origUpdateBefore(frame);
            if (inMirror) return false;

            const vc = this.getVirtualCamera(camera);
            const rt = this.getRenderTarget(vc);
            // Keep a fixed crisp MSAA RT so adaptive resolution changes never reallocate WebGPU textures/bind-groups
            if (rt.width !== MIRROR_RES || rt.height !== MIRROR_RES) rt.setSize(MIRROR_RES, MIRROR_RES);
            this.textureNode.value = rt.texture;
            if (this.depth) this.textureNode.getDepthNode().value = rt.depthTexture;

            // (every frame, phones too: drawn every other frame, the reflection trailed Reverie's movement)
            inMirror = true;
            const { target } = this;
            target.updateWorldMatrix(true, false);
            _mPos.setFromMatrixPosition(target.matrixWorld);
            _cPos.setFromMatrixPosition(camera.matrixWorld);
            _rotM.extractRotation(target.matrixWorld);
            _norm.set(0, 0, 1).applyMatrix4(_rotM).normalize();
            _view.subVectors(_mPos, _cPos);

            const facingAway = _view.dot(_norm) > 0;
            if (facingAway && !this.forceUpdate && !this.hasOutput) {
              inMirror = false;
              return;
            }

            _view.reflect(_norm).negate().add(_mPos);
            _rotM.extractRotation(camera.matrixWorld);
            _look.set(0, 0, -1).applyMatrix4(_rotM).add(_cPos);
            _targ.subVectors(_mPos, _look).reflect(_norm).negate().add(_mPos);

            vc.coordinateSystem = camera.coordinateSystem;
            vc._reversedDepth = camera._reversedDepth;
            vc.position.copy(_view);
            vc.up.set(0, 1, 0).applyMatrix4(_rotM).reflect(_norm);
            vc.lookAt(_targ);
            vc.near = camera.near;
            vc.far = camera.far;
            vc.updateMatrixWorld();
            vc.projectionMatrix.copy(camera.projectionMatrix);
            vc.projectionMatrix.elements[8] *= -1;
            vc.projectionMatrix.elements[12] *= -1;

            // Reversed-depth oblique near-plane clip (near = 1, far = 0): row 3 = row 4 - a * C
            _plane.setFromNormalAndCoplanarPoint(_norm, _mPos);
            _plane.applyMatrix4(vc.matrixWorldInverse);
            _C.set(_plane.normal.x, _plane.normal.y, _plane.normal.z, _plane.constant);
            const p = vc.projectionMatrix.elements;
            _invP.copy(vc.projectionMatrix).invert();
            _Q.set(Math.sign(_C.x), Math.sign(_C.y), 0, 1).applyMatrix4(_invP);
            const wq = p[3] * _Q.x + p[7] * _Q.y + p[11] * _Q.z + p[15] * _Q.w;
            const cq = _C.dot(_Q);
            if (Math.abs(cq) > 1e-6) {
              const a = wq / cq;
              p[2] = -a * _C.x + p[3];
              p[6] = -a * _C.y + p[7];
              p[10] = -a * _C.z + p[11];
              p[14] = -a * _C.w + p[15];
            }
            vc.projectionMatrixInverse.copy(vc.projectionMatrix).invert();

            material.visible = false;
            const wasBack = back.visible;
            back.visible = false;
            const curRT = renderer.getRenderTarget();
            const curMRT = renderer.getMRT();
            const curClear = renderer.autoClear;
            const curShadowAuto = renderer.shadowMap?.autoUpdate;
            const prevName = scene.name;

            renderer.setMRT(null);
            renderer.setRenderTarget(rt);
            renderer.autoClear = true;
            if (renderer.shadowMap) renderer.shadowMap.autoUpdate = false;
            scene.name = (scene.name || 'Scene') + ' [ Reflector ]';

            try {
              if (facingAway && !this.forceUpdate) {
                renderer.clear();
                this.hasOutput = false;
              } else {
                renderer.render(scene, vc);
                this.hasOutput = true;
              }
            } finally {
              scene.name = prevName;
              if (renderer.shadowMap && curShadowAuto !== undefined) renderer.shadowMap.autoUpdate = curShadowAuto;
              renderer.setMRT(curMRT);
              renderer.setRenderTarget(curRT);
              renderer.autoClear = curClear;
              back.visible = wasBack;
              material.visible = true;
              inMirror = false;
              this.forceUpdate = false;
            }
          };

          const mat = new MeshBasicNodeMaterial();
          mat.name = 'floor-mirror-reflector';
          mat.colorNode = refl.mul(.92).add(vec3(.018, .022, .026));
          mat.toneMapped = true;
          glass.userData.gsReflect = false;
          glass.userData.noTrace = true;
          glass.material = mat;
          state = 'planar';
          return;
        } catch { /* fall through to v.reflect */ }
      } else if (backend === 'webgl') {
        try {
          const { Reflector } = await import('../engine/node_modules/three/examples/jsm/objects/Reflector.js');
          const rMesh = new Reflector(glassGeo, {
            clipBias: .003,
            textureWidth: 512,
            textureHeight: 512,
            color: 0xe8edf2,
          });
          rMesh.position.copy(glass.position);
          rMesh.userData.noTrace = true;
          pivot.remove(glass);
          pivot.add(rMesh);
          state = 'planar';
          return;
        } catch { /* fall through */ }
      }
      v?.reflect?.(glass);
      state = 'planar';
    })().catch(() => { state = 'planar'; });
  }

  return { group, glass, upgrade };
}
