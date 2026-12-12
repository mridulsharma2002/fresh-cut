import * as THREE from 'three';
import { loadLandmarker, detect, canonicalize } from './face.js';
import { HeadScene } from './head.js';
import { STYLES, COLORS } from './hair.js';
import { parseCut } from './parse.js';

const $ = (id) => document.getElementById(id);
const screens = ['intro', 'scan', 'studio'];
function show(id) { for (const s of screens) $(s).classList.toggle('on', s === id); }
function status(t) { $('status').textContent = t || ''; $('status').classList.toggle('on', !!t); }

let stream = null;
let head = null;
let mirror = false;
let spin = false;
let current = { key: 'fade', style: STYLES.fade, color: COLORS.black };
const video = $('video');

// ---------- camera ----------
async function startCamera() {
  if (stream) return stream;
  stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 960 } }, audio: false,
  });
  video.srcObject = stream;
  $('pip').srcObject = stream;
  await video.play();
  $('pip').play().catch(() => {});
  return stream;
}
function stopCamera() {
  if (!stream) return;
  for (const t of stream.getTracks()) t.stop();
  stream = null;
}

// ---------- scan ----------
let scanLoop = 0;
async function startScan() {
  show('scan');
  $('btnCapture').disabled = true;
  try {
    $('scanHint').textContent = 'Starting camera...';
    await startCamera();
    await loadLandmarker((t) => ($('scanHint').textContent = t));
  } catch (e) {
    console.error(e);
    $('scanHint').textContent = 'Camera or model unavailable: ' + (e.message || e) + '. Try the mannequin instead.';
    return;
  }
  $('btnCapture').disabled = false;
  const ov = $('overlay'), ctx = ov.getContext('2d');
  let steady = 0, last = performance.now();
  const ring = $('ringFill');
  const loop = (now) => {
    scanLoop = requestAnimationFrame(loop);
    if (!window.__freshcut.manual) scanTick(now);
  };
  scanTick = (now) => {
    const dt = Math.min(0.1, (now - last) / 1000); last = now;
    const w = video.videoWidth, h = video.videoHeight;
    if (!w) return;
    if (ov.width !== w) { ov.width = w; ov.height = h; }
    ctx.clearRect(0, 0, w, h);
    const r = detect(video, now);
    if (!r) { $('scanHint').textContent = 'Find your face in the frame'; steady = 0; ring.style.strokeDashoffset = 289; return; }
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    for (let i = 0; i < 468; i++) ctx.fillRect(r.lm[i].x * w - 1.5, r.lm[i].y * h - 1.5, 3, 3);
    const { T } = canonicalize(r.lm, w, h);
    // how frontal: angle between camera forward and face forward
    const fz = T.R[8];
    const yaw = Math.atan2(T.R[6], T.R[8]) * 57.3, pitch = Math.atan2(T.R[7], T.R[8]) * 57.3;
    const frontal = fz > 0.96;
    $('scanHint').textContent = frontal ? 'Hold still...' : `Look straight at the camera (${Math.abs(yaw).toFixed(0)}° / ${Math.abs(pitch).toFixed(0)}°)`;
    steady = frontal ? steady + dt : Math.max(0, steady - dt * 2);
    ring.style.strokeDashoffset = 289 * (1 - Math.min(1, steady / 1.2));
    if (steady > 1.2) capture(r.lm);
  };
  scanLoop = requestAnimationFrame(loop);
}
let scanTick = () => {};

function capture(lmGiven) {
  cancelAnimationFrame(scanLoop);
  const w = video.videoWidth, h = video.videoHeight;
  const lm = lmGiven || detect(video, performance.now())?.lm;
  if (!lm) { startScan(); return; }
  const img = document.createElement('canvas');
  img.width = w; img.height = h;
  const g = img.getContext('2d', { willReadFrequently: true });
  g.drawImage(video, 0, 0, w, h);
  const uv = new Float32Array(468 * 2);
  for (let i = 0; i < 468; i++) { uv[i * 2] = lm[i].x; uv[i * 2 + 1] = 1 - lm[i].y; }
  const { C } = canonicalize(lm, w, h);
  const skin = sampleSkin(g, lm, w, h);
  enterStudio({ image: img, uv, C, skin });
}

