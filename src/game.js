import {
  ConeGeometry, WebGLRenderer, Scene, PerspectiveCamera, Fog, Group, Mesh, BoxGeometry, PlaneGeometry, TorusGeometry,
  SphereGeometry, CircleGeometry, MeshBasicMaterial, CanvasTexture, RepeatWrapping, SRGBColorSpace, Color,
  InstancedMesh, Matrix4, BufferAttribute, BufferGeometry, LineSegments, LineBasicMaterial, AdditiveBlending,
  DoubleSide,
} from 'three';
import { initOnline, afterGame, isModalOpen } from './online.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// ---- constantes ----
const LANES = 4, LANE_W = 3.6, ROAD_HALF = LANES * LANE_W / 2; // 7.2
const X_LIMIT = ROAD_HALF - 1.1;
const FAR = 260, HORIZON = 0xcf8658;
const BASE_SPEED = 24, MAX_SPEED = 250 / 3.6, RAMP = 3, ACCEL = 25; // vitesse = BASE + RAMP*√distance, plafonnée à 250 km/h ; le joueur ne la contrôle pas

// ---- DOM ----
const $ = (id) => document.getElementById(id);
const elScore = $('score'), elSpeed = $('speed'), elBest = $('best'), elPop = $('pop'), elMsg = $('msg');
const crack = $('crack'), cctx = crack.getContext('2d'), rain = $('rain');
let best = +localStorage.getItem('best') || 0;
elBest.textContent = 'Meilleur : ' + best;

// ---- rendu ----
const renderer = new WebGLRenderer({ canvas: $('c'), antialias: false, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
const scene = new Scene();
scene.fog = new Fog(HORIZON, 18, 215);
const camera = new PerspectiveCamera(70, 1, 0.3, 1000);
scene.add(camera);

const tex = (w, h, draw, repeat = true) => {
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h);
  const t = new CanvasTexture(c); t.colorSpace = SRGBColorSpace; if (repeat) t.wrapS = t.wrapT = RepeatWrapping; return t;
};
const mat = (c, o) => new MeshBasicMaterial({ color: c, ...o });

// ciel dégradé (fond écran) : crépuscule orangé
scene.background = tex(2, 256, (g, w, h) => {
  const gr = g.createLinearGradient(0, 0, 0, h);
  gr.addColorStop(0, '#21193a'); gr.addColorStop(0.3, '#5a3556'); gr.addColorStop(0.5, '#cf8658'); gr.addColorStop(1, '#cf8658');
  g.fillStyle = gr; g.fillRect(0, 0, w, h);
}, false);

function drawRain() { // gouttes fixes sur le pare-brise
  rain.width = innerWidth; rain.height = innerHeight;
  const g = rain.getContext('2d');
  for (let i = 0; i < 70; i++) {
    const x = Math.random() * rain.width, y = Math.random() * rain.height * 0.8, r = 2 + Math.random() * 5;
    g.fillStyle = 'rgba(255,235,215,.16)'; g.beginPath(); g.ellipse(x, y, r, r * 1.4, 0, 0, 7); g.fill();
    g.fillStyle = 'rgba(255,255,255,.35)'; g.beginPath(); g.arc(x - r * 0.3, y - r * 0.4, r * 0.3, 0, 7); g.fill();
  }
}
function resize() {
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  crack.width = innerWidth; crack.height = innerHeight; drawRain();
}
addEventListener('resize', resize); resize();

// ---- utilitaires d'instances ----
const M = new Matrix4(), ZERO = new Matrix4().set(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1);
const place = (im, i, x, y, z, sx = 1, sy = 1) => { M.set(sx, 0, 0, x, 0, sy, 0, y, 0, 0, 1, z, 0, 0, 0, 1); im.setMatrixAt(i, M); };

// ---- sol, route, glissières ----
const ground = new Mesh(new PlaneGeometry(1600, 1600), mat(0x2a1f26));
ground.rotation.x = -Math.PI / 2; ground.position.y = -0.15; scene.add(ground);

const PERIOD = 12, ROAD_LEN = 900, ROAD_C = 400;
const roadTex = tex(256, 256, (g, w, h) => {
  g.fillStyle = '#3b3036'; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 3500; i++) { g.fillStyle = `rgba(${Math.random() < 0.5 ? '255,235,220' : '0,0,0'},${Math.random() * 0.08})`; g.fillRect(Math.random() * w, Math.random() * h, 2, 2); }
  const px = (m) => (m + 8) / 16 * w; // chaussée 16 m sur 256 px
  g.fillStyle = '#e4dccb';
  for (let i = 1; i < LANES; i++) g.fillRect(px(-ROAD_HALF + i * LANE_W) - 2, 0, 4, h / 2);
  g.fillStyle = '#f2c14a'; g.fillRect(px(-ROAD_HALF) + 4, 0, 4, h); g.fillRect(px(ROAD_HALF) - 8, 0, 4, h);
});
roadTex.repeat.set(1, ROAD_LEN / PERIOD);
const road = new Mesh(new PlaneGeometry(16, ROAD_LEN), new MeshBasicMaterial({ map: roadTex }));
road.rotation.x = -Math.PI / 2; scene.add(road);

