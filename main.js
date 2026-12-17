import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { buildCar, loadModel, bake, layout } from './car.js';

/* ---------- scroll progress: one bar per section, filling on the way to the next ---------- */
{
  const parts = [...document.querySelectorAll('main section')], bars = [], nav = document.createElement('nav'); let tops = [], end = 1;
  nav.id = 'prog'; nav.setAttribute('aria-label', 'Page progress'); document.querySelector('main').before(nav);
  parts.forEach(s => {
    const a = document.createElement('a'), b = document.createElement('i'); a.href = '#' + s.id;
    a.append(s.id[0].toUpperCase() + s.id.slice(1), b); nav.append(a); bars.push([a, b]);
  });
  const fill = () => bars.forEach(([a, b], i) => {
    const y = scrollY + 1, last = i === parts.length - 1, to = last ? Math.max(end, tops[i] + 1) : tops[i + 1];
    const f = last && y >= end ? 1 : Math.min(1, Math.max(0, (y - tops[i]) / (to - tops[i])));
    b.style.setProperty('--f', f); a.classList.toggle('on', y >= tops[i] && (last || y < to));
  });
  const measure = () => { tops = parts.map(s => s.offsetTop); end = document.documentElement.scrollHeight - innerHeight; fill(); };
  measure(); addEventListener('scroll', fill, { passive: true }); addEventListener('resize', measure); addEventListener('load', measure);
  new ResizeObserver(measure).observe(document.querySelector('main'));
}

const PI = Math.PI, TAU = PI * 2;
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const ease = t => t * t * t * (t * (t * 6 - 15) + 10);
const calm = matchMedia('(prefers-reduced-motion:reduce)').matches || location.hash === '#still';

/* ---------- opening hours, in the shop's own time zone ---------- */
{
  const parts = {};
  new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', weekday: 'short', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' })
    .formatToParts(new Date()).forEach(p => parts[p.type] = p.value);
  const day = parts.weekday, now = +parts.hour + parts.minute / 60;
  const close = day === 'Sun' ? 0 : day === 'Sat' ? 14 : 18;
  const today = document.querySelectorAll('#week li')[['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(day)];
  if (today) today.className = 'now';
  document.querySelectorAll('#hours tr')[day === 'Sun' ? 2 : day === 'Sat' ? 1 : 0].className = 'now';
  document.getElementById('open').textContent =
    now >= 8 && now < close ? 'Open now until ' + (close - 12) + ' pm'
    : now < 8 && close ? 'Opens at 8 this morning'
    : day === 'Sat' || day === 'Sun' ? 'Closed now. Opens Monday at 8 am' : 'Closed now. Opens tomorrow at 8 am';
}

let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas: document.getElementById('scene'), powerPreference: 'high-performance' });
} catch (e) {
  document.body.classList.add('flat');
}
if (renderer) start().catch(e => { console.error(e); document.body.classList.add('flat'); });

