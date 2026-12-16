import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

/* The see-through car. The animated wheel corner is its front-left wheel, so
   the car is built around it: front axle at z 0, rear axle at z -8.3. */
const MID = -2.35, REAR = -8.3, TAU = Math.PI * 2;

export function buildCar(corner, M) {
  const car = new THREE.Group(), spin = [];
  const add = (g, m, x = 0, y = 0, z = 0, parent = car) => {
    const o = new THREE.Mesh(g, m); o.position.set(x, y, z); o.castShadow = o.receiveShadow = !m.transparent; parent.add(o); return o;
  };

  /* the other three corners share geometry with the first */
  [[2 * MID, 0, -1], [0, REAR, 1], [2 * MID, REAR, -1]].forEach(w => {
    const c = corner.clone(true); c.position.set(w[0], 0, w[1]); if (w[2] < 0) c.rotation.y = Math.PI;
    c.traverse(o => { if (o.name === 'spin') spin.push([o, w[2]]); if (o.isInstancedMesh) o.castShadow = false; });
    car.add(c);
  });

  /* ---------- body shell ---------- */
  const curve = rows => new THREE.CatmullRomCurve3(rows.map(r => new THREE.Vector3(...r)), false, 'centripetal');
  const loft = (top, low, section, N, K) => {
    const pos = [], idx = [], a = new THREE.Vector3(), b = new THREE.Vector3();
    for (let i = 0; i <= N; i++) {
      top.getPoint(i / N, a); low.getPoint(i / N, b);
      for (let j = 0; j < K; j++) { const p = section(j / K * TAU, a, b); pos.push(MID + p[0], p[1], a.x); }
    }
    for (let i = 0; i < N; i++) for (let j = 0; j < K; j++) { const k = (j + 1) % K, p = i * K, q = p + K; idx.push(p + j, q + j, p + k, p + k, q + j, q + k); }
    for (const e of [0, N]) { const c = pos.length / 3; let y = 0; for (let j = 0; j < K; j++) y += pos[(e * K + j) * 3 + 1]; pos.push(MID, y / K, pos[e * K * 3 + 2]); for (let j = 0; j < K; j++) idx.push(c, e * K + j, e * K + (j + 1) % K); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals(); return g;
  };
  const pw = (v, e) => Math.sign(v) * Math.pow(Math.abs(v), e);
  /* rows are z, top height, half width */
  const top = curve([[2.86, 0.62, 1.5], [2.72, 1.0, 2.05], [2.2, 1.36, 2.42], [1.2, 1.66, 2.62], [-0.2, 1.9, 2.7], [-1.6, 2.06, 2.72], [-4, 2.14, 2.74], [-6.5, 2.2, 2.74], [-8.4, 2.24, 2.7], [-10, 2.2, 2.56], [-10.9, 2.02, 2.36], [-11.2, 1.5, 2.1], [-11.3, 0.9, 1.7]]);
  const low = curve([[2.86, 0.1, 0], [2.72, -0.3, 0], [2.2, -0.48, 0], [1.2, -0.52, 0], [-0.2, -0.52, 0], [-1.6, -0.52, 0], [-4, -0.52, 0], [-6.5, -0.52, 0], [-8.4, -0.5, 0], [-10, -0.38, 0], [-10.9, -0.2, 0], [-11.2, 0, 0], [-11.3, 0.25, 0]]);
  const body = loft(top, low, (a, t, l) => {
    const s = Math.sin(a), m = (t.y + l.y) / 2, h = (t.y - l.y) / 2, v = pw(s, 0.5);
    return [t.z * pw(Math.cos(a), 0.42) * (1 - 0.075 * Math.max(0, v) - 0.05 * Math.max(0, -v)), m + h * v];
  }, 150, 96);
  const roof = curve([[-1.2, 2.02, 1.8], [-1.9, 2.5, 2.16], [-2.8, 3.02, 2.24], [-3.8, 3.36, 2.2], [-5, 3.47, 2.18], [-6.4, 3.42, 2.18], [-7.8, 3.12, 2.18], [-8.9, 2.72, 2.08], [-9.9, 2.24, 1.7]]);
  const base = curve([[-1.2, 1.98, 0], [-1.9, 2.0, 0], [-2.8, 2.05, 0], [-3.8, 2.08, 0], [-5, 2.1, 0], [-6.4, 2.14, 0], [-7.8, 2.16, 0], [-8.9, 2.16, 0], [-9.9, 2.14, 0]]);
  const cabin = loft(roof, base, (a, t, l) => {
    const s = Math.max(0, Math.sin(a)), y = l.y + (t.y - l.y) * Math.pow(s, 0.42), k = (y - l.y) / 1.4;
    return [t.z * pw(Math.cos(a), 0.36) * (1 - 0.24 * k), y];
  }, 90, 72);

  const skin = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    uniforms: { glass: { value: 0 } },
    vertexShader: 'varying vec3 n,v,p;void main(){p=position;vec4 m=modelViewMatrix*vec4(position,1.);n=normalMatrix*normal;v=-m.xyz;gl_Position=projectionMatrix*m;}',
    fragmentShader: [
      'uniform float glass;varying vec3 n,v,p;',
      'float ln(float d,float w){return 1.-smoothstep(w*.5,w,abs(d));}',
      'void main(){',
      'float side=step(1.75,abs(p.x+2.35)),d=min(length(p.zy),length(p.zy-vec2(-8.3,0.)));',
      'if(glass<.5&&side>.5&&d<1.16)discard;',
      'vec3 N=normalize(n),V=normalize(v);if(dot(N,V)<0.)N=-N;',
      'float f=pow(1.-abs(dot(N,V)),3.2);vec3 r=reflect(-V,N);',
      'float strip=smoothstep(.5,.62,r.y)*(1.-smoothstep(.8,.94,r.y));',
      'float a=.02+.6*f+.06*strip;vec3 c=vec3(1.,.94,.92);',
      'if(glass<.5){float e=0.;',
      'e+=side*ln(d-1.2,.05);',
      'float door=step(-.3,p.y)*step(p.y,2.05)*step(2.2,abs(p.x+2.35));',
      'e+=door*(ln(p.z+2.05,.028)+ln(p.z+4.95,.028)+ln(p.z+7.1,.028)*step(1.,p.y));',
      'e+=.45*step(2.3,abs(p.x+2.35))*ln(p.y-1.42-.02*p.z*-.5,.03);',
      'a+=.6*clamp(e,0.,1.);}else{a=.04+.55*f+.16*strip;}',
      'gl_FragColor=vec4(c*(1.+.5*f),clamp(a,0.,.92));}'
    ].join('\n')
  });
  const glassMat = skin.clone(); glassMat.uniforms.glass.value = 1;
  const shell = [new THREE.Mesh(body, skin), new THREE.Mesh(cabin, glassMat)];
  shell[0].renderOrder = 4; shell[1].renderOrder = 5; car.add(...shell);

  /* lamps */
  const lamp = (c, k) => new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(k) });
  const head = lamp(0xfff1d8, 2.6), tail = lamp(0xff2a14, 1.9);
  for (const s of [-1, 1]) {
    const h = add(new RoundedBoxGeometry(0.72, 0.16, 0.1, 4, 0.05), head, MID + s * 1.62, 0.98, 2.5); h.rotation.y = s * 0.42; h.castShadow = false;
    const t = add(new RoundedBoxGeometry(0.8, 0.15, 0.1, 4, 0.05), tail, MID + s * 1.62, 1.56, -11.02); t.rotation.y = -s * 0.3; t.castShadow = false;
  }

  /* ---------- what sits inside ---------- */
  for (const s of [-1, 1]) {
    add(new RoundedBoxGeometry(0.16, 0.2, 9.6, 3, 0.04), M.dark, MID + s * 1.02, -0.36, -4.4);
    add(new RoundedBoxGeometry(0.12, 0.18, 2.4, 3, 0.04), M.dark, MID + s * 1.02, 0.12, 1.1);
  }
  for (const z of [-1.4, -3.6, -6.6, -9.4]) add(new RoundedBoxGeometry(2.1, 0.12, 0.2, 3, 0.04), M.dark, MID, -0.36, z);
  add(new RoundedBoxGeometry(1.15, 0.66, 0.72, 4, 0.12), M.cast, MID - 0.2, -0.02, -0.02);
  add(new THREE.CylinderGeometry(0.4, 0.46, 0.5, 48).rotateZ(Math.PI / 2), M.alu, MID + 1.0, 0.1, 0.42);
  add(new RoundedBoxGeometry(0.7, 0.4, 0.6, 4, 0.12), M.cast, MID, 0, REAR);
  /* radiator and fan */
  add(new RoundedBoxGeometry(2.7, 1.05, 0.12, 3, 0.03), M.black, MID, 0.5, 2.2);
  const fins = new THREE.InstancedMesh(new THREE.BoxGeometry(2.5, 0.012, 0.15), M.steel, 26), o = new THREE.Object3D();
  for (let i = 0; i < 26; i++) { o.position.set(MID, 0.05 + i * 0.036, 2.2); o.updateMatrix(); fins.setMatrixAt(i, o.matrix); } car.add(fins);
  /* battery */
  add(new RoundedBoxGeometry(0.62, 0.46, 0.46, 3, 0.04), M.black, MID + 1.55, 0.9, 1.2);
  for (const x of [-0.18, 0.18]) add(new THREE.CylinderGeometry(0.045, 0.05, 0.1, 20), x > 0 ? M.caliper : M.steel, MID + 1.55 + x, 1.17, 1.2);
  /* seats, dash and wheel */
  const seat = (x, z, w) => {
    const g = new THREE.Group(); g.position.set(x, 0.35, z); car.add(g);
    add(new RoundedBoxGeometry(w, 0.36, 1.35, 5, 0.14), M.black, 0, 0.2, 0.1, g);
    const b = add(new RoundedBoxGeometry(w, 1.7, 0.34, 5, 0.14), M.black, 0, 1.05, -0.72, g); b.rotation.x = -0.22;
    for (let i = 0; i < Math.round(w / 1.2); i++) add(new RoundedBoxGeometry(0.62, 0.36, 0.22, 4, 0.09), M.black, (i - (Math.round(w / 1.2) - 1) / 2) * 1.3, 2.08, -0.98, g);
  };
  seat(MID + 1.02, -4.2, 1.2); seat(MID - 1.02, -4.2, 1.2); seat(MID, -7.1, 3.5);
  add(new RoundedBoxGeometry(4.1, 0.5, 0.7, 5, 0.16), M.black, MID, 1.72, -2.1);
  const sw = add(new THREE.TorusGeometry(0.44, 0.04, 16, 64), M.black, MID + 1.02, 1.92, -2.85); sw.rotation.x = -0.42;
  add(new RoundedBoxGeometry(0.8, 0.12, 0.05, 3, 0.02), M.dark, MID + 1.02, 1.92, -2.85).rotation.x = -0.42;
  /* fuel tank */
  add(new RoundedBoxGeometry(1.9, 0.42, 1.2, 5, 0.14), M.dark, MID + 0.5, -0.1, -6.9);

  /* ---------- exhaust, with heat travelling down the pipe ---------- */
  const c = document.createElement('canvas'); c.width = 512; c.height = 4;
  const g2 = c.getContext('2d'), k = g2.createLinearGradient(0, 0, 512, 0);
  k.addColorStop(0, '#1a1a1a'); k.addColorStop(0.35, '#444'); k.addColorStop(0.6, '#fff'); k.addColorStop(0.72, '#333'); k.addColorStop(1, '#1a1a1a');
  g2.fillStyle = k; g2.fillRect(0, 0, 512, 4);
  const flow = new THREE.CanvasTexture(c); flow.wrapS = THREE.RepeatWrapping; flow.repeat.set(2, 1);
  const pipeM = new THREE.MeshPhysicalMaterial({ color: 0xd3d7dc, metalness: 1, roughness: 0.24, emissive: 0xff3c00, emissiveMap: flow, emissiveIntensity: 0 });
  const tube = (pts, r, n = 160) => add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(...p)), false, 'catmullrom', 0.3), n, r, 24), pipeM);
  const ex = MID - 0.45;
  for (let i = 0; i < 4; i++) { const x = MID + (i - 1.5) * 0.37; tube([[x, 0.84, 0.6], [x, 0.82, 0.36], [x + (ex - x) * 0.5, 0.5, 0.14], [ex, 0.1, -0.42], [ex, -0.3, -0.9]], 0.062, 48).material = pipeM; }
  tube([[ex, -0.26, -0.8], [ex, -0.46, -1.5], [ex, -0.48, -3.2], [ex, -0.48, -5.6], [ex - 0.1, -0.42, -7.1], [ex - 0.35, 0.12, -8.2], [ex - 0.5, 0.02, -9.1]], 0.088);
  const can = (r, len, x, y, z) => { const m = add(new THREE.CapsuleGeometry(r, len, 12, 48).rotateX(Math.PI / 2), pipeM, x, y, z); m.scale.y = 0.72; return m; };
  can(0.2, 0.75, ex, -0.48, -2.6); can(0.15, 0.6, ex, -0.48, -4.7);
  const muffler = add(new THREE.CapsuleGeometry(0.36, 1.35, 16, 64).rotateZ(Math.PI / 2), pipeM, MID - 0.5, 0.02, -9.7); muffler.scale.set(1, 0.66, 1);
  for (const s of [-1, 1]) {
    tube([[MID - 0.5 + s * 0.75, 0, -9.95], [MID - 0.5 + s * 0.95, -0.02, -10.5], [MID - 0.5 + s * 0.95, -0.04, -11.25]], 0.08, 40);
    const tip = add(new THREE.CylinderGeometry(0.13, 0.12, 0.5, 48, 1, true).rotateX(Math.PI / 2), M.tip || (M.tip = Object.assign(M.chrome.clone(), { side: THREE.DoubleSide })), MID - 0.5 + s * 0.95, -0.04, -11.3); tip.castShadow = true;
  }

  return { car, spin, shell, flow, pipe: pipeM, mid: MID };
}