const railGeo = mergeGeometries([
  box(0.6, 0.95, ROAD_LEN, 0, 0.475, 0, 0x2f6b69), box(0.66, 0.1, ROAD_LEN, 0, 0.98, 0, 0x9fe6df),
]);
const railMat = mat(0xffffff, { vertexColors: true });
const rails = [-1, 1].map((s) => { const m = new Mesh(railGeo, railMat); m.position.x = s * (ROAD_HALF + 1.2); scene.add(m); return m; });

// ---- géométries fusionnées (1 draw call par véhicule) ----
function box(w, h, d, x, y, z, col) {
  const g = new BoxGeometry(w, h, d); g.translate(x, y, z);
  const c = new Color(col), n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
  g.setAttribute('color', new BufferAttribute(a, 3)); return g;
}
const shade = (c, k) => new Color(c).multiplyScalar(k).getHex();
const wheels = (hw, zs, r = 0.3) => zs.flatMap((z) => [-1, 1].map((s) => box(0.25, r * 2, r * 2.2, s * hw, r, z, 0x141015)));

function carGeo(col, tall) {
  return mergeGeometries([
    ...wheels(0.88, [-1.3, 1.3]),
    box(1.8, 0.6, 4.2, 0, 0.62, 0, col), box(1.5, tall ? 0.7 : 0.55, 2.1, 0, tall ? 1.27 : 1.2, 0.3, shade(col, 0.6)),
    box(1.4, tall ? 0.5 : 0.38, 0.05, 0, tall ? 1.3 : 1.2, 1.36, 0x14141c), box(1.82, 0.2, 0.25, 0, 0.42, 2.1, 0x1a1418),
    box(0.4, 0.16, 0.08, -0.62, 0.78, 2.12, 0xff3322), box(0.4, 0.16, 0.08, 0.62, 0.78, 2.12, 0xff3322),
  ]);
}
function truckGeo(col) {
  return mergeGeometries([
    ...wheels(1.1, [-3.6, 2.2, 3.5], 0.5),
    box(2.5, 2.9, 8, 0, 2.2, 0.5, 0xd5d0c6), box(2.4, 2.1, 2.1, 0, 1.6, -4.1, col),
    box(2.52, 0.25, 0.05, 0, 0.9, 4.52, 0xf2c14a), box(2.52, 0.25, 0.05, 0, 3.4, 4.52, 0xf2c14a),
    box(0.35, 0.2, 0.08, -0.9, 1.0, 4.54, 0xff3322), box(0.35, 0.2, 0.08, 0.9, 1.0, 4.54, 0xff3322),
  ]);
}
function barrierGeo() {
  const parts = [box(3, 1.1, 1.1, 0, 0.55, 0, 0xbdb5a8), box(3.1, 0.12, 1.2, 0, 1.12, 0, 0x8a8478)];
  for (let i = -1; i <= 1; i++) parts.push(box(0.5, 0.7, 1.12, i * 1.0, 0.6, 0, i % 2 ? 0xe8742a : 0xf3ede0));
  return mergeGeometries(parts);
}

function coneGeo() {
  const parts = [box(3, 0.08, 1, 0, 0.04, 0, 0x2a2226)];
  for (let i = -1; i <= 1; i++) {
    const g = new ConeGeometry(0.28, 0.85, 6); g.translate(i * 1.0, 0.5, 0);
    const c = new Color(0xf26a1b), n = g.attributes.position.count, a = new Float32Array(n * 3);
    for (let j = 0; j < n; j++) { a[j * 3] = c.r; a[j * 3 + 1] = c.g; a[j * 3 + 2] = c.b; }
    g.setAttribute('color', new BufferAttribute(a, 3)); parts.push(g, box(0.4, 0.14, 0.4, i * 1.0, 0.5, 0, 0xf3ede0));
  }
  return mergeGeometries(parts);
}