async function start() {
  const loading = loadModel(renderer);
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(26, 1, 0.05, 90);

  /* shaders are compiled for this target, the one the page really draws into, while other work goes on */
  const target = size => new THREE.WebGLRenderTarget(size, size, { type: THREE.HalfFloatType, samples: 4 }), screen = target(1);
  const warm = o => { renderer.setRenderTarget(screen); const job = renderer.compileAsync(o, camera, scene); renderer.setRenderTarget(null); return job; };

  /* ---------- studio light: softboxes baked into a reflection map ---------- */
  {
    const room = new THREE.Scene();
    room.add(new THREE.Mesh(new THREE.BoxGeometry(24, 14, 24), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.1, 0.085, 0.08), side: THREE.BackSide })));
    const box = (w, h, x, y, z, power, tint = 0xffffff) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(tint).multiplyScalar(power * 0.55), side: THREE.DoubleSide }));
      m.position.set(x, y, z); m.lookAt(0, 0, 0); room.add(m);
    };
    box(9, 4, 0, 6.5, 1, 9);
    box(1.4, 8, 9, 2, 5, 13);
    box(0.5, 9, 10, 1, -3, 16);
    box(5, 5, -8, 3, 7, 4, 0xfff1e2);
    box(10, 0.6, 2, 0.5, 10, 8);
    box(8, 3, -3, 2, -10, 3, 0xffb59c);
    const pm = new THREE.PMREMGenerator(renderer);
    scene.environment = pm.fromScene(room, 0.015).texture;
    scene.environmentIntensity = 1.0;
  }
  const key = new THREE.DirectionalLight(0xfff4ea, 3.2);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  Object.assign(key.shadow.camera, { left: -3.6, right: 3.6, top: 3.6, bottom: -3.6, near: 1, far: 20 });
  key.shadow.bias = -0.0004; key.shadow.normalBias = 0.012; key.shadow.radius = 5;
  const ember = new THREE.PointLight(0xff5a14, 0, 3, 2); ember.position.set(0.42, 0.1, 0.35);
  scene.add(key, key.target, ember);

  /* seamless backdrop, lit from behind the subject */
  const back = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false,
    uniforms: { c: { value: new THREE.Color() }, res: { value: new THREE.Vector2() }, mid: { value: new THREE.Vector2(0.66, 0.55) } },
    vertexShader: 'void main(){gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: 'uniform vec3 c;uniform vec2 res,mid;float h(vec2 p){return fract(sin(dot(p,vec2(12.98,78.23)))*43758.5);}void main(){vec2 u=gl_FragCoord.xy/res;float d=length((u-mid)*vec2(res.x/res.y,1.)*.8);vec3 k=c*mix(1.5,.62,smoothstep(0.,1.05,d));gl_FragColor=vec4(k+(h(gl_FragCoord.xy)-.5)*.006,1.);}'
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(40, 32, 16), back);
  dome.renderOrder = -1; scene.add(dome);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(80, 80), new THREE.ShadowMaterial({ opacity: 0.42 }));
  floor.rotation.x = -PI / 2; floor.position.y = -1.002; floor.receiveShadow = true; scene.add(floor);

  const contact = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { o: { value: 1 } },
    vertexShader: 'varying vec2 v;void main(){v=uv*2.-1.;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: 'varying vec2 v;uniform float o;void main(){float d=1.-smoothstep(0.,1.,length(v));gl_FragColor=vec4(.03,0.,0.,d*d*o);}' }));
  contact.rotation.x = -PI / 2; contact.position.y = -0.996; contact.scale.set(1.25, 1.9, 1); scene.add(contact);

  /* ---------- surface textures ---------- */
  const canvasTex = (w, h, draw, color = false) => {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    draw(c.getContext('2d'), w, h);
    const t = new THREE.CanvasTexture(c);
    t.anisotropy = renderer.capabilities.getMaxAnisotropy();
    if (color) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  const rings = canvasTex(1024, 1024, (g, w) => {
    g.fillStyle = '#888'; g.fillRect(0, 0, w, w);
    for (let r = 4; r < w / 2; r += 1.1) {
      const v = 95 + Math.random() * 85 | 0;
      g.strokeStyle = 'rgb(' + v + ',' + v + ',' + v + ')'; g.lineWidth = 1.2;
      g.beginPath(); g.arc(w / 2, w / 2, r, 0, TAU); g.stroke();
    }
  });
  const heatMap = canvasTex(512, 512, (g, w) => {
    const k = g.createRadialGradient(w / 2, w / 2, w * 0.25, w / 2, w / 2, w * 0.49);
    k.addColorStop(0, '#000'); k.addColorStop(0.28, '#777'); k.addColorStop(0.62, '#fff'); k.addColorStop(1, '#555');
    g.fillStyle = k; g.fillRect(0, 0, w, w);
  }, true);
  const grain = canvasTex(256, 256, (g, w) => {
    const d = g.createImageData(w, w);
    for (let i = 0; i < d.data.length; i += 4) { const v = 90 + Math.random() * 100; d.data[i] = d.data[i + 1] = d.data[i + 2] = v; d.data[i + 3] = 255; }
    g.putImageData(d, 0, 0);
  });
  grain.wrapS = grain.wrapT = THREE.RepeatWrapping; grain.repeat.set(3, 3);

  const both = THREE.DoubleSide, std = o => new THREE.MeshStandardMaterial(Object.assign({ side: both }, o)), coat = o => new THREE.MeshPhysicalMaterial(Object.assign({ side: both, clearcoat: 1 }, o));
  const metal = (color, roughness, more) => std(Object.assign({ color, roughness, metalness: 1 }, more));
  const M = {
    rubber: std({ color: 0x17171a, roughness: 0.76 }),
    rim: coat({ color: 0xe3e6ea, roughness: 0.2, metalness: 1, clearcoatRoughness: 0.08 }),
    barrel: metal(0x8d9299, 0.34, { side: THREE.DoubleSide }),
    chrome: metal(0xf4f6f8, 0.07),
    steel: metal(0xb9bec5, 0.28),
    dark: metal(0x4a4d52, 0.42),
    cast: metal(0x6a6662, 0.62, { bumpMap: grain, bumpScale: 1.2 }),
    alu: metal(0xd6d9dd, 0.36, { bumpMap: grain, bumpScale: 0.35 }),
    disc: metal(0xc9ccd1, 0.3, { bumpMap: rings, bumpScale: 0.25, roughnessMap: rings, emissive: 0xff4a06, emissiveMap: heatMap, emissiveIntensity: 0 }),
    caliper: coat({ color: 0xf2b50c, roughness: 0.34, metalness: 0.15, clearcoatRoughness: 0.1 }),
    spring: coat({ color: 0xf2b50c, roughness: 0.36, clearcoatRoughness: 0.12 }),
    black: coat({ color: 0x17181a, roughness: 0.5, clearcoat: 0.4 }),
    pad: std({ color: 0x2a2420, roughness: 0.95 }),
    white: coat({ color: 0xf6f4ef, roughness: 0.18 }),
    glass: new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.05, transparent: true, opacity: 0.13, clearcoat: 1, side: THREE.DoubleSide, depthWrite: false, forceSinglePass: true })
  };

  { const all = new THREE.Group(), g = new THREE.BoxGeometry(); Object.values(M).forEach(m => all.add(new THREE.Mesh(g, m))); warm(all); }

  /* ---------- geometry helpers; every part turns around the X axis ---------- */
  const mesh = (g, m, parent, x = 0, y = 0, z = 0) => {
    const o = new THREE.Mesh(g, m); o.position.set(x, y, z);
    o.castShadow = o.receiveShadow = !m.transparent; if (parent) parent.add(o); return o;
  };
  const lathe = (pts, seg = 128) => new THREE.LatheGeometry(pts.map(p => new THREE.Vector2(p[0], p[1])), seg);
  const latheX = (pts, seg) => lathe(pts, seg).rotateZ(-PI / 2);
  const extrudeX = (shape, depth, bevel = 0.008, seg = 64) =>
    toCreasedNormals(new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 3, curveSegments: seg }), 0.55).rotateY(PI / 2);
  const cylX = (r, h, seg = 48) => new THREE.CylinderGeometry(r, r, h, seg).rotateZ(-PI / 2);
  const sector = (r0, r1, a0, a1) => {
    const s = new THREE.Shape();
    s.absarc(0, 0, r1, a0, a1, false); s.absarc(0, 0, r0, a1, a0, true); s.closePath(); return s;
  };
  const ringText = (r0, r1, a0, len, tex, lift, mat) => {
    const g = new THREE.RingGeometry(r0, r1, 160, 6, a0, len), p = g.attributes.position, uv = g.attributes.uv;
    for (let i = 0; i < p.count; i++) {
      const r = Math.hypot(p.getX(i), p.getY(i));
      let a = Math.atan2(p.getY(i), p.getX(i)) - a0; a = ((a % TAU) + TAU) % TAU;
      if (a > len + 0.001) a = 0;
      if (len > TAU - 0.01 && i % 161 === 160) a = TAU;
      uv.setXY(i, 1 - a / len, (r - r0) / (r1 - r0)); p.setZ(i, lift(r));
    }
    g.computeVertexNormals();
    const m = std(Object.assign({ map: tex, transparent: true, forceSinglePass: true, polygonOffset: true, polygonOffsetFactor: -2 }, mat));
    return new THREE.Mesh(g.rotateY(PI / 2), m);
  };
  const font = (w, s) => w + ' ' + s + 'px Archivo, Arial, sans-serif';

  /* ==================== WHEEL CORNER ==================== */
  const corner = new THREE.Group(); scene.add(corner);
  const low = new THREE.Group(); corner.add(low);           // moves with the road
  const tire = new THREE.Group(), rim = new THREE.Group(), disc = new THREE.Group(), cal = new THREE.Group(), hub = new THREE.Group();
  low.add(tire, rim, disc, cal, hub); tire.name = rim.name = disc.name = 'spin';

  /* tire */
  const side = [[0.972, 0.235], [0.965, 0.282], [0.92, 0.314], [0.86, 0.326], [0.79, 0.322], [0.735, 0.3], [0.7, 0.262]];
  {
    const right = [[0.965, 0.08], [0.965, 0.2]].concat(side);
    const left = right.map(p => [p[0], -p[1]]).reverse();
    mesh(latheX(left.concat(right, [[0.7, 0.23], [0.78, 0.25], [0.88, 0.255], [0.93, 0.2], [0.935, 0], [0.93, -0.2], [0.88, -0.255], [0.78, -0.25], [0.7, -0.23], [0.7, -0.262]]), 200), M.rubber, tire);
    const N = 66, rows = [[0, 0.07, 0, 0.98], [0.098, 0.086, 0.38, 0.98], [-0.098, 0.086, 0.38, 0.98], [0.198, 0.078, -0.3, 0.979], [-0.198, 0.078, -0.3, 0.979], [0.262, 0.05, 0, 0.965], [-0.262, 0.05, 0, 0.965]];
    const blocks = new THREE.InstancedMesh(new RoundedBoxGeometry(1, 1, 1, 1, 0.06), M.rubber, N * rows.length);
    const o = new THREE.Object3D(); o.rotation.order = 'XYZ';
    rows.forEach((row, k) => {
      for (let i = 0; i < N; i++) {
        const a = (i + (k % 2) * 0.5) / N * TAU;
        o.position.set(row[0], Math.cos(a) * row[3], Math.sin(a) * row[3]);
        o.rotation.set(a, row[2] * (i % 2 ? 1 : 0.85), k > 4 ? (row[0] > 0 ? -0.55 : 0.55) : 0);
        o.scale.set(row[1], 0.042, k === 0 ? 0.084 : 0.072);
        o.updateMatrix(); blocks.setMatrixAt(k * N + i, o.matrix);
      }
    });
    blocks.castShadow = blocks.receiveShadow = true; tire.add(blocks);
    const lift = r => {
      for (let i = 0; i < side.length - 1; i++) if (r <= side[i][0] && r >= side[i + 1][0])
        return side[i][1] + (side[i + 1][1] - side[i][1]) * (side[i][0] - r) / (side[i][0] - side[i + 1][0]) + 0.004;
      return 0.33;
    };
    const tex = canvasTex(4096, 128, (g, w, h) => {
      g.fillStyle = '#fff'; g.textBaseline = 'middle'; g.textAlign = 'center'; g.font = font(800, 88);
      ['CAMACHO AUTO SERVICE', 'CARROLLTON TEXAS'].forEach((t, i) => { g.letterSpacing = '8px'; g.fillText(t, w * (0.25 + i * 0.5), h / 2 + 4); });
    }, true);
    tire.add(ringText(0.79, 0.872, 0, TAU, tex, lift, { color: 0xf3eee4, roughness: 0.7 }));
  }

  /* rim: ten machined spokes on a deep barrel */
  {
    mesh(latheX([[0.715, -0.272], [0.708, -0.288], [0.69, -0.26], [0.655, -0.24], [0.64, -0.2], [0.605, -0.1], [0.605, 0.08], [0.645, 0.19], [0.655, 0.235], [0.69, 0.255], [0.708, 0.288], [0.7, 0.296], [0.68, 0.284], [0.632, 0.215], [0.586, 0.08], [0.584, -0.1], [0.62, -0.2], [0.66, -0.27], [0.715, -0.272]], 200), M.barrel, rim);
    mesh(latheX([[0.655, 0.262], [0.678, 0.29], [0.7, 0.301], [0.714, 0.29]], 200), M.rim, rim);
    const s = new THREE.Shape(), n = 22, wid = u => 0.03 + 0.016 * Math.pow(1 - u, 2) + 0.04 * Math.pow(u, 7);
    for (let i = 0; i <= n; i++) { const u = i / n, y = 0.1 + u * 0.555; i ? s.lineTo(wid(u), y) : s.moveTo(wid(u), y); }
    for (let i = n; i >= 0; i--) { const u = i / n; s.lineTo(-wid(u), 0.1 + u * 0.555); }
    s.closePath();
    let g = new THREE.ExtrudeGeometry(s, { depth: 0.05, bevelEnabled: true, bevelSize: 0.011, bevelThickness: 0.011, bevelSegments: 4 });
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) { const k = clamp((p.getY(i) - 0.12) / 0.5); p.setZ(i, p.getZ(i) * (1 + 0.5 * (1 - k)) + 0.145 + 0.09 * k * k * (3 - 2 * k)); }
    g = toCreasedNormals(g, 0.6).rotateY(PI / 2);
    for (let i = 0; i < 5; i++) for (const d of [-0.235, 0.235]) { const m = mesh(g, M.rim, rim); m.rotation.x = i / 5 * TAU + d; }
    mesh(latheX([[0.19, 0.12], [0.19, 0.2], [0.178, 0.222], [0.16, 0.226], [0.075, 0.214], [0.07, 0.2], [0, 0.2]], 96), M.rim, rim);
    for (let i = 0; i < 5; i++) {
      const a = i / 5 * TAU + PI / 5;
      mesh(new THREE.CylinderGeometry(0.023, 0.026, 0.05, 6).rotateZ(-PI / 2), M.chrome, rim, 0.238, Math.cos(a) * 0.122, Math.sin(a) * 0.122);
      mesh(cylX(0.032, 0.012, 32), M.dark, rim, 0.222, Math.cos(a) * 0.122, Math.sin(a) * 0.122);
    }
    mesh(latheX([[0.066, 0.2], [0.066, 0.222], [0.058, 0.232], [0, 0.236]], 64), M.black, rim);
    const cap = canvasTex(256, 256, (c, w) => { c.fillStyle = '#f2b50c'; c.font = font(800, 190); c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('C', w / 2, w / 2 + 10); }, true);
    mesh(new THREE.CircleGeometry(0.05, 48).rotateY(PI / 2), std({ map: cap, transparent: true, forceSinglePass: true, roughness: 0.4 }), rim, 0.2385);
    mesh(cylX(0.007, 0.06, 12), M.black, rim, 0.27, 0.64, 0.0);
  }

  /* drilled, vented rotor */
  {
    const s = new THREE.Shape(); s.absarc(0, 0, 0.49, 0, TAU, false);
    const add = (r, x, y) => { const h = new THREE.Path(); h.absarc(x, y, r, 0, TAU, true); s.holes.push(h); };
    add(0.262, 0, 0);
    for (let i = 0; i < 16; i++) for (let j = 0; j < 4; j++) { const a = i / 16 * TAU + j * 0.085, r = 0.306 + j * 0.05; add(0.0095, Math.cos(a) * r, Math.sin(a) * r); }
    const plate = new THREE.ExtrudeGeometry(s, { depth: 0.02, bevelEnabled: true, bevelSize: 0.002, bevelThickness: 0.002, bevelSegments: 1, curveSegments: 96 });
    const p = plate.attributes.position, uv = plate.attributes.uv;
    for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) + 0.5, p.getY(i) + 0.5);
    plate.rotateY(PI / 2);
    mesh(plate, M.disc, disc, 0.012); mesh(plate, M.disc, disc, -0.034);
    const vanes = new THREE.InstancedMesh(new THREE.BoxGeometry(0.03, 0.2, 0.009), M.cast, 44), o = new THREE.Object3D();
    for (let i = 0; i < 44; i++) { const a = i / 44 * TAU; o.position.set(0, Math.cos(a) * 0.375, Math.sin(a) * 0.375); o.rotation.set(a + 0.3, 0, 0); o.updateMatrix(); vanes.setMatrixAt(i, o.matrix); }
    disc.add(vanes);
    mesh(latheX([[0.268, -0.012], [0.268, 0.034], [0.25, 0.04], [0.206, 0.046], [0.2, 0.1], [0.188, 0.114], [0.07, 0.114], [0.066, 0.1]], 128), M.black, disc);
    for (let i = 0; i < 10; i++) { const a = i / 10 * TAU; mesh(cylX(0.012, 0.016, 6), M.chrome, disc, 0.048, Math.cos(a) * 0.236, Math.sin(a) * 0.236); }
    for (let i = 0; i < 5; i++) { const a = i / 5 * TAU + PI / 5; mesh(cylX(0.016, 0.11, 20), M.steel, disc, 0.15, Math.cos(a) * 0.122, Math.sin(a) * 0.122); }
    mesh(latheX([[0.064, 0.1], [0.064, 0.15], [0.056, 0.16], [0, 0.162]], 48), M.steel, disc);
  }

  /* caliper */
  let brakeLine;
  const calA = 2.25;
  {
    const a0 = calA - 0.56, a1 = calA + 0.56;
    mesh(extrudeX(sector(0.315, 0.545, a0, a1), 0.05, 0.012), M.caliper, cal, 0.066);
    mesh(extrudeX(sector(0.315, 0.545, a0, a1), 0.07, 0.012), M.caliper, cal, -0.136);
    for (const k of [-0.47, 0, 0.47]) mesh(extrudeX(sector(0.506, 0.55, calA + k - 0.085, calA + k + 0.085), 0.2, 0.008), M.caliper, cal, -0.1);
    mesh(extrudeX(sector(0.325, 0.485, calA - 0.43, calA + 0.43), 0.014, 0.002), M.pad, cal, 0.038);
    mesh(extrudeX(sector(0.325, 0.485, calA - 0.43, calA + 0.43), 0.014, 0.002), M.pad, cal, -0.052);
    for (const k of [-0.34, 0, 0.34]) {
      const z = -Math.cos(calA + k), y = Math.sin(calA + k);
      mesh(latheX([[0.058, 0.12], [0.057, 0.134], [0.05, 0.141], [0, 0.142]], 48), M.caliper, cal, 0, y * 0.385, z * 0.385);
    }
    for (const k of [-0.5, 0.5]) for (const r of [0.35, 0.51]) mesh(cylX(0.013, 0.02, 6), M.chrome, cal, 0.134, Math.sin(calA + k) * r, -Math.cos(calA + k) * r);
    const tex = canvasTex(1024, 128, (g, w, h) => { g.fillStyle = '#1a0a05'; g.font = font(800, 104); g.textAlign = 'center'; g.textBaseline = 'middle'; g.letterSpacing = '14px'; g.fillText('CAMACHO', w / 2, h / 2 + 6); }, true);
    cal.add(ringText(0.459, 0.521, calA - 0.36, 0.72, tex, () => 0.1295, { roughness: 0.5 }));
    const line = new THREE.CatmullRomCurve3([[-0.1, 0.5, 0.42], [-0.22, 0.56, 0.44], [-0.36, 0.5, 0.36], [-0.52, 0.62, 0.3], [-0.72, 0.95, 0.24]].map(p => new THREE.Vector3(...p)));
    brakeLine = mesh(new THREE.TubeGeometry(line, 60, 0.013, 12), M.black, null);
  }

  /* hub, knuckle and drive shaft */
  const arm = new THREE.Group();
  {
    mesh(latheX([[0, -0.3], [0.1, -0.3], [0.13, -0.28], [0.15, -0.2], [0.15, -0.09], [0.17, -0.07], [0.172, 0.02], [0.165, 0.09], [0, 0.09]], 96), M.cast, hub);
    const s = new THREE.Shape();
    s.moveTo(-0.12, -0.42); s.quadraticCurveTo(0, -0.47, 0.12, -0.42); s.quadraticCurveTo(0.2, -0.2, 0.19, 0); s.quadraticCurveTo(0.17, 0.24, 0.085, 0.4);
    s.lineTo(0.085, 0.52); s.lineTo(-0.085, 0.52); s.lineTo(-0.085, 0.4); s.quadraticCurveTo(-0.17, 0.24, -0.19, 0); s.quadraticCurveTo(-0.2, -0.2, -0.12, -0.42);
    mesh(extrudeX(s, 0.09, 0.022, 24), M.cast, hub, -0.27);
    mesh(new RoundedBoxGeometry(0.2, 0.17, 0.2, 4, 0.03), M.cast, hub, -0.33, 0.44, 0);
    for (const y of [0.4, 0.49]) { mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.27, 6).rotateX(PI / 2), M.steel, hub, -0.28, y, 0); }
    mesh(new THREE.SphereGeometry(0.062, 40, 24), M.black, hub, -0.22, -0.46, 0);
    const boot = [[0.13, -0.3], [0.135, -0.36]];
    for (let i = 0; i < 6; i++) { const r = 0.135 - i * 0.013; boot.push([r, -0.385 - i * 0.045], [r - 0.034, -0.407 - i * 0.045]); }
    boot.push([0.038, -0.66], [0.034, -0.68]);
    mesh(latheX(boot, 72), M.black, hub);
    mesh(cylX(0.032, 0.62, 32), M.steel, hub, -0.94);
    mesh(latheX(boot.map(p => [p[0] * 0.95, -1.86 - p[1]]).reverse(), 72), M.black, hub);
    mesh(latheX([[0, -1.68], [0.1, -1.68], [0.14, -1.66], [0.14, -1.52], [0.12, -1.49]], 64), M.dark, hub);
    /* lower control arm, hinged at the car side */
    arm.position.set(-1.35, -0.5, 0); corner.add(arm);
    const w = new THREE.Shape();
    w.moveTo(0.075, 1.13); w.quadraticCurveTo(0, 1.22, -0.075, 1.13); w.lineTo(-0.16, 0.6); w.lineTo(-0.42, 0.05); w.lineTo(-0.42, -0.05); w.lineTo(-0.3, -0.05); w.quadraticCurveTo(0, 0.5, 0.3, -0.05); w.lineTo(0.42, -0.05); w.lineTo(0.42, 0.05); w.lineTo(0.16, 0.6);
    const hole = new THREE.Path(); hole.absellipse(0, 0.74, 0.05, 0.14, 0, TAU, true); w.holes.push(hole);
    const ag = toCreasedNormals(new THREE.ExtrudeGeometry(w, { depth: 0.045, bevelEnabled: true, bevelSize: 0.014, bevelThickness: 0.014, bevelSegments: 3 }), 0.55);
    ag.rotateX(-PI / 2); ag.rotateY(-PI / 2); mesh(ag, M.cast, arm);
    for (const z of [-0.36, 0.36]) { mesh(new THREE.CylinderGeometry(0.065, 0.065, 0.13, 40).rotateX(PI / 2), M.black, arm, 0, 0.02, z); mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.15, 24).rotateX(PI / 2), M.steel, arm, 0, 0.02, z); }
  }

  /* coilover */
  const coil = new THREE.Group(), coilLow = new THREE.Group(), coilTop = new THREE.Group(); corner.add(coil); coil.add(coilLow, coilTop); coilLow.add(brakeLine);
  const cx = -0.5, y0 = 0.62, y1 = 1.46; let spring;
  {
    const body = [[0, 0.3], [0.07, 0.3], [0.078, 0.31], [0.078, 0.56]];
    for (let i = 0; i < 26; i++) body.push([0.086, 0.566 + i * 0.009], [0.08, 0.5705 + i * 0.009]);
    body.push([0.078, 0.82], [0.066, 0.835], [0.03, 0.84], [0, 0.84]);
    mesh(lathe(body, 96), M.alu, coilLow, cx);
    mesh(lathe([[0.085, 0.555], [0.15, 0.555], [0.156, 0.565], [0.156, 0.585], [0.232, 0.592], [0.236, 0.606], [0.225, 0.618], [0.085, 0.618]], 96), M.dark, coilLow, cx);
    class Helix extends THREE.Curve {
      getPoint(t, v = new THREE.Vector3()) { const n = 6.5, a = t * n * TAU, flat = 0.09, k = t < flat ? t * 0.35 : t > 1 - flat ? 1 - (1 - t) * 0.35 : flat * 0.35 + (t - flat) * (1 - flat * 0.7) / (1 - 2 * flat); return v.set(Math.cos(a) * 0.19, k * (y1 - y0 - 0.05) + 0.025, Math.sin(a) * 0.19); }
    }
    spring = mesh(new THREE.TubeGeometry(new Helix(), 520, 0.0255, 20), M.spring, coil, cx, y0, 0);
    mesh(new THREE.CylinderGeometry(0.027, 0.027, 0.8, 40), M.chrome, coilTop, cx, 1.1);
    mesh(lathe([[0.03, 1.24], [0.06, 1.25], [0.052, 1.28], [0.068, 1.31], [0.058, 1.34], [0.075, 1.38], [0.075, 1.46]], 64), M.black, coilTop, cx);
    mesh(lathe([[0.03, 1.45], [0.232, 1.45], [0.24, 1.462], [0.236, 1.48], [0.16, 1.495], [0.15, 1.54], [0.06, 1.56], [0.03, 1.56]], 96), M.dark, coilTop, cx);
    mesh(lathe([[0, 1.56], [0.045, 1.56], [0.045, 1.6], [0.02, 1.605], [0.02, 1.66], [0, 1.66]], 48), M.steel, coilTop, cx);
    for (let i = 0; i < 3; i++) { const a = i / 3 * TAU + 0.5; mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.12, 20), M.steel, coilTop, cx + Math.cos(a) * 0.185, 1.53, Math.sin(a) * 0.185); }
  }

  coil.name = 'coil'; [tire, rim, disc, cal, hub, arm, coilLow, coilTop].forEach(g => bake(g, o => o.material.polygonOffset || o === spring || o.material.emissiveMap));
  const { car, spin: carSpin, hood, hatch, doorL, doorR, lights, pipe, flow, lift: posts, arms } = await buildCar(renderer, corner, M, loading, warm);
  scene.add(car, posts, arms);

  /* shop name on the nose, bent to follow the bumper */
  {
    const c = document.createElement('canvas'), g = c.getContext('2d'); c.width = 2048; c.height = 192;
    const draw = () => {
      g.clearRect(0, 0, 2048, 192); g.fillStyle = '#16171a'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.letterSpacing = '10px'; g.font = font(800, 140);
      g.save(); g.translate(1024, 100); g.scale(1960 / g.measureText('CAMACHO AUTO SERVICE').width, 1); g.fillText('CAMACHO AUTO SERVICE', 5, 0); g.restore();
    };
    draw();
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
    if (document.fonts) document.fonts.load(font(800, 140)).then(() => { draw(); tex.needsUpdate = true; }).catch(() => {});
    const shape = new THREE.PlaneGeometry(2.7, 0.2535, 48, 6), p = shape.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), h = p.getY(i), x2 = x * x;
      p.setZ(i, 2.371 + 0.273 * h - 0.2 * h * h - 0.03 * x2 - 0.017 * x2 * x2);
    }
    shape.computeVertexNormals();
    const badge = new THREE.Mesh(shape, std({ map: tex, transparent: true, forceSinglePass: true, roughness: 0.4, polygonOffset: true, polygonOffsetFactor: -2 }));
    badge.position.set(layout.MID, -0.15, 0); badge.receiveShadow = true; car.add(badge); car.updateMatrixWorld(true); hood.attach(badge);
  }
  const under = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), contact.material.clone()); under.rotation.x = -PI / 2; under.position.set(layout.MID, -0.997, -3.25); under.scale.set(8.4, 14, 1); scene.add(under);
  under.material.fragmentShader = 'varying vec2 v;uniform float o;void main(){vec2 q=max(abs(v)-vec2(.52,.66),0.)/vec2(.48,.34);float d=1.-smoothstep(0.,1.,length(q));gl_FragColor=vec4(.02,0.,0.,d*d*o);}';

  /* ==================== RUNNING FOUR-CYLINDER ==================== */
  const engine = new THREE.Group(); engine.scale.setScalar(0.8); scene.add(engine);
  const crank = new THREE.Group(); engine.add(crank);
  const R = 0.2, L = 0.66, GAP = 0.6, cyl = [], phase = [0, PI, PI, 0], fire = [0, 3 * PI, PI, 2 * PI];
  {
    const web = new THREE.Shape();
    web.moveTo(-0.09, R); web.absarc(0, R, 0.105, PI, 0, true); web.lineTo(0.13, 0.02); web.lineTo(0.235, -0.08); web.absarc(0, -0.03, 0.245, -0.2, PI + 0.2, true); web.lineTo(-0.13, 0.02); web.closePath();
    const webG = extrudeX(web, 0.055, 0.009, 32);
    const pistonG = lathe([[0, 0.135], [0.12, 0.135], [0.15, 0.147], [0.232, 0.147], [0.238, 0.141], [0.238, 0.118], [0.224, 0.117], [0.224, 0.104], [0.238, 0.103], [0.238, 0.08], [0.224, 0.079], [0.224, 0.066], [0.238, 0.065], [0.238, 0.044], [0.224, 0.043], [0.224, 0.026], [0.238, 0.025], [0.236, -0.16], [0.222, -0.165], [0.214, -0.15], [0.214, -0.02], [0, 0.02]], 96);
    const ringG = lathe([[0.222, 0], [0.2405, 0], [0.2405, 0.0105], [0.222, 0.0105]], 96);
    const beam = new THREE.Shape(); beam.moveTo(-0.075, 0.09); beam.quadraticCurveTo(-0.04, 0.2, -0.034, L - 0.07); beam.lineTo(0.034, L - 0.07); beam.quadraticCurveTo(0.04, 0.2, 0.075, 0.09); beam.closePath();
    const slot = new THREE.Path(); slot.moveTo(-0.034, 0.18); slot.lineTo(0.034, 0.18); slot.lineTo(0.016, L - 0.13); slot.lineTo(-0.016, L - 0.13); slot.closePath();
    const beamWeb = extrudeX(beam, 0.02, 0.004, 16), flange = beam.clone(); flange.holes.push(slot); const beamEdge = extrudeX(flange, 0.06, 0.006, 16);
    const eye = (r0, r1) => { const s = new THREE.Shape(); s.absarc(0, 0, r1, 0, TAU, false); const h = new THREE.Path(); h.absarc(0, 0, r0, 0, TAU, true); s.holes.push(h); return s; };
    const big = extrudeX(eye(0.083, 0.128), 0.07, 0.007), small = extrudeX(eye(0.045, 0.074), 0.07, 0.006);
    const sleeve = new THREE.CylinderGeometry(0.262, 0.262, 0.66, 96, 1, true), lip = new THREE.TorusGeometry(0.262, 0.008, 12, 96).rotateX(PI / 2);
    const valveG = lathe([[0, 0], [0.074, 0], [0.078, 0.008], [0.07, 0.018], [0.024, 0.045], [0.012, 0.085], [0.011, 0.36], [0, 0.36]], 48);
    const plugG = lathe([[0, -0.03], [0.02, -0.03], [0.026, 0], [0.026, 0.06], [0.045, 0.065], [0.045, 0.1]], 32), plugHex = new THREE.CylinderGeometry(0.052, 0.052, 0.045, 6), plugTop = lathe([[0.036, 0.14], [0.034, 0.2], [0.026, 0.21], [0.026, 0.3], [0.014, 0.31], [0.014, 0.35], [0, 0.35]], 32);
    const lobe = new THREE.Shape(); for (let i = 0; i <= 72; i++) { const a = i / 72 * TAU, r = 0.052 + 0.046 * Math.pow(Math.max(0, Math.cos(a)), 3.2), x = Math.sin(a) * r, y = Math.cos(a) * r; i ? lobe.lineTo(x, y) : lobe.moveTo(x, y); }
    const lobeG = extrudeX(lobe, 0.05, 0.004, 12).translate(-0.025, 0, 0);
    class Wire extends THREE.Curve { getPoint(t, v = new THREE.Vector3()) { const a = t * 6 * TAU; return v.set(Math.cos(a) * 0.041, t * 0.13, Math.sin(a) * 0.041); } }
    const vs = new THREE.TubeGeometry(new Wire(), 130, 0.006, 8);
    const glowTex = canvasTex(128, 128, (g, w) => { const k = g.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2); k.addColorStop(0, '#fff'); k.addColorStop(0.35, 'rgba(255,170,70,.55)'); k.addColorStop(1, 'rgba(255,80,10,0)'); g.fillStyle = k; g.fillRect(0, 0, w, w); }, true);
    for (let i = 0; i < 4; i++) {
      const x = (i - 1.5) * GAP, throwG = new THREE.Group(); throwG.position.x = x; throwG.rotation.x = phase[i]; crank.add(throwG);
      mesh(webG, M.steel, throwG, 0.055); mesh(webG, M.steel, throwG, -0.11); mesh(cylX(0.08, 0.14), M.steel, throwG, 0, R);
      const rod = new THREE.Group(); rod.position.x = x; engine.add(rod);
      mesh(beamWeb, M.alu, rod, -0.01); mesh(beamEdge, M.alu, rod, -0.03); mesh(big, M.alu, rod, -0.035); mesh(small, M.alu, rod, -0.035, L);
      for (const z of [-0.112, 0.112]) mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.14, 6), M.dark, rod, 0, -0.02, z);
      const pis = new THREE.Group(); pis.position.x = x; engine.add(pis);
      const pm = mesh(pistonG, M.alu, pis); pm.material = M.piston = M.piston || Object.assign(M.alu.clone(), { side: THREE.DoubleSide });
      for (const y of [0.105, 0.067, 0.03]) mesh(ringG, M.chrome, pis, 0, y);
      mesh(cylX(0.044, 0.4, 32), M.chrome, pis);
      const top = R + L + 0.16;
      mesh(sleeve, M.glass, engine, x, top - 0.31); mesh(lip, M.steel, engine, x, top + 0.02);
      const plug = new THREE.Group(); plug.position.set(x, top + 0.05, 0); engine.add(plug);
      mesh(plugG, M.steel, plug); mesh(plugHex, M.chrome, plug, 0, 0.12); mesh(plugTop, M.white, plug);
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true })); glow.position.set(x, top - 0.01, 0); engine.add(glow);
      const valves = [[0.13, -0.25], [-0.13, 0.25]].map(d => {
        const g = new THREE.Group(); g.position.set(x, top + 0.015, d[0]); engine.add(g);
        mesh(valveG, M.chrome, g); mesh(new THREE.CylinderGeometry(0.047, 0.047, 0.012, 32), M.dark, g, 0, 0.335); mesh(new THREE.CylinderGeometry(0.052, 0.052, 0.03, 40), M.steel, g, 0, 0.37);
        const s = mesh(vs, M.spring, engine, x, top + 0.215, d[0]);
        const c = mesh(lobeG, M.steel, engine, x, top + 0.452, d[0]);
        return { g, s, c, off: d[1] * PI, mid: d[0] > 0 ? 1.5 * PI : 2.5 * PI };
      });
      cyl.push({ x, rod, pis, glow, valves, top });
    }
    const top = R + L + 0.16;
    for (let i = 0; i <= 4; i++) mesh(cylX(0.085, 0.4), M.steel, crank, (i - 2) * GAP);
    for (const z of [0.13, -0.13]) { mesh(cylX(0.03, 4 * GAP + 0.2, 32), M.steel, engine, -0.05, top + 0.452, z); mesh(gear(0.115, 30, 0.035), M.dark, engine, -1.34, top + 0.452, z).userData.cam = 1; }
    mesh(gear(0.0575, 15, 0.035), M.dark, crank, -1.34); mesh(cylX(0.05, 0.3), M.steel, crank, -1.3);
    const fly = mesh(gear(0.42, 96, 0.05), M.dark, crank, 1.36); mesh(latheX([[0.39, 0.03], [0.385, 0.07], [0.2, 0.07], [0.18, 0.04], [0, 0.04]], 96), M.steel, crank, 1.37); fly.castShadow = true;
    for (let i = 0; i < 8; i++) { const a = i / 8 * TAU; mesh(cylX(0.014, 0.02, 6), M.chrome, crank, 1.42, Math.cos(a) * 0.13, Math.sin(a) * 0.13); }
  }
  function gear(r, n, w) {
    const s = new THREE.Shape(), d = 0.018 + r * 0.02;
    for (let i = 0; i < n; i++) [[0, r], [0.28, r + d], [0.5, r + d], [0.78, r]].forEach((k, j) => { const a = (i + k[0]) / n * TAU, x = Math.cos(a) * k[1], y = Math.sin(a) * k[1]; i + j ? s.lineTo(x, y) : s.moveTo(x, y); });
    s.closePath(); return extrudeX(s, w, 0.003, 4).translate(-w / 2, 0, 0);
  }
  const camGears = engine.children.filter(o => o.userData.cam), live = new Set(); cyl.forEach(k => k.valves.forEach(v => live.add(v.s).add(v.c))); camGears.forEach(g => live.add(g));
  { const still = new THREE.Group(); engine.children.filter(o => o.isMesh && !live.has(o)).forEach(o => still.add(o)); engine.add(still); bake(still); bake(crank); cyl.forEach(k => { bake(k.rod); bake(k.pis); k.valves.forEach(v => bake(v.g)); }); }

  /* sparks thrown off the rotor while braking */
  const SP = 220, sp = { pos: new Float32Array(SP * 3), col: new Float32Array(SP * 3), v: [], life: new Float32Array(SP) };
  const sparkG = new THREE.BufferGeometry(); sparkG.setAttribute('position', new THREE.BufferAttribute(sp.pos, 3)); sparkG.setAttribute('color', new THREE.BufferAttribute(sp.col, 3));
  const sparks = new THREE.Points(sparkG, new THREE.PointsMaterial({ size: 0.013, vertexColors: true, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false }));
  sparks.frustumCulled = false; scene.add(sparks);
  for (let i = 0; i < SP; i++) sp.v.push(new THREE.Vector3());

  /* ---------- one camera shot per section ---------- */
  const col = h => new THREE.Color(h);
  const shots = [
    { p: [5.5, 2.5, 13.8], m: [6.2, 5.4, 15.4], t: [-3.3, 0.15, -3.2], mt: [-2.56, 0.2, -3.2], bg: col(0xa3241a), sh: 8, lamp: 0.6 },
    { p: [-1.0, 6.1, 6.6], m: [-1.0, 10.9, 6.4], t: [-2.45, 5.35, 1.24], mt: [-2.45, 10.35, 1.24], bg: col(0x2c0d0a), sh: 8, hood: 1, eng: 5.4, lamp: 0.6 },
    { p: [0.9, -0.5, -25.5], m: [0.2, -0.5, -23], t: [-1.75, 2.3, -5], mt: [-2.56, 2.1, -5], bg: col(0x260a08), car: 3.5, cor: 3.5, sh: 8, hot: 1, post: 1, lamp: 1 },
    { p: [3.6, 1.75, 10.1], t: [0.5, 0.25, 0], bg: col(0x8a1c14), car: 14, sh: 3.6, tire: 2.68, rim: 1.55, disc: 0.68, cal: 0.42, coil: -0.75, spin: 0.25 },
    { p: [2.35, 0.5, 1.75], t: [-0.02, 0.1, 0], bg: col(0x240a08), car: 14, sh: 3.6, tire: 9, rim: 8, heat: 1, spin: 7 },
    { p: [-2.0, 1.5, 5.2], t: [-0.55, 0.62, 0], bg: col(0x174a66), car: 14, sh: 3.6, tire: 9, rim: 8, spin: 0.2, bounce: 1 },
    { p: [13.8, 8.6, 13.2], m: [12, 10.5, 16], t: [-3.3, 0.8, -3.2], mt: [-2.56, 0.7, -3.2], bg: col(0x8a1c14), sh: 8, hood: 0.85, hatch: 0.9, door: 1, lamp: 0.6 },
    { p: [7.4, 2.6, -22.4], m: [6.4, 5.6, -22], t: [-2.75, 0.15, -3.2], mt: [-2.56, 0.2, -3.2], bg: col(0x260a08), sh: 8, lamp: 1 },
    { p: [-11, 2.3, 14.2], m: [-11.4, 5.4, 15.4], t: [-1.35, 0.15, -3.2], mt: [-2.56, 0.2, -3.2], bg: col(0xa3241a), sh: 8, lamp: 1 }
  ].map(s => Object.assign({ tire: 0, rim: 0, disc: 0, cal: 0, coil: 0, hub: 0, heat: 0, spin: 0, bounce: 0, hot: 0, car: 0, cor: 0, eng: 0, hood: 0, hatch: 0, door: 0, post: 0, lamp: 0 }, s));
  const now = { p: new THREE.Vector3(), t: new THREE.Vector3(), bg: new THREE.Color() };
  const keys = ['tire', 'rim', 'disc', 'cal', 'coil', 'hub', 'heat', 'spin', 'bounce', 'car', 'cor', 'eng', 'sh', 'hot', 'hood', 'hatch', 'door', 'post', 'lamp'];
  const va = new THREE.Vector3(), vb = new THREE.Vector3();
  const blend = s => {
    const i = clamp(Math.floor(s), 0, shots.length - 2), k = ease(clamp(s - i)), a = shots[i], b = shots[i + 1];
    now.p.lerpVectors(va.fromArray(small && a.m || a.p), vb.fromArray(small && b.m || b.p), k);
    now.t.lerpVectors(va.fromArray(small && a.mt || a.t), vb.fromArray(small && b.mt || b.t), k);
    if (i === 1) now.p.x += Math.sin(k * PI) * 13;
    if (i === 2) now.p.x += Math.sin(k * PI) * 5;
    if (i === 5) now.p.z += Math.sin(k * PI) * 4;
    if (i === 7) now.p.x += Math.sin(k * PI) * 16;
    now.bg.lerpColors(a.bg, b.bg, k);
    keys.forEach(n => now[n] = a[n] + (b[n] - a[n]) * k);
  };

  /* ---------- layout and scroll ---------- */
  const sections = [...document.querySelectorAll('main section')];
  const copies = sections.map(s => s.firstElementChild); let lift = 0.2;
  let W = 1, H = 1, spans = [], ratio = 1, small = false;
  const composer = new EffectComposer(renderer, screen);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.26, 0.5, 1.7);
  composer.addPass(bloom); composer.addPass(new OutputPass());
  const size = () => {
    W = innerWidth; H = innerHeight; small = W <= 820;
    composer.setPixelRatio(ratio); composer.setSize(W, H); renderer.setPixelRatio(ratio); renderer.setSize(W, H, false);
    camera.aspect = W / H;
    camera.setViewOffset(W, H, small ? 0 : -W * 0.2, small ? H * 0.2 : 0, W, H);
    camera.updateProjectionMatrix(); if (!small) copies.forEach(c => c.removeAttribute('style'));
    back.uniforms.res.value.set(W * ratio, H * ratio); back.uniforms.mid.value.set(small ? 0.5 : 0.7, small ? 0.7 : 0.52);
    spans = sections.map(s => [s.offsetTop, s.offsetTop + s.offsetHeight - H]);
  };
  ratio = Math.min(devicePixelRatio, 1.5);
  size(); addEventListener('resize', size); document.fonts && document.fonts.ready.then(size);
  const where = () => {
    const y = scrollY; let s = 0;
    for (let i = 0; i < spans.length; i++) { if (y >= spans[i][0]) s = i; if (i < spans.length - 1 && y > spans[i][1]) s = Math.max(s, i + clamp((y - spans[i][1]) / (spans[i + 1][0] - spans[i][1]))); }
    return s;
  };

  const holder = document.getElementById('labels');
  const tags = [['Tire', tire, 0.1, 1.02, 0], ['Rim', rim, 0.1, -0.78, 0], ['Rotor', disc, 0, -0.56, 0], ['Caliper', cal, 0, 0.64, 0.36], ['Spring and shock', coilTop, cx, 1.72, 0], ['Control arm', arm, 0.4, -0.2, 0.3]].map(t => { const el = document.createElement('span'); el.textContent = t[0]; holder.append(el); return { el, o: t[1], v: new THREE.Vector3(t[2], t[3], t[4]) }; });

  /* ---------- frame ---------- */
  let cur = where(), last = performance.now(), T = 0, turn = 0.35, vel = 0, theta = 0, heat = 0, mx = 0, my = 0, sx = 0, sy = 0, slow = 0, count = 0, next = 0, go = false;
  addEventListener('pointermove', e => { if (e.pointerType === 'mouse') { mx = e.clientX / W - 0.5; my = e.clientY / H - 0.5; } });

  function frame(t) {
    if (go) requestAnimationFrame(frame);
    const raw = t - last; last = t; if (document.hidden) return;
    const dt = Math.min(raw / 1000, 0.05); T += dt;
    /* a damped spring: eases in as well as out, so the camera never jerks */
    const goal = where();
    if (calm) cur = goal; else for (let n = 0; n < 4; n++) { vel += ((goal - cur) * 34 - vel * 11.6) * dt / 4; cur += vel * dt / 4; }
    blend(clamp(cur, 0, shots.length - 1));
    renderer.shadowMap.needsUpdate = Math.abs(vel) > 0.002 || now.bounce > 0.02 || (engine.visible && now.eng > 0.5) || count < 5 || calm;
    sx += (mx - sx) * 0.05; sy += (my - sy) * 0.05;

    /* braking cycle: spin up, squeeze, glow, cool */
    const c = T % 5.2, brake = now.heat > 0.4 && c > 2 && c < 4 ? 1 : 0;
    const speed = now.heat > 0.4 ? (c < 2 ? 2 + c * 3 : c < 4 ? 8 - (c - 2) * 3.4 : 1.2 + (c - 4) * 0.6) : now.spin;
    heat += ((brake ? 1 : 0.22) * now.heat - heat) * dt * (brake ? 1.5 : 0.9);
    if (!calm) turn -= speed * dt;
    M.disc.emissiveIntensity = heat * heat * 2.1; ember.intensity = heat * heat * 5;
    tire.position.x = now.tire; rim.position.x = now.rim; disc.position.x = now.disc;
    tire.rotation.x = rim.rotation.x = disc.rotation.x = turn;
    cal.position.set(now.cal * 1.6, now.cal * 0.9, now.cal * 0.7);
    /* the car goes up on the lift and leaves one wheel behind */
    car.position.y = arms.position.y = now.car; car.visible = now.car < 12.5; corner.position.y = now.cor;
    hood.rotation.x = now.hood * 1.12; hatch.rotation.x = -now.hatch * 0.95; doorL.rotation.y = -now.door * 1.02; doorR.rotation.y = now.door * 1.02;
    const droop = 0.6 + 0.4 * clamp((now.car - now.cor) / 3); coil.scale.y = droop; coil.position.y = 0.3 * (1 - droop);
    posts.position.y = -10.5 * (1 - now.post); posts.visible = now.post > 0.01; arms.visible = now.post > 0.5;
    under.material.uniforms.o.value = 0.95 * clamp(1 - now.car / 4); under.visible = now.car < 4;
    lights.head.forEach(m => m.emissiveIntensity = m.userData.full * now.lamp); lights.tail.forEach(m => m.emissiveIntensity = m.userData.full * now.lamp * 0.8);
    pipe.emissiveIntensity = now.hot * 1.25; if (!calm) flow.offset.x -= dt * 0.4;
    contact.visible = now.cor < 1; contact.position.x = now.tire; contact.material.uniforms.o.value = 0.85 * clamp(1 - (now.tire - 2.6) / 2);
    tire.visible = now.tire < 8.5; rim.visible = now.rim < 7.5;

    /* road bump */
    const b = T % 2.6, d = calm ? 0 : now.bounce * 0.13 * Math.exp(-b * 2.1) * Math.sin(b * 9.5);
    low.position.y = coilLow.position.y = d; arm.rotation.z = Math.asin(d / 1.13);
    spring.position.y = y0 + d; spring.scale.y = (y1 - y0 - d) / (y1 - y0);
    coil.position.x = now.coil;

    /* engine */
    engine.position.set(layout.MID, -0.36 + now.car + now.eng * (small ? 1.926 : 1), 1.24); engine.visible = now.car < 12.5 && (now.hood > 0.02 || now.eng > 0.02);
    if (engine.visible) {
      if (!calm) theta += dt * 5.2;
      crank.rotation.x = theta;
      cyl.forEach((k, i) => {
        const a = theta + phase[i], y = R * Math.cos(a), z = R * Math.sin(a), py = y + Math.sqrt(L * L - z * z);
        k.pis.position.y = py; k.rod.position.set(k.x, y, z); k.rod.rotation.x = Math.atan2(-z, py - y);
        const q = (((theta - fire[i]) % (4 * PI)) + 4 * PI) % (4 * PI), f = q < 1.6 ? Math.pow(1 - q / 1.6, 1.6) : 0;
        k.glow.scale.setScalar(0.2 + f * 0.5); k.glow.material.color.setRGB(1.5 * f, 0.62 * f, 0.16 * f);
        k.valves.forEach(v => {
          let e = q - v.mid; const lift = Math.abs(e) < PI / 2 ? 0.055 * Math.pow(Math.cos(e), 2) : 0;
          v.g.position.y = k.top + 0.015 - lift; v.s.scale.y = (0.13 - lift) / 0.13; v.c.rotation.x = q / 2 + v.off;
        });
      });
      camGears.forEach(g => g.rotation.x = theta / 2);
    }

    /* sparks */
    const arr = sp.pos; let alive = 0;
    if (brake && !calm) for (let n = 0; n < 3; n++) {
      const i = next = (next + 1) % SP, a = calA - 0.5 + Math.random() * 0.15, r = 0.4 + Math.random() * 0.09;
      arr[i * 3] = 0.035; arr[i * 3 + 1] = Math.sin(a) * r; arr[i * 3 + 2] = -Math.cos(a) * r; sp.life[i] = 1;
      const s = 1.2 + Math.random() * 1.8; sp.v[i].set(0.15 + Math.random() * 0.7, Math.cos(a) * -s + Math.random() * 0.5, -Math.sin(a) * s + Math.random() * 0.3);
    }
    for (let i = 0; i < SP; i++) {
      if (sp.life[i] > 0) { alive = 1; sp.life[i] -= dt * 1.5; sp.v[i].y -= 4.5 * dt; for (let j = 0; j < 3; j++) arr[i * 3 + j] += sp.v[i].getComponent(j) * dt; if (arr[i * 3 + 1] < -0.99) { arr[i * 3 + 1] = -0.99; sp.v[i].y *= -0.35; } }
      const l = Math.max(0, sp.life[i]); sp.col[i * 3] = 6 * l; sp.col[i * 3 + 1] = 2.6 * l * l; sp.col[i * 3 + 2] = 0.8 * l * l * l;
    }
    sparks.visible = !!alive; sparkG.attributes.position.needsUpdate = sparkG.attributes.color.needsUpdate = true;

    /* camera */
    const fit = small ? 1.242 * clamp(1.02 / camera.aspect, 1, 1.95) : 1.242 * clamp(1.6 / camera.aspect, 0.92, 1.35);
    camera.position.copy(now.p).sub(now.t).multiplyScalar(fit);
    camera.position.applyAxisAngle(THREE.Object3D.DEFAULT_UP, -sx * 0.22 + (calm ? 0 : Math.sin(T * 0.35) * 0.03));
    camera.position.y += sy * 0.5; camera.position.add(now.t); camera.position.y = Math.max(camera.position.y, -0.8);
    camera.lookAt(now.t); dome.position.copy(camera.position);
    back.uniforms.c.value.copy(now.bg); document.documentElement.style.background = '#' + now.bg.getHexString();
    const sh = now.sh, sc = key.shadow.camera; key.target.position.copy(now.t); key.position.copy(now.t).add(va.set(3.2, 6.5, 4.2).multiplyScalar(sh / 3.6));
    sc.left = sc.bottom = -sh; sc.right = sc.top = sh; sc.far = 20 * sh / 3.6; sc.updateProjectionMatrix();
    floor.material.opacity = 0.42 - (sh - 3.6) * 0.03;

    /* part names, only while the corner is apart */
    const show = small ? 0 : clamp(1 - Math.abs(cur - 3) * 5);
    tags.forEach(g => {
      g.el.style.opacity = show; if (!show) return;
      if (g.o === tire || g.o === rim || g.o === disc) vb.copy(g.v).add(g.o.position).applyMatrix4(low.matrixWorld); else g.o.localToWorld(vb.copy(g.v));
      vb.project(camera); g.el.style.transform = 'translate(' + ((vb.x + 1) / 2 * W).toFixed(1) + 'px,' + ((1 - vb.y) / 2 * H).toFixed(1) + 'px) translate(-50%,-50%)';
    });
    /* on phones the text fades out before it can cross the picture */
    if (small) {
      const s = where(); let seen = 0;
      copies.forEach((c, i) => { const o = clamp(1.2 - Math.abs(s - i) * 11); seen = Math.max(seen, o); c.style.opacity = o; c.style.visibility = o ? 'visible' : 'hidden'; });
      lift += ((0.06 + 0.14 * seen) - lift) * (1 - Math.exp(-dt * 6)); camera.setViewOffset(W, H, 0, H * lift, W, H);
    }
    if (!go) return;
    composer.render(dt);

    /* drop resolution on slow devices instead of stuttering */
    if (!count++) document.body.classList.add('ready');
    if (count > 90 && raw < 400) { slow = slow * 0.95 + raw * 0.05; if (count % 90 === 0 && Math.abs(vel) < 0.01 && slow > 24 && ratio > 0.8) { ratio = Math.max(0.8, ratio * 0.8); if (ratio < 1.1 && key.shadow.map && key.shadow.mapSize.x > 1024) { key.shadow.mapSize.set(1024, 1024); key.shadow.map.dispose(); key.shadow.map = null; count = 1; } size(); } }
  }
  /* first, only what this screen shows */
  renderer.shadowMap.autoUpdate = false; frame(last);
  const jobs = new Map(); scene.traverseVisible(o => { if (o.material) { const k = o.material.uuid + !!o.isInstancedMesh; if (!jobs.has(k)) jobs.set(k, warm(o)); } });
  await Promise.all(jobs.values());
  go = true; last = performance.now(); requestAnimationFrame(frame);

  /* then everything further down the page, a few parts at a time off screen, so nothing hitches mid-scroll */
  try {
    const rest = () => new Promise(r => setTimeout(r, 50));
    while (!count) await rest();
    await warm(scene);
    const parts = [], side = camera.clone(), tiny = target(8); scene.traverse(o => { if (o.material) parts.push(o); });
    side.layers.set(1); key.layers.enable(1); ember.layers.enable(1);
    for (let i = 0; i < parts.length; i += 8) {
      await rest(); const some = parts.slice(i, i + 8), hidden = [], cull = some.map(o => o.frustumCulled);
      scene.traverse(o => { if (!o.visible) { hidden.push(o); o.visible = true; } });
      some.forEach(o => { o.layers.enable(1); o.frustumCulled = false; });
      renderer.shadowMap.needsUpdate = true; renderer.setRenderTarget(tiny); renderer.render(scene, side); renderer.setRenderTarget(null);
      some.forEach((o, n) => { o.layers.disable(1); o.frustumCulled = cull[n]; }); hidden.forEach(o => o.visible = false);
      count = 1;
    }
    tiny.dispose();
  } catch (e) { console.warn(e); }
}
