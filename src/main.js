import * as THREE from 'three';
import { loadLandmarker, detect, canonicalize, preloadParts } from './face.js';
import { HeadScene } from './head.js';
import { STYLES, COLORS } from './hair.js';
import { parseCut } from './parse.js';
import { FaceScanner, STEPS } from './scan.js';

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
    preloadParts(); // the hair / skin / room model loads while you look around
  } catch (e) {
    console.error(e);
    $('scanHint').textContent = 'Camera or model unavailable: ' + (e.message || e) + '. Try the mannequin instead.';
    return;
  }
  scanner = new FaceScanner({ reach: window.__freshcut?.reach || 1 });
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
    if (!r) { drawGuide(ctx, w, h, null, null, now); $('scanHint').textContent = 'Fit your head and shoulders in the frame'; return; }
    const st = scanner.feed(r.lm, r.blend, video, now);
    drawGuide(ctx, w, h, r.lm, st, now);
    $('scanHint').textContent = st.hint;
    $('btnCapture').disabled = st.step === 0;
    $('btnCapture').textContent = st.step === 0 ? 'Hold still for the front photo' : `Finish now (${st.views} of 5)`;
    $('btnSkip').hidden = !st.canSkip;
    renderSteps(st);
    if (st.done) finishScan();
  };
  scanLoop = requestAnimationFrame(loop);
}
let scanTick = () => {};
let scanner = null;

function renderSteps(st) {
  const el = $('steps');
  if (!el.children.length) for (const s of STEPS) { const d = document.createElement('span'); d.textContent = s.id; el.appendChild(d); }
  [...el.children].forEach((d, i) => { d.className = i < st.step ? 'done' : i === st.step ? 'now' : ''; });
}

// Guide: an arc on the side you should turn toward, filling as you turn, with a
// pulsing arrow. Drawn in camera-image space; the canvas is mirrored on screen.
function drawGuide(ctx, w, h, lm, st, now) {
  ctx.clearRect(0, 0, w, h);
  const vis = Math.min(w, (h * 3) / 4);
  const cx = w / 2, cy = h * 0.42, R = vis * 0.36;
  if (lm) {
    ctx.fillStyle = 'rgba(255,255,255,0.5)';
    for (let i = 0; i < 468; i += 2) ctx.fillRect(lm[i].x * w - 1, lm[i].y * h - 1, 2, 2);
  }
  if (!st) return;
  // where each direction lives in image space: user's left = image right
  const dirs = { left: 0, up: Math.PI / 2, right: Math.PI, down: -Math.PI / 2 };
  STEPS.forEach((s, i) => {
    if (s.id === 'front') return;
    const a = dirs[s.id], p = st.progress[i];
    ctx.lineCap = 'round';
    ctx.lineWidth = R * 0.07;
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.beginPath(); ctx.arc(cx, cy, R, -a - 0.55, -a + 0.55); ctx.stroke();
    if (p > 0) {
      ctx.strokeStyle = p >= 1 ? '#1fbf5b' : '#ff5a36';
      ctx.beginPath(); ctx.arc(cx, cy, R, -a - 0.55, -a - 0.55 + 1.1 * p); ctx.stroke();
    }
    if (i === st.step) {
      const pulse = 0.5 + 0.5 * Math.sin(now / 180);
      const ex = cx + Math.cos(a) * (R * (1.18 + 0.06 * pulse)), ey = cy - Math.sin(a) * (R * (1.18 + 0.06 * pulse));
      ctx.save(); ctx.translate(ex, ey); ctx.rotate(-a);
      ctx.fillStyle = '#ff5a36';
      ctx.beginPath(); ctx.moveTo(R * 0.12, 0); ctx.lineTo(-R * 0.05, -R * 0.1); ctx.lineTo(-R * 0.05, R * 0.1); ctx.closePath(); ctx.fill();
      ctx.restore();
    }
  });
  if (st.step === 0) {
    ctx.strokeStyle = '#ff5a36'; ctx.lineWidth = R * 0.05;
    ctx.beginPath(); ctx.arc(cx, cy, R, -Math.PI / 2, -Math.PI / 2 + st.progress[0] * Math.PI * 2); ctx.stroke();
  }
}