const KINDS = {
  car: { hx: 0.9, hz: 2.1, glow: [[-0.62, 0.78, 2.2], [0.62, 0.78, 2.2]], gs: 1.4, gc: 0xff2a18 },
  truck: { hx: 1.3, hz: 4.5, glow: [[-0.9, 1.0, 4.6], [0.9, 1.0, 4.6]], gs: 1.7, gc: 0xff2a18 },
  barrier: { hx: 1.5, hz: 0.55, glow: [[0, 1.4, 0.7]], gs: 1.6, gc: 0xff9a20 },
  cones: { hx: 1.5, hz: 0.6, glow: [[0, 1.0, 0.6]], gs: 1.0, gc: 0xff9a20 },
};
const COLORS = [0xb8b2a6, 0x2d4a63, 0x8b2f2f, 0xd8c35a, 0x3f5b45, 0xe9e4da, 0x5a4a6a, 0x9c5a2a];
const vehMat = mat(0xffffff, { vertexColors: true });
const geos = {
  car: COLORS.map((c, i) => carGeo(c, i % 3 === 0)),
  truck: [0x8b2f2f, 0x2d4a63, 0x3f5b45].map(truckGeo),
  barrier: [barrierGeo()],
  cones: [coneGeo()],
};
const POOL_N = { car: 44, truck: 10, barrier: 12, cones: 12 };
const objs = [];
for (const kind in POOL_N) for (let i = 0; i < POOL_N[kind]; i++) {
  const m = new Mesh(geos[kind][i % geos[kind].length], vehMat);
  m.visible = false; m.userData = { kind, ...KINDS[kind], v: 0, live: false, passed: true, slot: objs.length * 2 };
  scene.add(m); objs.push(m);
}

// ---- lueurs additives (feux arrière, lampadaires) : 1 seul draw call ----
const glowTex = tex(64, 64, (g) => {
  const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.25, 'rgba(255,255,255,.45)'); r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r; g.fillRect(0, 0, 64, 64);
}, false);
const glowMat = new MeshBasicMaterial({ map: glowTex, transparent: true, blending: AdditiveBlending, depthWrite: false, fog: false });
const LAMPS = 30, LAMP_GAP = 40;
const glow = new InstancedMesh(new PlaneGeometry(1, 1), glowMat, objs.length * 2 + LAMPS);
glow.frustumCulled = false; scene.add(glow);
for (let i = 0; i < glow.count; i++) glow.setMatrixAt(i, ZERO);
const refl = new InstancedMesh(new PlaneGeometry(1, 1).rotateX(-Math.PI / 2), glowMat, objs.length * 2); // reflets sur route mouillée
refl.frustumCulled = false; scene.add(refl);
for (let i = 0; i < refl.count; i++) refl.setMatrixAt(i, ZERO);
const tmpC = new Color();
for (const o of objs) o.userData.glow.forEach((_, k) => { glow.setColorAt(o.userData.slot + k, tmpC.set(o.userData.gc)); refl.setColorAt(o.userData.slot + k, tmpC.multiplyScalar(0.45)); });

// ---- lampadaires ----
const lampGeo = mergeGeometries([
  box(0.2, 7, 0.2, 0, 3.5, 0, 0x1c1618), box(2.4, 0.15, 0.15, 1.2, 7, 0, 0x1c1618), box(0.7, 0.15, 0.9, 2.4, 6.9, 0, 0x3a3236),
]);
const lamps = new InstancedMesh(lampGeo, mat(0xffffff, { vertexColors: true, side: DoubleSide }), LAMPS);
lamps.frustumCulled = false; scene.add(lamps);
const pool = new InstancedMesh(new PlaneGeometry(13, 17).rotateX(-Math.PI / 2), glowMat, LAMPS); // flaque de lumière sur la route
pool.frustumCulled = false; scene.add(pool);
const lampZ = [];
function setLamp(i) {
  const side = i % 2 ? 1 : -1, x = side * (ROAD_HALF + 1.9), z = lampZ[i];
  place(lamps, i, x, 0, z, -side, 1); lamps.instanceMatrix.needsUpdate = true;
  const hx = x - side * 2.4;
  place(glow, objs.length * 2 + i, hx, 6.8, z + 0.3, 9, 9); glow.instanceMatrix.needsUpdate = true;
  place(pool, i, hx, 0.03, z, 1, 1); pool.instanceMatrix.needsUpdate = true;
}
for (let i = 0; i < LAMPS; i++) {
  lampZ[i] = -(i >> 1) * LAMP_GAP - (i % 2) * 20 - 10;
  glow.setColorAt(objs.length * 2 + i, tmpC.set(0xc8742c)); pool.setColorAt(i, tmpC.set(0x5a3010)); setLamp(i);
}

