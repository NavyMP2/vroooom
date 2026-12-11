import {
  WebGLRenderer, Scene, PerspectiveCamera, Fog, Color, Group, Mesh, BoxGeometry, PlaneGeometry,
  TorusGeometry, SphereGeometry, CircleGeometry, MeshBasicMaterial, CanvasTexture, RepeatWrapping,
  SRGBColorSpace,
} from 'three';

// ---- constantes ----
const LANES = 4, LANE_W = 3.6, ROAD_HALF = LANES * LANE_W / 2; // 7.2
const X_LIMIT = ROAD_HALF - 1.1;
const POOL = 18, FAR = 260, SKY = 0x9a6247;
const BASE_SPEED = 24, MAX_SPEED = 78;

// ---- DOM ----
const $ = (id) => document.getElementById(id);
const elScore = $('score'), elSpeed = $('speed'), elBest = $('best'), elPop = $('pop'), elMsg = $('msg');
const crack = $('crack'), cctx = crack.getContext('2d');
let best = +localStorage.getItem('best') || 0;
elBest.textContent = 'Meilleur : ' + best;

// ---- rendu ----
const renderer = new WebGLRenderer({ canvas: $('c'), antialias: false, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
const scene = new Scene();
scene.background = new Color(SKY);
scene.fog = new Fog(SKY, 25, FAR);
const camera = new PerspectiveCamera(70, 1, 0.1, FAR + 40);
scene.add(camera);
function resize() {
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  crack.width = innerWidth; crack.height = innerHeight;
}
addEventListener('resize', resize); resize();

const mat = (c, o) => new MeshBasicMaterial({ color: c, ...o });
const tex = (w, h, draw) => {
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h);
  const t = new CanvasTexture(c); t.colorSpace = SRGBColorSpace; t.wrapS = t.wrapT = RepeatWrapping; return t;
};

// ---- route : un plan + texture qui défile ----
const PERIOD = 12, ROAD_LEN = 400;
const roadTex = tex(256, 256, (g, w, h) => {
  g.fillStyle = '#3a2f33'; g.fillRect(0, 0, w, h);
  g.fillStyle = '#d9d2c4';
  const px = (m) => (m + 8) / 16 * w; // chaussée 16 m sur 256 px
  for (let i = 1; i < LANES; i++) g.fillRect(px(-ROAD_HALF + i * LANE_W) - 2, 0, 4, h / 2);
  g.fillRect(px(-ROAD_HALF) - 3, 0, 6, h); g.fillRect(px(ROAD_HALF) - 3, 0, 6, h);
});
roadTex.repeat.set(1, ROAD_LEN / PERIOD);
const road = new Mesh(new PlaneGeometry(16, ROAD_LEN), new MeshBasicMaterial({ map: roadTex }));
road.rotation.x = -Math.PI / 2; scene.add(road);

// glissières turquoise de chaque côté (suivent le joueur)
const rails = [-1, 1].map((s) => {
  const m = new Mesh(new BoxGeometry(0.6, 1.4, ROAD_LEN), mat(0x2f6b69));
  m.position.set(s * (ROAD_HALF + 1.2), 0.7, 0); scene.add(m); return m;
});

// soleil bas, collé à la caméra
const sun = new Mesh(new CircleGeometry(30, 24), mat(0xffc98a, { fog: false }));
camera.add(sun); sun.position.set(40, 45, -FAR);

// ---- immeubles : pool recyclé ----
const winTex = tex(64, 128, (g, w, h) => {
  g.fillStyle = '#2b2430'; g.fillRect(0, 0, w, h);
  for (let y = 4; y < h; y += 10) for (let x = 4; x < w; x += 10) {
    g.fillStyle = Math.random() < 0.45 ? '#ffd88a' : '#1e1a24'; g.fillRect(x, y, 5, 6);
  }
});
const bGeo = new BoxGeometry(1, 1, 1), bMat = mat(0xffffff, { map: winTex });
const buildings = [];
function placeBuilding(b, z) {
  const side = Math.random() < 0.5 ? -1 : 1;
  const w = 12 + Math.random() * 18, h = 30 + Math.random() * 90;
  b.scale.set(w, h, 12 + Math.random() * 14);
  b.position.set(side * (ROAD_HALF + 12 + Math.random() * 50 + w / 2), h / 2, z);
}
for (let i = 0; i < 70; i++) {
  const b = new Mesh(bGeo, bMat); placeBuilding(b, -Math.random() * FAR * 1.1); scene.add(b); buildings.push(b);
}

// ---- voitures de trafic (vues de dos) ----
const carGeo = new BoxGeometry(1.8, 0.7, 4.2), cabGeo = new BoxGeometry(1.5, 0.6, 2), lightGeo = new BoxGeometry(0.4, 0.2, 0.1);
const lightMat = mat(0xff2a1a);
const COLORS = [0xb8b2a6, 0x2d4a63, 0x8b2f2f, 0xd8c35a, 0x3f5b45, 0xe9e4da, 0x5a4a6a];
const cabMats = COLORS.map((c) => mat(new Color(c).multiplyScalar(0.55)));
const bodyMats = COLORS.map((c) => mat(c));
const cars = [];
for (let i = 0; i < POOL; i++) {
  const g = new Group();
  const k = i % COLORS.length;
  const body = new Mesh(carGeo, bodyMats[k]); body.position.y = 0.55;
  const cab = new Mesh(cabGeo, cabMats[k]); cab.position.set(0, 1.2, 0.2);
  const l1 = new Mesh(lightGeo, lightMat), l2 = new Mesh(lightGeo, lightMat);
  l1.position.set(-0.6, 0.7, 2.1); l2.position.set(0.6, 0.7, 2.1);
  g.add(body, cab, l1, l2); g.visible = false; g.userData = { v: 0, passed: true, live: false };
  scene.add(g); cars.push(g);
}

// ---- cockpit (enfant de la caméra) ----
const cock = new Group(); camera.add(cock);
const dark = mat(0x2a1c1a), skin = mat(0xc89478);
const dash = new Mesh(new BoxGeometry(2.4, 0.5, 1.2), dark); dash.position.set(0, -0.98, -1.0);
const pillarL = new Mesh(new BoxGeometry(0.16, 1.6, 0.16), dark); pillarL.position.set(-1.25, 0.2, -1.0); pillarL.rotation.z = -0.3;
const pillarR = pillarL.clone(); pillarR.position.x = 1.25; pillarR.rotation.z = 0.28;
const roof = new Mesh(new BoxGeometry(2.6, 0.4, 1.2), dark); roof.position.set(0, 1.05, -0.9);
const mirror = new Mesh(new BoxGeometry(0.5, 0.14, 0.05), dark); mirror.position.set(0, 0.62, -0.7);
const wheel = new Group(); wheel.position.set(-0.35, -0.5, -0.85); wheel.rotation.x = -0.9;
wheel.add(new Mesh(new TorusGeometry(0.2, 0.025, 6, 20), dark));
const h1 = new Mesh(new SphereGeometry(0.04, 6, 4), skin), h2 = h1.clone();
h1.position.set(-0.2, 0, 0); h2.position.set(0.2, 0, 0); wheel.add(h1, h2);
cock.add(dash, pillarL, pillarR, roof, mirror, wheel);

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

// ---- clavier : flèches uniquement ----
const now = () => performance.now();
const keys = { ArrowUp: 0, ArrowDown: 0, ArrowLeft: 0, ArrowRight: 0 };
let state = 'ready', overAt = 0;
addEventListener('keydown', (e) => {
  if (!(e.key in keys)) return;
  e.preventDefault(); keys[e.key] = 1; audioStart();
  if (e.key === 'ArrowUp' && (state === 'ready' || (state === 'over' && now() - overAt > 600))) start();
});
addEventListener('keyup', (e) => { if (e.key in keys) keys[e.key] = 0; });
addEventListener('blur', () => { for (const k in keys) keys[k] = 0; });

// ---- état du jeu ----
let px = 0, pz = 0, vx = 0, speed = BASE_SPEED, t = 0, dist = 0, bonus = 0, combo = 0, comboT = 0;
let cam = { y: 1.15, vy: 0, vz: 0, pitch: 0, roll: 0, spin: 0 }, shake = 0, crashT = 0;

function canSpawn(x, z) {
  let n = 0;
  for (const c of cars) if (c.userData.live && Math.abs(c.position.z - z) < 22) {
    if (Math.abs(c.position.x - x) < 2.4) return false;
    n++;
  }
  return n < LANES - 1; // jamais toutes les voies bloquées
}
function spawn(c, zMin, zMax) {
  for (let tries = 0; tries < 4; tries++) {
    const x = (Math.floor(Math.random() * LANES) - (LANES - 1) / 2) * LANE_W;
    const z = pz - zMin - Math.random() * (zMax - zMin);
    if (!canSpawn(x, z)) continue;
    c.position.set(x, 0, z); c.visible = true;
    Object.assign(c.userData, { live: true, passed: false, v: 11 + Math.random() * 12 });
    return true;
  }
  return false;
}
function resetCars() {
  for (const c of cars) { c.userData.live = false; c.visible = false; }
  for (let i = 0; i < 6; i++) spawn(cars[i], 60, FAR - 20);
}
resetCars();

function start() {
  px = 0; pz = 0; vx = 0; speed = BASE_SPEED; t = 0; dist = 0; bonus = 0; combo = 0;
  cam = { y: 1.15, vy: 0, vz: 0, pitch: 0, roll: 0, spin: 0 }; shake = 0;
  cock.visible = true; cctx.clearRect(0, 0, crack.width, crack.height);
  resetCars(); state = 'play'; elMsg.classList.add('hide'); elPop.className = '';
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
  cam.vz = -speed * 0.9; cam.vy = 9; cam.spin = (Math.random() - 0.5) * 8;
}
function gameOver() {
  state = 'over'; overAt = now();
  const s = Math.floor(dist + bonus);
  if (s > best) { best = s; localStorage.setItem('best', best); }
  elBest.textContent = 'Meilleur : ' + best;
  elMsg.innerHTML = `<h1>CRASH</h1><p>Score : ${s}</p><p>Meilleur : ${best}</p><p>Appuie sur ↑ pour rejouer</p>`;
  elMsg.classList.remove('hide');
}

let popTimer = 0;
function pop(text) {
  elPop.textContent = text; elPop.className = 'on'; clearTimeout(popTimer);
  popTimer = setTimeout(() => (elPop.className = ''), 500);
}

// ---- boucle ----
let last = now();
function frame() {
  requestAnimationFrame(frame);
  const tn = now(), dt = Math.min((tn - last) / 1000, 0.05); last = tn;

  if (state === 'play') update(dt);
  else if (state === 'crash') crashUpdate(dt);
  else if (state === 'ready') { pz -= BASE_SPEED * dt * 0.5; stepWorld(dt * 0.5, false); }

  camera.position.set(px, cam.y, pz);
  camera.rotation.set(cam.pitch, 0, cam.roll + (state === 'crash' ? cam.spin * crashT : 0), 'YXZ');
  if (shake > 0) {
    camera.position.x += (Math.random() - 0.5) * shake * 0.25; camera.position.y += (Math.random() - 0.5) * shake * 0.25;
    shake = Math.max(0, shake - dt * 2.5);
  }
  const fov = 68 + ((speed - BASE_SPEED) / (MAX_SPEED - BASE_SPEED)) * 22; // la vitesse "se voit"
  if (Math.abs(camera.fov - fov) > 0.05) { camera.fov = fov; camera.updateProjectionMatrix(); }

  // le décor suit le joueur (route infinie)
  road.position.set(0, 0.01, pz - 150); roadTex.offset.y = (-(pz - 150) / PERIOD) % 1;
  for (const r of rails) r.position.z = pz - 150;
  renderer.render(scene, camera);
}

function stepWorld(dt, collide) {
  for (const b of buildings) if (b.position.z > pz + 30) placeBuilding(b, pz - FAR - Math.random() * 60);
  for (const c of cars) {
    const d = c.userData; if (!d.live) continue;
    c.position.z -= d.v * dt;
    const dz = c.position.z - pz;
    if (dz > 30 || dz < -FAR - 40) { d.live = false; c.visible = false; continue; }
    if (!collide) continue;
    const dx = Math.abs(c.position.x - px);
    if (dx < 1.75 && Math.abs(dz) < 3.8) { crash(); return; }
    if (!d.passed && dz > 2.2) { // dépassé
      d.passed = true;
      if (dx < 2.9) {
        combo++; comboT = 2.5; const b = 25 * combo; bonus += b;
        pop(`DE JUSTESSE +${b}` + (combo > 1 ? `  x${combo}` : '')); blip(600 + combo * 80, 0.12);
      }
    }
  }
}

function update(dt) {
  t += dt;
  // vitesse de croisière qui monte avec le temps, ↑ / ↓ modulent
  const cruise = Math.min(MAX_SPEED, BASE_SPEED + t * 0.55);
  const target = Math.max(14, Math.min(MAX_SPEED + 10, cruise + keys.ArrowUp * 12 - keys.ArrowDown * 14));
  speed += Math.sign(target - speed) * Math.min(Math.abs(target - speed), 22 * dt);

  const steer = keys.ArrowRight - keys.ArrowLeft;
  vx += (steer * 10 - vx) * Math.min(1, dt * 9);
  px += vx * dt;
  if (px > X_LIMIT) { px = X_LIMIT; vx = 0; shake = Math.max(shake, 0.2); }
  if (px < -X_LIMIT) { px = -X_LIMIT; vx = 0; shake = Math.max(shake, 0.2); }
  wheel.rotation.z = -vx * 0.09; cam.roll = -vx * 0.006;

  pz -= speed * dt; dist += speed * dt * 0.1;
  if ((comboT -= dt) <= 0) combo = 0;

  // trafic de plus en plus dense
  const maxActive = Math.min(POOL, 7 + Math.floor(t / 7));
  let active = 0; for (const c of cars) if (c.userData.live) active++;
  if (active < maxActive) for (const c of cars) if (!c.userData.live) { spawn(c, FAR - 70, FAR - 10); break; }

  stepWorld(dt, true);
  if (state !== 'play') return;

  if (ac) osc.frequency.value = 45 + speed * 2.2;
  elScore.textContent = Math.floor(dist + bonus);
  elSpeed.textContent = Math.round(speed * 3.6) + ' km/h';
}

function crashUpdate(dt) {
  crashT += dt;
  if (crashT > 0.12 && cock.visible) { cock.visible = false; cctx.clearRect(0, 0, crack.width, crack.height); } // éjection
  cam.vy -= 22 * dt; cam.y += cam.vy * dt; pz += cam.vz * dt; cam.vz *= 1 - Math.min(1, dt * 0.9);
  cam.pitch = Math.max(-1.2, cam.pitch - dt * 1.2);
  if (cam.y < 0.3) { cam.y = 0.3; cam.vy *= -0.3; cam.vz *= 0.6; }
  speed = Math.max(0, speed - 60 * dt);
  stepWorld(dt, false);
  elSpeed.textContent = Math.round(speed * 3.6) + ' km/h';
  if (crashT > 1.8) gameOver();
}

frame();