async function finishScan() {
  cancelAnimationFrame(scanLoop);
  if (!scanner || !scanner.views.front) { startScan(); return; }
  scanner.finish();
  $('btnSkip').hidden = true;
  $('scanHint').textContent = 'Building your 3D head...';
  $('btnCapture').disabled = true;
  await new Promise((r) => setTimeout(r, 30));
  const f = await scanner.fuse();
  window.__freshcut.lastScan = f;
  enterStudio({ image: f.atlas, uv: f.uv, C: f.C, skin: f.skin, views: f.views, front: f.front, mask: f.mask, shirt: f.shirt, all: f.all });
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
        // a face is only tracked up to ~60 degrees of turn: anything past that is a
        // bad fit (it can flip the head to face away), so clamp it
        const e = new THREE.Euler().setFromQuaternion(q, 'YXZ');
        const cl = (v, m) => Math.max(-m, Math.min(m, v));
        const bad = Math.abs(e.y) > 1.6 || Math.abs(e.x) > 1.6; // a flip: keep the last good pose
        e.set(cl(e.x, 0.6), cl(e.y, 1.0), cl(e.z, 0.5), 'YXZ');
        q.setFromEuler(e);
        if (!bad) head.setPose(q);
        head.setFaceShape(C);
      }
    } else if (spin) {
      const t = now / 1000;
      head.setPose(new THREE.Quaternion().setFromEuler(new THREE.Euler(0.05 * Math.sin(t * 1.3), Math.sin(t * 0.9) * (head.bust ? 0.6 : 0.75), 0)));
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
  if (scan) { h.setScan(scan); h.setBody(scan.front, scan.mask, scan.shirt); } else { h.setMannequin(); h.setBody(null); }
  applyStyle(current.key, current.style || STYLES[current.key], current.color);
  setMirror(!!scan); // after a scan your head follows you right away
  refreshGallery();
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
    b.className = 'look'; b.dataset.key = key; b.dataset.group = st.group || 'short';
    b.innerHTML = `<i></i><span>${st.name}</span>`;
    b.hidden = b.dataset.group !== 'short';
    b.onclick = () => { $('ticket').textContent = ''; applyStyle(key, STYLES[key]); };
    $('styles').appendChild(b);
  }
  for (const [name, hex] of Object.entries(COLORS)) {
    const b = document.createElement('button');
    b.className = 'dot'; b.title = name; b.style.background = hex; b.dataset.hex = hex;
    b.onclick = () => { applyStyle(current.key, current.style, hex); refreshGallery(); };
    $('colors').appendChild(b);
  }
}

// Every style rendered on your own head, a few per frame so the page stays smooth.
let galleryJob = 0;
function refreshGallery() {
  const job = ++galleryJob;
  const items = [...$('styles').children];
  // visible group first
  items.sort((a, b) => (a.hidden ? 1 : 0) - (b.hidden ? 1 : 0));
  let i = 0;
  const next = () => {
    if (job !== galleryJob || !head) return;
    if (i >= items.length) return;
    const b = items[i++];
    const url = head.thumb(STYLES[b.dataset.key], current.color);
    b.querySelector('i').style.backgroundImage = `url(${url})`;
    setTimeout(next, 16);
  };
  setTimeout(next, 60);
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
$('btnSkip').onclick = () => { scanner?.skip(); };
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
  probe(now) {
    const r = detect(video, now);
    if (!r) return null;
    const { T } = canonicalize(r.lm, video.videoWidth, video.videoHeight);
    const f = [T.R[6], T.R[7], T.R[8]];
    const b = (n) => r.blend?.find((c) => c.categoryName === n)?.score ?? 0;
    return { yaw: Math.atan2(f[0], f[2]) * 57.3, pitch: Math.atan2(f[1], f[2]) * 57.3, blink: Math.max(b('eyeBlinkLeft'), b('eyeBlinkRight')), jaw: b('jawOpen') };
  },
  scanTick: (now) => scanTick(now),
  frame(yaw, pitch = 0) { head.setPose(new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, yaw, 0))); head.headQ.setFromEuler(new THREE.Euler(pitch, yaw, 0)); head.render(); } };