// ---- immeubles : 6 variantes instanciées, fenêtres carrées ----
const winTex = tex(64, 64, (g) => {
  g.fillStyle = '#2b2430'; g.fillRect(0, 0, 64, 64);
  for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
    const r = Math.random(); g.fillStyle = r < 0.4 ? '#ffd88a' : r < 0.5 ? '#9fd0ff' : '#1d1824'; g.fillRect(x * 16 + 4, y * 16 + 4, 8, 9);
  }
});
const bMat = mat(0xffffff, { map: winTex });
const TINTS = [0xffffff, 0xd8c4c0, 0xbfa89a, 0xe8d2b8, 0xa8a0b8];
const bld = [], BN = 20;
for (let v = 0; v < 6; v++) {
  const w = 14 + Math.random() * 16, h = 40 + Math.random() * 80, d = 14 + Math.random() * 12;
  const g = new BoxGeometry(w, h, d), uv = g.attributes.uv, dims = [[d, h], [d, h], null, [w, d], [w, h], [w, h]];
  for (let f = 0; f < 6; f++) for (let k = 0; k < 4; k++) {
    const i = f * 4 + k;
    if (f === 2) uv.setXY(i, 0.02, 0.02); else uv.setXY(i, uv.getX(i) * dims[f][0] / 16, uv.getY(i) * dims[f][1] / 16); // toit sombre
  }
  const im = new InstancedMesh(g, bMat, BN); im.frustumCulled = false; scene.add(im);
  const z = new Float32Array(BN); bld.push({ im, z, w, h });
  for (let i = 0; i < BN; i++) { z[i] = -Math.random() * FAR * 1.15; placeBuilding(bld[v], i); }
}
function placeBuilding(b, i) {
  const side = Math.random() < 0.5 ? -1 : 1;
  place(b.im, i, side * (ROAD_HALF + 14 + Math.random() * 45 + b.w / 2), b.h / 2, b.z[i]);
  b.im.setColorAt(i, tmpC.set(TINTS[(Math.random() * TINTS.length) | 0]));
  b.im.instanceMatrix.needsUpdate = true; b.im.instanceColor.needsUpdate = true;
}

// ---- lignes de vitesse ----
const NL = 70, lineOff = new Float32Array(NL * 3), linePos = new Float32Array(NL * 6);
const lineGeo = new BufferGeometry().setAttribute('position', new BufferAttribute(linePos, 3));
const lineMat = new LineBasicMaterial({ color: 0xffe6c8, transparent: true, opacity: 0, fog: false, depthWrite: false });
const lines = new LineSegments(lineGeo, lineMat); lines.frustumCulled = false; scene.add(lines);
const resetLine = (i, far) => {
  const s = Math.random() < 0.5 ? -1 : 1;
  lineOff[i * 3] = s * (1.5 + Math.random() * 12); lineOff[i * 3 + 1] = 0.3 + Math.random() * 5; lineOff[i * 3 + 2] = -(far ? Math.random() * 90 : 80 + Math.random() * 10);
};
for (let i = 0; i < NL; i++) resetLine(i, true);

// pluie : traits fins qui tombent devant le pare-brise
const NR = 90, rainOff = new Float32Array(NR * 3), rainPos = new Float32Array(NR * 6);
const rainGeo = new BufferGeometry().setAttribute('position', new BufferAttribute(rainPos, 3));
const rainLines = new LineSegments(rainGeo, new LineBasicMaterial({ color: 0xd8e4ff, transparent: true, opacity: 0.3, fog: false, depthWrite: false }));
rainLines.frustumCulled = false; scene.add(rainLines);
for (let i = 0; i < NR; i++) { rainOff[i * 3] = (Math.random() - 0.5) * 18; rainOff[i * 3 + 1] = Math.random() * 7; rainOff[i * 3 + 2] = -1 - Math.random() * 35; }

// soleil + halo, collés à la caméra
const sun = new Mesh(new CircleGeometry(24, 28), mat(0xffd9a0, { fog: false }));
const halo = new Mesh(new PlaneGeometry(190, 190), new MeshBasicMaterial({ map: glowTex, color: 0xff9a50, transparent: true, blending: AdditiveBlending, depthWrite: false, fog: false }));
camera.add(sun, halo); sun.position.set(45, 38, -FAR); halo.position.set(45, 38, -FAR + 1);

// ---- cockpit (enfant de la caméra) ----
const cock = new Group(); camera.add(cock);
const dark = mat(0x2a1c1a), skin = mat(0xc89478);
const dash = new Mesh(new BoxGeometry(2.4, 0.5, 1.2), dark); dash.position.set(0, -0.98, -1.0);
const pillarL = new Mesh(new BoxGeometry(0.16, 1.6, 0.16), dark); pillarL.position.set(-1.25, 0.2, -1.0); pillarL.rotation.z = -0.3;
const pillarR = pillarL.clone(); pillarR.position.x = 1.25; pillarR.rotation.z = 0.3;
const roof = new Mesh(new BoxGeometry(2.6, 0.4, 1.2), dark); roof.position.set(0, 1.05, -0.9);
const mirror = new Mesh(new BoxGeometry(0.5, 0.14, 0.05), dark); mirror.position.set(0, 0.62, -0.7);
const wheel = new Group(); wheel.position.set(-0.35, -0.5, -0.85); wheel.rotation.x = -0.9;
wheel.add(new Mesh(new TorusGeometry(0.2, 0.025, 6, 20), dark));
const h1 = new Mesh(new SphereGeometry(0.04, 6, 4), skin), h2 = h1.clone();
h1.position.set(-0.2, 0, 0); h2.position.set(0.2, 0, 0); wheel.add(h1, h2);
const wiper = new Group(); wiper.position.set(0.15, -0.68, -1.05);
const blade = new Mesh(new BoxGeometry(1.05, 0.025, 0.02), dark); blade.position.x = 0.52; wiper.add(blade);
cock.add(dash, pillarL, pillarR, roof, mirror, wheel, wiper);