function sampleSkin(g, lm, w, h) {
  const ids = [151, 9, 108, 337, 50, 280, 205, 425];
  const vals = [];
  for (const i of ids) {
    const x = Math.round(lm[i].x * w), y = Math.round(lm[i].y * h);
    const d = g.getImageData(Math.max(0, x - 3), Math.max(0, y - 3), 7, 7).data;
    for (let k = 0; k < d.length; k += 4) vals.push([d[k], d[k + 1], d[k + 2]]);
  }
  vals.sort((a, b) => a[0] + a[1] + a[2] - (b[0] + b[1] + b[2]));
  const mid = vals.slice(Math.floor(vals.length * 0.3), Math.floor(vals.length * 0.7));
  const avg = [0, 1, 2].map((c) => mid.reduce((s, v) => s + v[c], 0) / mid.length / 255);
  return new THREE.Color().setRGB(avg[0], avg[1], avg[2], THREE.SRGBColorSpace);
}

// ---------- studio ----------
function ensureHead() {
  if (head) return head;
  head = new HeadScene($('three'));
  window.addEventListener('resize', () => head.resize());
  let last = performance.now(), frames = 0, acc = 0;
  const loop = (now) => {
    requestAnimationFrame(loop);
    if (window.__freshcut.manual) return;
    frames++; acc += now - last; last = now;
    if (acc > 500) { $('fps').textContent = Math.round((frames * 1000) / acc); frames = 0; acc = 0; }
    if (mirror && stream) {
      const r = detect(video, now);
      if (r) {
        const { C, T } = canonicalize(r.lm, video.videoWidth, video.videoHeight);
        // R maps camera -> canonical, so the head's rotation is R^T.
        const R = T.R;
        const m = new THREE.Matrix4().set(R[0], R[3], R[6], 0, R[1], R[4], R[7], 0, R[2], R[5], R[8], 0, 0, 0, 0, 1);
        const q = new THREE.Quaternion().setFromRotationMatrix(m);
        // mirror the motion so it moves like a mirror
        q.set(q.x, -q.y, -q.z, q.w);
        head.setPose(q);
        head.setFaceShape(C);
      }
    } else if (spin) {
      const t = now / 1000;
      head.setPose(new THREE.Quaternion().setFromEuler(new THREE.Euler(0.05 * Math.sin(t * 1.3), Math.sin(t * 0.9) * 0.75, 0)));
    } else {
      head.setPose(new THREE.Quaternion());
    }
    head.render();
  };
  requestAnimationFrame(loop);
  head.resize();
  return head;
}

function enterStudio(scan) {
  show('studio');
  const h = ensureHead();
  h.resize();
  if (scan) h.setScan(scan); else h.setMannequin();
  applyStyle(current.key, STYLES[current.key], current.color);
  setMirror(!!scan && !!stream);
}

function applyStyle(key, style, color) {
  current = { key, style, color: color || current.color };
  head.setStyle(style, current.color);
  for (const b of $('styles').children) b.classList.toggle('on', b.dataset.key === key);
  for (const b of $('colors').children) b.classList.toggle('on', b.dataset.hex === current.color);
}

function setMirror(on) {
  mirror = on && !!stream;
  $('btnMirror').classList.toggle('on', mirror);
  $('pip').classList.toggle('on', mirror);
  if (mirror) { spin = false; $('btnSpin').classList.remove('on'); }
}

function buildPickers() {
  for (const [key, st] of Object.entries(STYLES)) {
    const b = document.createElement('button');
    b.className = 'chip'; b.textContent = st.name; b.dataset.key = key;
    b.onclick = () => { $('ticket').textContent = ''; applyStyle(key, STYLES[key]); };
    $('styles').appendChild(b);
  }
  for (const [name, hex] of Object.entries(COLORS)) {
    const b = document.createElement('button');
    b.className = 'dot'; b.title = name; b.style.background = hex; b.dataset.hex = hex;
    b.onclick = () => applyStyle(current.key, current.style, hex);
    $('colors').appendChild(b);
  }
}

