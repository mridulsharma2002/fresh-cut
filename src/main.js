import * as THREE from 'three';
import { loadLandmarker, detect, canonicalize } from './face.js';
import { HeadScene } from './head.js';
import { STYLES, COLORS } from './hair.js';
import { parseCut } from './parse.js';
import { FaceScanner } from './scan.js';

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
  scanner = new FaceScanner();
  $('btnCapture').disabled = true;
  const ov = $('overlay'), ctx = ov.getContext('2d');
  const loop = (now) => {
    scanLoop = requestAnimationFrame(loop);
    if (!window.__freshcut.manual) scanTick(now);
  };
  scanTick = (now) => {
    const w = video.videoWidth, h = video.videoHeight;
    if (!w) return;
    if (ov.width !== w) { ov.width = w; ov.height = h; }
    const r = detect(video, now);
    if (!r) { drawRing(ctx, w, h, scanner.ring, null); $('scanHint').textContent = 'Put your face in the circle'; return; }
    const st = scanner.feed(r.lm, video, now);
    drawRing(ctx, w, h, st.ring, r.lm, st);
    $('scanHint').textContent = st.hint;
    $('btnCapture').disabled = st.phase === 'center';
    $('btnCapture').textContent = st.phase === 'center' ? 'Look straight to start' : `Done (${Math.round(st.filled * 100)}%)`;
    if (st.done) finishScan();
  };
  scanLoop = requestAnimationFrame(loop);
}
let scanTick = () => {};
let scanner = null;

// Face ID style ring: ticks around a circle fill in as your nose sweeps past them.
function drawRing(ctx, w, h, ring, lm, st) {
  ctx.clearRect(0, 0, w, h);
  // the video is shown with object-fit: cover in a 3:4 box; work in that visible box
  const vis = Math.min(w, (h * 3) / 4);
  const cx = w / 2, cy = h / 2, R = vis * 0.4;
  ctx.fillStyle = 'rgba(243,239,232,0.78)';
  ctx.beginPath(); ctx.rect(0, 0, w, h); ctx.arc(cx, cy, R * 0.9, 0, Math.PI * 2, true); ctx.fill();
  if (lm) {
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    for (let i = 0; i < 468; i += 2) ctx.fillRect(lm[i].x * w - 1, lm[i].y * h - 1, 2, 2);
  }
  const n = ring.length;
  for (let k = 0; k < n; k++) {
    const a = (k / n) * Math.PI * 2;
    const v = ring[k];
    const len = R * (0.07 + 0.09 * v);
    // ring angle is in image space with y up; canvas y is down
    const x = Math.cos(a), y = -Math.sin(a);
    ctx.strokeStyle = v > 0.8 ? '#1fbf5b' : `rgba(20,20,20,${0.18 + 0.4 * v})`;
    ctx.lineWidth = R * 0.028;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(cx + x * R, cy + y * R);
    ctx.lineTo(cx + x * (R + len), cy + y * (R + len));
    ctx.stroke();
  }
  if (st && st.phase === 'circle' && st.mag > 6) {
    // a dot showing where you're pointing right now
    const x = Math.cos(st.angle), y = -Math.sin(st.angle);
    const m = Math.min(1, st.mag / 30);
    ctx.fillStyle = '#ff5a36';
    ctx.beginPath(); ctx.arc(cx + x * R * 0.82 * m, cy + y * R * 0.82 * m, R * 0.035, 0, Math.PI * 2); ctx.fill();
  }
}

function finishScan() {
  cancelAnimationFrame(scanLoop);
  if (!scanner || !scanner.views[0]) { startScan(); return; }
  $('scanHint').textContent = 'Building your 3D face...';
  setTimeout(() => {
    const f = scanner.fuse();
    enterStudio({ image: f.atlas, uv: f.uv, C: f.C, skin: f.skin, views: f.views });
  }, 30);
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
  if (style.group) showGroup(style.group); else if (key !== 'custom') showGroup('short');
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
    b.className = 'chip'; b.textContent = st.name; b.dataset.key = key; b.dataset.group = st.group || 'short';
    b.hidden = b.dataset.group !== 'short';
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

function showGroup(g) {
  for (const t of document.querySelectorAll('.tab')) t.classList.toggle('on', t.dataset.group === g);
  for (const b of $('styles').children) b.hidden = b.dataset.group !== g;
}
for (const t of document.querySelectorAll('.tab')) t.onclick = () => showGroup(t.dataset.group);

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
$('btnCapture').onclick = () => finishScan();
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