// ---- audio (généré par le code) ----
let ac, osc, gain;
function audioStart() {
  if (ac) return;
  ac = new AudioContext(); osc = ac.createOscillator(); gain = ac.createGain();
  osc.type = 'sawtooth'; gain.gain.value = 0.04; osc.connect(gain).connect(ac.destination); osc.start();
}
function blip(freq, dur) {
  if (!ac) return;
  const o = ac.createOscillator(), g = ac.createGain();
  o.type = 'square'; o.frequency.value = freq; g.gain.setValueAtTime(0.08, ac.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + dur);
  o.connect(g).connect(ac.destination); o.start(); o.stop(ac.currentTime + dur);
}
function crashSound() {
  if (!ac) return;
  const n = ac.sampleRate * 0.6, buf = ac.createBuffer(1, n, ac.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
  const s = ac.createBufferSource(), g = ac.createGain(); s.buffer = buf; g.gain.value = 0.5;
  s.connect(g).connect(ac.destination); s.start(); gain.gain.value = 0;
}

// ---- clavier : ← → seulement ----
const now = () => performance.now();
const keys = { ArrowLeft: 0, ArrowRight: 0 };
let state = 'ready', overAt = 0;
addEventListener('keydown', (e) => {
  if (isModalOpen() || e.target.tagName === 'INPUT') return; // on tape dans un formulaire
  if (e.key.startsWith('Arrow')) e.preventDefault();
  if (!(e.key in keys)) return;
  keys[e.key] = 1; audioStart();
  if (state === 'ready' || (state === 'over' && now() - overAt > 700)) start();
});
addEventListener('keyup', (e) => { if (e.key in keys) keys[e.key] = 0; });
addEventListener('blur', () => { keys.ArrowLeft = keys.ArrowRight = 0; });

// ---- état du jeu ----
let px = 0, pz = 0, vx = 0, speed = BASE_SPEED, t = 0, dist = 0, bonus = 0, combo = 0, comboT = 0;
let cam = { y: 1.15, vy: 0, vz: 0, pitch: 0, roll: 0, spin: 0 }, shake = 0, crashT = 0;
const score = () => Math.floor(dist + bonus);
const kSpeed = () => Math.max(0, Math.min(1, (speed - BASE_SPEED) / (MAX_SPEED - BASE_SPEED)));

// ---- trafic aléatoire dense, avec passage garanti ----
// Un obstacle n'est posé que s'il reste un chemin faisable depuis la voie du joueur :
// on projette l'instant d'arrivée de chaque obstacle (vitesse constante) et on cherche, par programmation dynamique,
// une suite de voies libres où chaque changement de voie dure 0,5 s.
let spawnD = 230;
const laneX = (l) => (l - (LANES - 1) / 2) * LANE_W;
const laneOf = (x) => Math.round(x / LANE_W + (LANES - 1) / 2);
const DT = 0.1, SHIFT = 5, TMAX = 40; // pas de temps, durée d'un changement de voie (en pas), horizon

// trajectoire prévue du joueur : P[i] = distance parcourue après i*DT secondes (la vitesse monte, plafonnée)
let Pcache = new Float32Array(TMAX / DT + 1);
function predict() {
  let sp = speed, d = dist; Pcache[0] = 0;
  for (let i = 0; i < Pcache.length - 1; i++) {
    const tg = Math.min(MAX_SPEED, BASE_SPEED + RAMP * Math.sqrt(d));
    sp += Math.sign(tg - sp) * Math.min(Math.abs(tg - sp), ACCEL * DT);
    Pcache[i + 1] = Pcache[i] + sp * DT; d += sp * DT * 0.1;
  }
}
// intervalle de temps pendant lequel l'objet occupe sa voie face au joueur (zone de collision), ou null
function span(o, pad) {
  const d = o.userData, D = pz - o.position.z, a = D - (d.hz + 2), b = D + d.hz + 1.5, P = Pcache, n = P.length;
  if (b <= 0) return null; // déjà derrière
  const first = (x) => { let lo = 0, hi = n; while (lo < hi) { const m = (lo + hi) >> 1; if (P[m] - d.v * m * DT >= x) hi = m; else lo = m + 1; } return lo; };
  const i0 = first(a), i1 = first(b);
  if (i0 >= n) return null; // hors horizon
  return [i0 * DT - pad, Math.min(i1, n - 1) * DT + pad];
}
function pathExists(extra) {
  const N = Pcache.length, occ = new Uint8Array(N * LANES);
  for (const o of extra ? [...objs, extra] : objs) {
    if (!o.userData.live && o !== extra) continue;
    const sp = span(o, 0.2); if (!sp) continue;
    const l = laneOf(o.position.x);
    for (let i = Math.max(0, Math.floor(sp[0] / DT)); i <= Math.min(N - 1, Math.ceil(sp[1] / DT)); i++) occ[i * LANES + l] = 1;
  }
  const reach = new Uint8Array(N * LANES);
  for (let l = 0; l < LANES; l++) if (Math.abs(laneX(l) - px) < 2.4 && !occ[l]) reach[l] = 1;
  if (!reach.some((v) => v)) return null; // déjà coincé : on ne juge pas
  for (let i = 0; i < N - 1; i++) for (let l = 0; l < LANES; l++) {
    if (!reach[i * LANES + l]) continue;
    if (!occ[(i + 1) * LANES + l]) reach[(i + 1) * LANES + l] = 1;
    for (const dl of [-1, 1]) {
      const m = l + dl; if (m < 0 || m >= LANES) continue;
      let ok = i + SHIFT < N;
      for (let k = 1; ok && k <= SHIFT; k++) ok = !occ[(i + k) * LANES + l] && !occ[(i + k) * LANES + m];
      if (ok) reach[(i + SHIFT) * LANES + m] = 1;
    }
  }
  for (let l = 0; l < LANES; l++) if (reach[(N - 1) * LANES + l]) return true;
  return false;
}
// deux objets de la même voie ne doivent jamais se rattraper
function crossing(c, b) {
  const dc = c.userData, db = b.userData; if (Math.abs(c.position.x - b.position.x) > 1) return false;
  const m = dc.hz + db.hz + 3, d0 = b.position.z - c.position.z, dT = d0 - (db.v - dc.v) * TMAX;
  return d0 * dT <= 0 || Math.min(Math.abs(d0), Math.abs(dT)) < m;
}
// favorise la voie la plus vide au loin : le trou se déplace sans cesse, plus de longue ligne droite
function pickLane(tries) {
  if (tries > 3) return (Math.random() * LANES) | 0;
  const far = new Array(LANES).fill(0);
  for (const q of objs) if (q.userData.live) { const l = laneOf(q.position.x); far[l] = Math.max(far[l], pz - q.position.z); }
  const m = Math.min(...far), c = far.map((f, l) => (f <= m + 15 ? l : -1)).filter((l) => l >= 0);
  return Math.random() < 0.95 ? c[(Math.random() * c.length) | 0] : (Math.random() * LANES) | 0;
}
function pickKind() {
  const sc = score(), r = Math.random();
  const pb = sc > 25 ? Math.min(0.16, 0.06 + sc / 4000) : 0, pc = sc > 10 ? 0.12 : 0, pt = sc > 8 ? 0.14 : 0;
  return r < pb ? 'barrier' : r < pb + pc ? 'cones' : r < pb + pc + pt ? 'truck' : 'car';
}
function spawn(zMin, zMax) {
  const kind = pickKind(), o = objs.find((q) => !q.userData.live && q.userData.kind === kind), d = o && o.userData;
  if (!o) return false;
  for (let tries = 0; tries < 5; tries++) {
    d.v = kind === 'car' ? 10 + Math.random() * 10 : kind === 'truck' ? 7 + Math.random() * 4 : 0; // barrières et cônes : immobiles
    o.position.set(laneX(pickLane(tries)), 0, pz - zMin - Math.random() * (zMax - zMin));
    if (objs.some((q) => q.userData.live && crossing(o, q))) continue;
    if (pathExists(o) === false) continue;
    o.visible = true; d.live = true; d.passed = false; return true;
  }
  return false;
}
function resetObjs() {
  for (const o of objs) { o.userData.live = false; o.visible = false; }
  predict();
  for (let i = 0; i < 30; i++) spawn(50, spawnD - 20);
}
resetObjs();

function start() {
  px = 0; pz = 0; vx = 0; speed = BASE_SPEED; t = 0; dist = 0; bonus = 0; combo = 0;
  cam = { y: 1.15, vy: 0, vz: 0, pitch: 0, roll: 0, spin: 0 }; shake = 0;
  cock.visible = true; rain.style.display = ''; cctx.clearRect(0, 0, crack.width, crack.height);
  resetObjs(); state = 'play'; elMsg.classList.add('hide'); elPop.className = '';
  if (gain) gain.gain.value = 0.04;
}

function drawCrack() {
  const w = crack.width, h = crack.height, cx = w * (0.35 + Math.random() * 0.3), cy = h * (0.3 + Math.random() * 0.25);
  cctx.strokeStyle = 'rgba(235,240,245,.9)'; cctx.lineWidth = 2; cctx.beginPath();
  for (let i = 0; i < 14; i++) {
    let x = cx, y = cy, a = (i / 14) * Math.PI * 2 + Math.random() * 0.3; cctx.moveTo(x, y);
    for (let s = 0; s < 6; s++) { a += (Math.random() - 0.5) * 0.7; const l = 40 + Math.random() * 90; x += Math.cos(a) * l; y += Math.sin(a) * l; cctx.lineTo(x, y); }
  }
  for (let r = 40; r < 220; r += 55) { cctx.moveTo(cx + r, cy); cctx.arc(cx, cy, r, 0, 7); }
  cctx.stroke();
}
function crash() {
  state = 'crash'; crashT = 0; shake = 1; combo = 0;
  drawCrack(); crashSound();
  cam.vz = -speed * 0.5; cam.vy = 12; cam.spin = (Math.random() - 0.5) * 2.5;
}
function gameOver() {
  state = 'over'; overAt = now();
  const s = score();
  if (s > best) { best = s; localStorage.setItem('best', best); }
  elBest.textContent = 'Meilleur : ' + best;
  $('mt').innerHTML = `<h1>CRASH</h1><p>Score : ${s}</p><p>Meilleur : ${best}</p><p>Appuie sur ← ou → pour rejouer</p>`;
  elMsg.classList.remove('hide'); afterGame(s);
}
let popTimer = 0;
function pop(text) {
  elPop.textContent = text; elPop.className = 'on'; clearTimeout(popTimer);
  popTimer = setTimeout(() => (elPop.className = ''), 500);
}

// ---- monde ----
function stepWorld(dt, collide) {
  for (const b of bld) for (let i = 0; i < BN; i++) if (b.z[i] > pz + 40) { b.z[i] = pz - spawnD - Math.random() * 60; placeBuilding(b, i); }
  for (let i = 0; i < LAMPS; i++) if (lampZ[i] > pz + 25) { lampZ[i] -= LAMPS / 2 * LAMP_GAP; setLamp(i); }
  for (const o of objs) {
    const d = o.userData; if (!d.live) continue;
    o.position.z -= d.v * dt;
    const dz = o.position.z - pz;
    if (dz > 30 || dz < -spawnD - 120) { d.live = false; o.visible = false; continue; }
    if (!collide) continue;
    const dx = Math.abs(o.position.x - px);
    if (dx < d.hx + 0.85 && dz < d.hz + 1.5 && dz > -(d.hz + 2)) { crash(); return; }
    if (!d.passed && dz > d.hz + 2) { // dépassé
      d.passed = true;
      if (dx - d.hx - 0.85 < 1.0) {
        combo++; comboT = 2.5; const b = 25 * combo; bonus += b;
        pop(`DE JUSTESSE +${b}` + (combo > 1 ? `  x${combo}` : '')); blip(600 + combo * 80, 0.12);
      }
    }
  }
}

function syncGlow() { // feux arrière + reflets
  for (const o of objs) {
    const d = o.userData;
    for (let k = 0; k < 2; k++) {
      const g = d.glow[k];
      if (d.live && g) {
        place(glow, d.slot + k, o.position.x + g[0], g[1], o.position.z + g[2], d.gs, d.gs);
        M.set(d.gs * 0.8, 0, 0, o.position.x + g[0], 0, 1, 0, 0.04, 0, 0, 7, o.position.z + g[2] + 3.5, 0, 0, 0, 1); refl.setMatrixAt(d.slot + k, M);
      } else { glow.setMatrixAt(d.slot + k, ZERO); refl.setMatrixAt(d.slot + k, ZERO); }
    }
  }
  glow.instanceMatrix.needsUpdate = true; refl.instanceMatrix.needsUpdate = true;
}

function update(dt) {
  t += dt;
  // vitesse imposée par le score, qui monte tout seul
  const target = Math.min(MAX_SPEED, BASE_SPEED + RAMP * Math.sqrt(dist));
  speed += Math.sign(target - speed) * Math.min(Math.abs(target - speed), ACCEL * dt);
  spawnD = Math.max(230, speed * 3.2); // on voit toujours ~3 s devant

  const steer = keys.ArrowRight - keys.ArrowLeft;
  vx += (steer * 10 - vx) * Math.min(1, dt * 9);
  px += vx * dt;
  if (px > X_LIMIT) { px = X_LIMIT; vx = 0; shake = Math.max(shake, 0.2); }
  if (px < -X_LIMIT) { px = -X_LIMIT; vx = 0; shake = Math.max(shake, 0.2); }
  wheel.rotation.z = -vx * 0.09; cam.roll = -vx * 0.006;
  const wp = (t % 4) / 1.3; wiper.rotation.z = wp < 1 ? 0.1 + Math.sin(wp * Math.PI) * 2.7 : 0.1; // essuie-glace
  cam.y = 1.15 + Math.sin(t * speed * 0.9) * 0.012 * kSpeed();

  if ((comboT -= dt) <= 0) combo = 0;

  // trafic de plus en plus dense avec le score
  predict();
  const maxActive = Math.min(objs.length, 34 + Math.floor(score() / 8));
  let active = 0; for (const o of objs) if (o.userData.live) active++;
  for (let n = 0; n < 3 && active < maxActive; n++) if (spawn(spawnD - 90, spawnD - 10)) active++;

  // sous-pas : jamais plus de 2,5 m par pas, pour ne pas traverser un obstacle à haute vitesse
  const steps = Math.max(1, Math.ceil(speed * dt / 2.5)), h = dt / steps;
  for (let i = 0; i < steps && state === 'play'; i++) { pz -= speed * h; dist += speed * h * 0.1; stepWorld(h, true); }
  if (state !== 'play') return;
  if (ac) osc.frequency.value = Math.min(900, 45 + speed * 2.2);
  elScore.textContent = score();
  elSpeed.textContent = Math.round(speed * 3.6) + ' km/h';
}

function crashUpdate(dt) {
  crashT += dt;
  if (crashT > 0.12 && cock.visible) { cock.visible = false; rain.style.display = 'none'; cctx.clearRect(0, 0, crack.width, crack.height); } // éjection
  cam.vy -= 22 * dt; cam.y += cam.vy * dt; pz += cam.vz * dt; cam.vz *= 1 - Math.min(1, dt * 1.4);
  cam.pitch = Math.max(-0.6, 0.25 - crashT * 0.8);
  if (cam.y < 0.3) { cam.y = 0.3; cam.vy *= -0.3; cam.vz *= 0.6; }
  speed = Math.max(0, speed - 60 * dt);
  stepWorld(dt, false);
  elSpeed.textContent = Math.round(speed * 3.6) + ' km/h';
  if (crashT > 1.8) gameOver();
}

// ---- boucle ----
let lastT = now();
function frame() {
  requestAnimationFrame(frame);
  const tn = now(), dt = Math.min((tn - lastT) / 1000, 0.05); lastT = tn;

  if (state === 'play') update(dt);
  else if (state === 'crash') crashUpdate(dt);
  else if (state === 'ready') { speed = BASE_SPEED; pz -= speed * dt * 0.5; stepWorld(dt * 0.5, false); }

  camera.position.set(px, cam.y, pz);
  camera.rotation.set(cam.pitch, 0, cam.roll + (state === 'crash' ? cam.spin * crashT : 0), 'YXZ');
  if (shake > 0) {
    camera.position.x += (Math.random() - 0.5) * shake * 0.25; camera.position.y += (Math.random() - 0.5) * shake * 0.25;
    shake = Math.max(0, shake - dt * 2.5);
  }
  const k = kSpeed();
  const fov = 68 + k * 12; if (Math.abs(camera.fov - fov) > 0.05) { camera.fov = fov; camera.updateProjectionMatrix(); }

  // lignes de vitesse
  lineMat.opacity = 0.08 + 0.4 * k;
  const len = speed * 0.05;
  for (let i = 0; i < NL; i++) {
    if ((lineOff[i * 3 + 2] += speed * dt * (state === 'crash' ? 0 : 1)) > 2) resetLine(i, false);
    const x = px + lineOff[i * 3], y = lineOff[i * 3 + 1], z = pz + lineOff[i * 3 + 2];
    linePos.set([x, y, z, x, y, z - len], i * 6);
  }
  lineGeo.attributes.position.needsUpdate = true;
  for (let i = 0; i < NR; i++) {
    if ((rainOff[i * 3 + 1] -= 22 * dt) < 0) rainOff[i * 3 + 1] = 7;
    const x = px + rainOff[i * 3], y = rainOff[i * 3 + 1], z = pz + rainOff[i * 3 + 2];
    rainPos.set([x, y, z, x, y + 0.7, z - speed * 0.02], i * 6);
  }
  rainGeo.attributes.position.needsUpdate = true;

  // le décor suit le joueur (route infinie)
  road.position.set(0, 0.02, pz - ROAD_C); roadTex.offset.y = (-(pz - ROAD_C) / PERIOD) % 1;
  ground.position.set(0, -0.15, pz - 500);
  for (const r of rails) r.position.z = pz - ROAD_C;
  scene.fog.far = spawnD + 40; scene.fog.near = 18 + spawnD * 0.04;
  syncGlow();
  renderer.render(scene, camera);
}
initOnline();
frame();