// Barber card: front, side and back on one image to show your barber.
function barberCard() {
  const h = head;
  const W = 1080, H = 1350;
  const out = document.createElement('canvas');
  out.width = W; out.height = H;
  const g = out.getContext('2d');
  g.fillStyle = '#f3efe8'; g.fillRect(0, 0, W, H);
  const r = h.renderer;
  const prevSize = new THREE.Vector2(); r.getSize(prevSize);
  const prevPR = r.getPixelRatio();
  const camPos = h.camera.position.clone(), aspect = h.camera.aspect;
  const savedQ = h.headQ.clone();
  h.headQ.identity();
  r.setPixelRatio(1); r.setSize(540, 640, false);
  h.camera.aspect = 540 / 640; h.camera.updateProjectionMatrix();
  const views = [['Front', 0], ['Side', Math.PI / 2], ['Back', Math.PI], ['Other side', -Math.PI / 2]];
  views.forEach(([label, a], i) => {
    h.camera.position.set(Math.sin(a) * 92, 6, -3 + Math.cos(a) * 92);
    h.camera.lookAt(0, 1, -3);
    h.root.quaternion.identity();
    r.render(h.scene, h.camera);
    const x = (i % 2) * 540, y = 140 + Math.floor(i / 2) * 600;
    g.drawImage(r.domElement, 0, 0, 540, 640, x, y - 20, 540, 640);
    g.fillStyle = '#1a1a1a'; g.font = '700 30px system-ui, sans-serif';
    g.fillText(label, x + 34, y + 30);
  });
  g.fillStyle = '#111'; g.font = '800 58px system-ui, sans-serif';
  g.fillText(current.style.name, 40, 86);
  g.font = '500 26px system-ui, sans-serif'; g.fillStyle = '#555';
  const d = current.style;
  g.fillText(`Top ${d.top.toFixed(1)} cm · Sides ${d.side.toFixed(1)} cm · Back ${d.back.toFixed(1)} cm${d.fade ? ' · faded' : ''}`, 40, 124);
  g.fillText('Made on-device with Fresh Cut · cut.mridulmerges.ca', 40, H - 30);
  r.setPixelRatio(prevPR); r.setSize(prevSize.x, prevSize.y, false);
  h.camera.position.copy(camPos); h.camera.aspect = aspect; h.camera.updateProjectionMatrix();
  h.controls.update();
  h.headQ.copy(savedQ);
  const url = out.toDataURL('image/png');
  $('cardImg').src = url; $('cardSave').href = url;
  $('cardView').hidden = false;
}

// ---------- wire up ----------
buildPickers();
$('btnScan').onclick = () => startScan();
$('btnMannequin').onclick = () => enterStudio(null);
$('btnCapture').onclick = () => capture();
$('btnRescan').onclick = () => { setMirror(false); startScan(); };
$('btnMirror').onclick = async () => {
  if (!stream) { try { await startCamera(); await loadLandmarker(status); status(''); } catch { status('Camera unavailable'); return; } }
  setMirror(!mirror);
};
$('btnSpin').onclick = () => { spin = !spin; if (spin) setMirror(false); $('btnSpin').classList.toggle('on', spin); };
$('btnCard').onclick = () => barberCard();
$('cardClose').onclick = () => ($('cardView').hidden = true);
$('describe').onsubmit = (e) => {
  e.preventDefault();
  const text = $('cutText').value.trim();
  if (!text) return;
  const { style, color, notes } = parseCut(text);
  $('ticket').innerHTML = notes.map((n) => `<span>${n}</span>`).join('');
  applyStyle('custom', style, color);
  $('cutText').blur();
};
document.addEventListener('visibilitychange', () => { if (document.hidden) { setMirror(false); stopCamera(); } });

// test hooks (used by the automated demo recorder)
window.__freshcut = { startScan, enterStudio, applyStyle, parseCut, STYLES, COLORS, setMirror, get head() { return head; }, setSpin: (v) => { spin = v; },
  manual: false,
  scanTick: (now) => scanTick(now),
  frame(yaw, pitch = 0) { head.setPose(new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, yaw, 0))); head.headQ.setFromEuler(new THREE.Euler(pitch, yaw, 0)); head.render(); } };
