import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

/* "Car Concept" by Darmstadt Graphics Group GmbH and Eric Chadwick, CC BY 4.0
   https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/CarConcept
   Changes here: new paint and glass, logos removed, wheels and engine replaced. */
const MODEL = 'https://cdn.jsdelivr.net/gh/KhronosGroup/glTF-Sample-Assets@6927e3f720516e33929f0361d564a2c075f4b3d2/Models/CarConcept/glTF-KTX-BasisU-Draco/CarConcept.gltf';
const LIBS = 'https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/libs/';

/* the animated front-left wheel sits at 0,0,0 with radius 1; the car is sized to it */
const S = 2.604, MID = -2.565, REAR = -7.29, ZERO = -3.87;
export const layout = { MID, REAR };

/* join every mesh in a group that shares a material: far fewer draw calls */
export function bake(root, keep = () => false) {
  root.updateMatrixWorld(true);
  const inv = root.matrixWorld.clone().invert(), bins = new Map(), gone = [];
  root.traverse(o => {
    if (!o.isMesh || o.isInstancedMesh || Array.isArray(o.material) || keep(o)) return;
    const a = o.geometry.attributes, names = Object.keys(a).filter(n => /^(position|normal|uv|uv1)$/.test(n)).sort();
    const g = new THREE.BufferGeometry(), m = new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld);
    for (const n of names) {
      const s = a[n], f = new Float32Array(s.count * s.itemSize);
      if (s.isInterleavedBufferAttribute || s.normalized) { for (let i = 0; i < s.count; i++) for (let k = 0; k < s.itemSize; k++) f[i * s.itemSize + k] = s.getComponent(i, k); } else f.set(s.array);
      g.setAttribute(n, new THREE.BufferAttribute(f, s.itemSize));
    }
    const idx = o.geometry.index; const list = new Uint32Array(idx ? idx.array : a.position.count); if (!idx) for (let i = 0; i < list.length; i++) list[i] = i;
    if (m.determinant() < 0) for (let i = 0; i < list.length; i += 3) [list[i], list[i + 1]] = [list[i + 1], list[i]];
    g.setIndex(new THREE.BufferAttribute(list, 1)); g.applyMatrix4(m);
    const key = o.material.uuid + names.join(); if (!bins.has(key)) bins.set(key, { mat: o.material, list: [], cast: o.castShadow });
    bins.get(key).list.push(g); gone.push(o);
  });
  gone.forEach(o => o.removeFromParent());
  bins.forEach(b => { const o = new THREE.Mesh(b.list.length > 1 ? mergeGeometries(b.list) : b.list[0], b.mat); o.castShadow = b.cast; o.receiveShadow = !b.mat.transparent; root.add(o); });
  return root;
}

/* removes the separate pieces of a mesh that sit on the car's centre line */
function dropMiddle(mesh) {
  const g = mesh.geometry, P = g.attributes.position, idx = Array.from(g.index.array), seen = new Map(), root = Array.from({ length: P.count }, (_, i) => i);
  const find = i => { while (root[i] !== i) i = root[i] = root[root[i]]; return i; }, v = new THREE.Vector3(), span = new Map();
  for (let i = 0; i < P.count; i++) { const k = v.fromBufferAttribute(P, i).toArray().map(n => n.toFixed(4)).join(); if (seen.has(k)) root[find(i)] = find(seen.get(k)); else seen.set(k, i); }
  for (let i = 0; i < idx.length; i += 3) { root[find(idx[i])] = find(idx[i + 1]); root[find(idx[i + 1])] = find(idx[i + 2]); }
  for (let i = 0; i < P.count; i++) { const x = v.fromBufferAttribute(P, i).applyMatrix4(mesh.matrixWorld).x, r = find(i), s = span.get(r) || [x, x]; span.set(r, [Math.min(s[0], x), Math.max(s[1], x)]); }
  const keep = []; for (let i = 0; i < idx.length; i += 3) { const s = span.get(find(idx[i])); if (Math.abs(s[0] + s[1]) > 0.4) keep.push(idx[i], idx[i + 1], idx[i + 2]); }
  g.setIndex(keep);
}

/* starts downloading and decoding right away, while the rest of the scene is built */
export async function loadModel(renderer) {
  const draco = new DRACOLoader().setDecoderPath(LIBS + 'draco/gltf/'), ktx = new KTX2Loader().setTranscoderPath(LIBS + 'basis/').detectSupport(renderer);
  /* leave out what this page replaces, so it is never downloaded or decoded */
  const json = await (await fetch(MODEL)).json(), skip = /^(Wheel(Front|Rear)[LR]|Engine|Axles|License.?Plate)$/;
  json.nodes.forEach(n => { if (n.children) { n.children = n.children.filter(c => !skip.test(json.nodes[c].name)); if (!n.children.length) delete n.children; } });
  json.materials.forEach(m => {
    if (m.name !== 'Dashboard') delete m.emissiveTexture;
    if (/^Paint/.test(m.name)) delete m.normalTexture;
    if (m.name === 'Glass' || /^Paint/.test(m.name)) delete m.extensions;
  });
  const gltf = await new GLTFLoader().setDRACOLoader(draco).setKTX2Loader(ktx).parseAsync(json, MODEL.replace(/[^/]+$/, ''));
  draco.dispose(); ktx.dispose(); return gltf.scene;
}

export async function buildCar(renderer, corner, M, loading, warm) {
  const car = new THREE.Group(), spin = [];
  const add = (g, m, x = 0, y = 0, z = 0, parent = car) => { const o = new THREE.Mesh(g, m); o.position.set(x, y, z); o.castShadow = o.receiveShadow = !m.transparent; parent.add(o); return o; };

  /* the other three wheels: same parts, simpler tread blocks */
  [[2 * MID, 0, -1], [0, REAR, 1], [2 * MID, REAR, -1]].forEach(w => {
    const c = corner.clone(true); c.position.set(w[0], 0, w[1]); if (w[2] < 0) c.rotation.y = Math.PI;
    c.traverse(o => {
      if (o.name === 'spin') spin.push([o, w[2]]);
      if (o.isInstancedMesh) { o.castShadow = false; if (o.count > 100) o.geometry = new THREE.BoxGeometry(1, 1, 1); }
      if (o.name === 'coil') { o.scale.y = 0.6; o.position.y = 0.12; }
    });
    car.add(c);
  });

  /* ---------- the model ---------- */
  const model = await loading, aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());

  /* the concept seats its driver in the middle; make it an ordinary left-hand-drive two-seater */
  const centre = o => { for (let p = o; p; p = p.parent) if (/^InteriorSeats/.test(p.name)) return true; return false; };
  model.updateMatrixWorld(true);
  model.traverse(o => { if (o.isMesh && centre(o)) dropMiddle(o); });
  const drive = []; model.traverse(o => { if (/^Interior(Steering|Pedal)/.test(o.name) && !/^Interior(Steering|Pedal)/.test(o.parent.name)) drive.push(o); });
  drive.forEach(o => { const p = o.getWorldPosition(new THREE.Vector3()); p.x += 0.505; o.position.copy(o.parent.worldToLocal(p)); });

  const paint = new THREE.MeshPhysicalMaterial({ color: 0xdfe0e3, roughness: 0.42, metalness: 0.0, clearcoat: 1, clearcoatRoughness: 0.035, envMapIntensity: 1.05 });
  const trim = new THREE.MeshPhysicalMaterial({ color: 0x08090a, roughness: 0.3, metalness: 0.2, clearcoat: 1, clearcoatRoughness: 0.05 });
  const glass = new THREE.MeshPhysicalMaterial({ color: 0x0b0f12, roughness: 0.02, metalness: 0, transparent: true, opacity: 0.34, clearcoat: 1, clearcoatRoughness: 0, envMapIntensity: 1.5, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true });
  /* materials that differ only in small ways share one GPU program, which is what makes the first visit quick */
  const flat = new THREE.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1); flat.needsUpdate = true;
  const lights = { head: [], tail: [] }, done = new Map();
  const fix = m => {
    if (done.has(m)) return done.get(m); let r = m;
    if (/^Paint 1/.test(m.name)) { r = paint; r.aoMap = m.aoMap; r.normalMap = null; }
    else if (/^Paint 2/.test(m.name)) { r = trim; r.aoMap = m.aoMap; }
    else if (m.name === 'Glass') r = glass;
    else {
      if (/light$/i.test(m.name)) { (m.name === 'Headlight' ? lights.head : lights.tail).push(m); m.userData.full = m.emissiveIntensity; }
      else if (m.name !== 'Dashboard') { m.emissiveMap = null; m.emissive && m.emissive.set(0); }
      if (/^Interior [12]$|^Panel/.test(m.name)) m.color.set(0x15161a);
      if (/^Interior 3/.test(m.name)) { m.color.set(0xa01a10); m.roughness = 0.48; }
      if (m.name === 'Floormat') m.color.set(0x101114);
    }
    if (r.isMeshStandardMaterial) { r.side = THREE.DoubleSide; if (r.aoMap && !r.isMeshPhysicalMaterial && !r.emissiveMap && !r.normalMap) { r.normalMap = flat; r.normalMap.channel = 0; } }
    for (const k of ['map', 'normalMap', 'aoMap', 'roughnessMap']) if (r[k]) { r[k].anisotropy = aniso; }
    done.set(m, r); return r;
  };
  model.traverse(o => { if (o.isMesh) { o.material = fix(o.material); o.castShadow = !o.material.transparent; o.receiveShadow = true; } });

  /* hinged panels become their own groups, everything else is joined up */
  const body = new THREE.Group(); body.scale.setScalar(S); body.position.set(MID, -1, ZERO); car.add(body); body.add(model); body.updateMatrixWorld(true);
  const hinge = name => {
    const o = model.getObjectByName(name), pivot = new THREE.Group(), p = new THREE.Vector3(); o.getWorldPosition(p); body.worldToLocal(p);
    pivot.position.copy(p); body.add(pivot); pivot.updateMatrixWorld(true); pivot.attach(o); return pivot;
  };
  const hood = hinge('BodyHood'), hatch = hinge('BodyRearPanelsColor1'), doorL = hinge('BodyDoorLColor1'), doorR = hinge('BodyDoorRColor1');
  bake(model); [hood, hatch, doorL, doorR].forEach(h => bake(h)); warm(car);

  /* ---------- exhaust, with heat travelling down the pipe ---------- */
  const c = document.createElement('canvas'); c.width = 512; c.height = 4;
  const g2 = c.getContext('2d'), k = g2.createLinearGradient(0, 0, 512, 0);
  [[0, '#141414'], [0.35, '#3a3a3a'], [0.6, '#fff'], [0.74, '#2c2c2c'], [1, '#141414']].forEach(s => k.addColorStop(...s)); g2.fillStyle = k; g2.fillRect(0, 0, 512, 4);
  const flow = new THREE.CanvasTexture(c); flow.wrapS = THREE.RepeatWrapping; flow.repeat.set(2, 1);
  const pipe = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, color: 0xcfd3d8, metalness: 1, roughness: 0.26, emissive: 0xff3c00, emissiveMap: flow, emissiveIntensity: 0 });
  const can = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, color: 0xb4b8bd, metalness: 1, roughness: 0.34, bumpMap: M.alu.bumpMap, bumpScale: 0.2 });
  const tipM = new THREE.MeshStandardMaterial({ color: 0xf4f6f8, metalness: 1, roughness: 0.08, side: THREE.DoubleSide });
  const ex = new THREE.Group(); car.add(ex);
  const tube = (pts, r, n = 120) => add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(...p)), false, 'catmullrom', 0.3), n, r, 20), pipe, 0, 0, 0, ex);
  const px = MID - 0.25, low = -0.9;
  tube([[px, -0.5, 0.95], [px, low, 0.35], [px, low, -2], [px, low, -4.4], [px + 0.1, low, -6], [px + 0.25, low, -7.6]], 0.095);
  const drum = (r, len, x, y, z, sx = 1.5) => { const m = add(new THREE.CapsuleGeometry(r, len, 12, 48).rotateX(Math.PI / 2), can, x, y, z, ex); m.scale.set(sx, 0.64, 1); return m; };
  drum(0.15, 0.6, px, low, -1.5, 1.5); drum(0.14, 0.8, px, low, -3.6, 1.7);
  const muff = add(new THREE.CapsuleGeometry(0.26, 1.9, 14, 56).rotateZ(Math.PI / 2), can, MID, -0.72, -7.95, ex); muff.scale.y = 0.85;
  for (const x of [-0.7, 0, 0.7]) { const b = add(new THREE.TorusGeometry(0.262, 0.012, 10, 56).rotateY(Math.PI / 2), M.steel, MID + x, -0.72, -7.95, ex); b.scale.y = 0.85; }
  for (const s of [-1, 1]) {
    tube([[MID + s * 0.8, -0.72, -8.1], [MID + s * 1.0, -0.7, -8.45], [MID + s * 1.0, -0.68, -8.9]], 0.08, 30);
    add(new THREE.CylinderGeometry(0.135, 0.12, 0.46, 48, 1, true).rotateX(Math.PI / 2), tipM, MID + s * 1.0, -0.68, -8.95, ex);
  }
  for (const z of [-1.0, -2.8, -5.2, -6.8]) add(new RoundedBoxGeometry(0.34, 0.06, 0.09, 3, 0.02), M.dark, px + (z < -6 ? 0.18 : 0), low + 0.085, z, ex);
  bake(ex);

  /* ---------- two-post shop lift ---------- */
  const lift = new THREE.Group(), arms = new THREE.Group(), blue = new THREE.MeshPhysicalMaterial({ side: THREE.DoubleSide, color: 0x1b4f8f, roughness: 0.38, metalness: 0.1, clearcoat: 0.7, clearcoatRoughness: 0.25 });
  for (const s of [-1, 1]) {
    const x = MID + s * 4.5, z = -3.2;
    add(new RoundedBoxGeometry(0.16, 9, 0.95, 3, 0.04), blue, x + s * 0.3, 3.5, z, lift); for (const q of [-1, 1]) add(new RoundedBoxGeometry(0.62, 9, 0.12, 3, 0.03), blue, x, 3.5, z + q * 0.42, lift);
    add(new RoundedBoxGeometry(1.5, 0.08, 1.7, 3, 0.02), M.dark, x, -0.96, z, lift);
    for (const q of [-0.5, 0.5]) for (const w of [-0.65, 0.65]) add(new THREE.CylinderGeometry(0.06, 0.06, 0.08, 6), M.steel, x + q, -0.9, z + w, lift);
    add(new RoundedBoxGeometry(0.5, 1.5, 0.66, 4, 0.05), M.black, x - s * 0.05, -0.3, z, arms);
    for (const q of [-1, 1]) {
      const a = new THREE.Vector3(x - s * 0.2, -0.86, z + q * 0.22), b = new THREE.Vector3(MID + s * 2.35, -0.86, z + q * 2.1), d = b.clone().sub(a), l = d.length(), m = a.clone().add(b).multiplyScalar(0.5);
      const o = add(new RoundedBoxGeometry(0.2, 0.15, l, 3, 0.03), blue, m.x, m.y, m.z, arms); o.rotation.y = Math.atan2(d.x, d.z);
      add(new THREE.CylinderGeometry(0.16, 0.18, 0.1, 40), M.black, b.x, -0.74, b.z, arms);
    }
  }
  bake(lift); bake(arms);
  return { car, spin, hood, hatch, doorL, doorR, lights, pipe, flow, lift, arms };
}
