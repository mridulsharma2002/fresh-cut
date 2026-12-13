// Guided multi-angle face scan. Reusable: no DOM or app state in here.
//
//   const scanner = new FaceScanner();
//   // every camera frame (r = detect(video, now) from face.js):
//   const st = scanner.feed(r.lm, r.blend, video, nowMs); // st.step, st.progress, st.hint, st.done
//   // when st.done:
//   const face = await scanner.fuse(); // { atlas, uv, C, skin, front, mask, shirt, views }
//
// Steps: look straight (sharpest frame with eyes open and mouth closed), then turn
// left, right, up and down. The front photo is the texture; the turned views only
// fill in what the front can't see well (sides of the cheeks, under the jaw), after
// matching their exposure to the front photo. Blending every view everywhere smears
// eyes and mouth because no two views line up perfectly.
import * as THREE from 'three';
import { CANON, CANON_UV, TRIS } from './canon.js';
import { canonicalize, segmentParts } from './face.js';

const DEG = 180 / Math.PI;
export const STEPS = [
  { id: 'front', label: 'Look straight', test: () => 1 },
  { id: 'left', label: 'Turn your head left', test: (d) => d.yaw / 11 },
  { id: 'right', label: 'Now turn right', test: (d) => -d.yaw / 11 },
  { id: 'up', label: 'Tilt your chin up a little', test: (d) => d.pitch / 8 },
  { id: 'down', label: 'Tilt your chin down a little', test: (d) => -d.pitch / 7 },
];
// A step never blocks: after SOFT_MS the best angle so far is good enough (if it got
// at least halfway), and after HARD_MS the step moves on anyway (Skip does the same).
const SOFT_MS = 3500, HARD_MS = 6500;

const NORMALS = (() => {
  const n = new Float32Array(468 * 3);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), f = new THREE.Vector3();
  for (let i = 0; i < TRIS.length; i += 3) {
    const [i0, i1, i2] = [TRIS[i], TRIS[i + 1], TRIS[i + 2]];
    a.fromArray(CANON, i0 * 3); b.fromArray(CANON, i1 * 3); c.fromArray(CANON, i2 * 3);
    f.subVectors(b, a).cross(c.sub(a));
    for (const k of [i0, i1, i2]) { n[k * 3] += f.x; n[k * 3 + 1] += f.y; n[k * 3 + 2] += f.z; }
  }
  for (let k = 0; k < 468; k++) {
    const l = Math.hypot(n[k * 3], n[k * 3 + 1], n[k * 3 + 2]) || 1;
    n[k * 3] /= l; n[k * 3 + 1] /= l; n[k * 3 + 2] /= l;
  }
  return n;
})();

export function headDirection(T) {
  const fx = T.R[6], fy = T.R[7], fz = T.R[8];
  return { yaw: Math.atan2(fx, fz) * DEG, pitch: Math.atan2(fy, fz) * DEG };
}
export function facing(T, k) {
  const R = T.R;
  return R[2] * NORMALS[k * 3] + R[5] * NORMALS[k * 3 + 1] + R[8] * NORMALS[k * 3 + 2];
}
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const bs = (blend, name) => blend?.find((c) => c.categoryName === name)?.score ?? 0;

// Sharpness of the face area: variance of a Laplacian on a 128 px grey crop.
const _sc = typeof document !== 'undefined' ? document.createElement('canvas') : null;
function sharpness(video, lm) {
  let x0 = 1, y0 = 1, x1 = 0, y1 = 0;
  for (const k of [10, 152, 234, 454]) { x0 = Math.min(x0, lm[k].x); x1 = Math.max(x1, lm[k].x); y0 = Math.min(y0, lm[k].y); y1 = Math.max(y1, lm[k].y); }
  const w = video.videoWidth, h = video.videoHeight, S = 128;
  _sc.width = S; _sc.height = S;
  const g = _sc.getContext('2d', { willReadFrequently: true });
  g.drawImage(video, x0 * w, y0 * h, (x1 - x0) * w, (y1 - y0) * h, 0, 0, S, S);
  const d = g.getImageData(0, 0, S, S).data;
  const L = new Float32Array(S * S);
  for (let i = 0; i < S * S; i++) L[i] = d[i * 4] * 0.3 + d[i * 4 + 1] * 0.59 + d[i * 4 + 2] * 0.11;
  let sum = 0, sum2 = 0, n = 0;
  for (let y = 1; y < S - 1; y++) for (let x = 1; x < S - 1; x++) {
    const i = y * S + x;
    const v = 4 * L[i] - L[i - 1] - L[i + 1] - L[i - S] - L[i + S];
    sum += v; sum2 += v * v; n++;
  }
  return sum2 / n - (sum / n) ** 2;
}

export class FaceScanner {
  // reach: how far you need to turn (1 = 11 deg left/right, 8 up, 7 down)
  constructor({ reach = 1 } = {}) { this.reach = reach; this.reset(); }

  reset() {
    this.step = 0;
    this.views = {};
    this.cands = [];
    this.candSince = 0;
    this.prev = null;
    this.progress = new Float32Array(STEPS.length);
    this.best = { p: 0, t: 0, cand: null };
    this.stepSince = 0;
    this.base = null;
  }

  feed(lm, blend, video, now) {
    const w = video.videoWidth, h = video.videoHeight;
    const { C, T } = canonicalize(lm, w, h);
    const raw = headDirection(T);
    // Turns are measured from how you held the phone for the front photo, so a phone
    // held low or off to one side doesn't make one direction impossible.
    const d = this.base ? { yaw: raw.yaw - this.base.yaw, pitch: raw.pitch - this.base.pitch } : raw;
    let motion = 0;
    if (this.prev) {
      for (const k of [1, 33, 263, 61, 291, 152, 10]) motion += Math.hypot(lm[k].x - this.prev[k].x, lm[k].y - this.prev[k].y);
      motion = (motion / 7) * w;
    }
    this.prev = lm.map((p) => ({ x: p.x, y: p.y }));
    const blink = Math.max(bs(blend, 'eyeBlinkLeft'), bs(blend, 'eyeBlinkRight'));
    const jaw = bs(blend, 'jawOpen');
    const s = STEPS[this.step];
    if (s && !this.stepSince) this.stepSince = now;
    const age = s ? now - this.stepSince : 0;
    let hint = s?.label || 'Done';
    if (s) {
      if (s.id === 'front') {
        // Strict for the first 2.5 s (the front photo is the texture), then easier.
        const easy = age > 2500;
        const ok = Math.abs(d.yaw) < (easy ? 12 : 8) && Math.abs(d.pitch) < (easy ? 14 : 10);
        const eyesOpen = blink < (easy ? 0.55 : 0.4), mouthShut = jaw < (easy ? 0.25 : 0.15);
        const still = motion < (easy ? 5 : 3);
        if (!ok) hint = 'Look straight at the camera';
        else if (!eyesOpen) hint = 'Eyes open';
        else if (!mouthShut) hint = 'Close your mouth, relax';
        else if (!still) hint = 'Hold still';
        else hint = 'Hold still...';
        if ((ok && eyesOpen && mouthShut && still) || (age > 6000 && blink < 0.6 && motion < 8)) this._candidate(lm, video, T, C, now, 900, 4, raw);
        this.progress[0] = Math.min(1, this.cands.length / 4);
      } else {
        const p = s.test(d) / this.reach;
        const pc = Math.min(1, Math.max(0, p));
        this.progress[this.step] = Math.max(this.progress[this.step], pc);
        // Looking down closes the eyelids a bit; that's fine for a side photo.
        const eyesOk = blink < 0.75, still = motion < 6;
        // Remember the furthest good-enough frame, in case the full turn never comes.
        if (eyesOk && pc > this.best.p + 0.08 && now - this.best.t > 150) this.best = { p: pc, t: now, cand: this._snap(lm, video, T, C, now) };
        if (p >= 1 && eyesOk && still) { hint = 'Hold it...'; this._candidate(lm, video, T, C, now, 300, 2); }
        else if (p > 2.2) hint = 'A little less';
        else if (age > SOFT_MS && this.best.p >= 0.5) { this.skip(); this.flash = { text: 'Good enough, next', until: now + 900 }; }
        else if (age > HARD_MS) { this.skip(); this.flash = { text: 'Skipped, no problem', until: now + 900 }; }
        else if (age > 2000 && pc < 1) hint = s.label + (pc > 0.3 ? ', almost' : '') + (age > 3500 ? ` (skips in ${Math.ceil((HARD_MS - age) / 1000)})` : '');
      }
    }
    if (this.flash && now < this.flash.until) hint = this.flash.text + ' \u2192 ' + (STEPS[this.step]?.label || '');
    const done = this.step >= STEPS.length;
    const cur = STEPS[this.step];
    return { step: this.step, stepId: cur?.id, progress: this.progress, hint, done, yaw: d.yaw, pitch: d.pitch, views: Object.keys(this.views).length, canSkip: this.step > 0 && !done };
  }

  _snap(lm, video, T, C, now) {
    const img = document.createElement('canvas');
    img.width = video.videoWidth; img.height = video.videoHeight;
    img.getContext('2d').drawImage(video, 0, 0);
    return { img, lm: lm.slice(0, 468).map((p) => ({ x: p.x, y: p.y })), T, C, t: now, sharp: sharpness(video, lm) };
  }

  // Move past the current turn: keep the best frame we have for it (if it turned at
  // least a little), otherwise just go on without that angle.
  skip() {
    if (this.step === 0 || this.step >= STEPS.length) return;
    const id = STEPS[this.step].id;
    if (this.cands.length) this.views[id] = this.cands.reduce((a, b) => (b.sharp > a.sharp ? b : a));
    else if (this.best.cand && this.best.p >= 0.35) this.views[id] = this.best.cand;
    this.progress[this.step] = 1;
    this._next();
  }

  _next() {
    this.cands = [];
    this.best = { p: 0, t: 0, cand: null };
    this.stepSince = 0;
    this.step++;
  }

  // Collect a few good frames, keep the sharpest, then move to the next step.
  _candidate(lm, video, T, C, now, windowMs, maxN, raw) {
    if (!this.cands.length) this.candSince = now;
    if (this.cands.length < maxN && (!this.cands.length || now - this.cands[this.cands.length - 1].t > 90)) {
      const c = this._snap(lm, video, T, C, now);
      c.dir = raw;
      this.cands.push(c);
    }
    if (this.cands.length >= maxN || (now - this.candSince > windowMs && this.cands.length)) {
      const best = this.cands.reduce((a, b) => (b.sharp > a.sharp ? b : a));
      this.views[STEPS[this.step].id] = best;
      if (this.step === 0 && best.dir) this.base = best.dir;
      this.progress[this.step] = 1;
      this._next();
    }
  }

  // Skip the remaining turns (e.g. a "Done" button); needs the front photo.
  finish() { if (this.views.front) this.step = STEPS.length; }

  async fuse(size = 1024) {
    const front = this.views.front;
    if (!front) throw new Error('No front photo');
    const sides = STEPS.slice(1).map((s) => this.views[s.id]).filter(Boolean);
    // Shape: the front fit, with depth nudged by the turned views (they see depth best).
    const C = new Float32Array(front.C);
    if (sides.length) {
      for (let k = 0; k < 468; k++) {
        let z = front.C[k * 3 + 2] * 2, ws = 2;
        for (const v of sides) { const f = Math.max(0, facing(v.T, k)); z += v.C[k * 3 + 2] * f; ws += f; }
        C[k * 3 + 2] = z / ws;
      }
    }
    const skin = sampleSkin(front);
    for (const v of sides) v.gain = exposureGain(front, v);
    front.gain = new THREE.Vector3(1, 1, 1);
    // which pixels are you, your real hair, or the room, in every photo
    for (const v of [front, ...sides]) v.parts = v.parts || (await segmentParts(v.img));
    const atlas = bakeAtlas(front, sides, size, skin);
    const mask = front.parts ? bustMask(front) : null;
    const shirt = sampleShirt(front, mask);
    front.mask = front.parts?.keep || null;
    for (const v of sides) v.mask = v.parts?.keep || null; // no room, no real hair in the head colours
    return { atlas, uv: CANON_UV, C, skin, front, mask, shirt, all: [front, ...sides], views: 1 + sides.length };
  }
}

// Per-channel gain that makes view `v` match the front photo, from points both see well.
// Where on the face your real hair can be: above the brows, and the sideburns.
const UPPER = (() => {
  const u = new Float32Array(468);
  for (let k = 0; k < 468; k++) {
    const x = Math.abs(CANON[k * 3]), y = CANON[k * 3 + 1];
    u[k] = Math.max(smooth(5.4, 6.6, y), smooth(6.2, 7.2, x) * smooth(-3.5, -1.5, y));
  }
  return u;
})();

// Body cut-out: you minus the room. Your real hair is dropped too, except under
// the chin and along the jaw, where a beard can look like hair to the segmenter.
function bustMask(front) {
  const { person, keep } = front.parts;
  const w = front.img.width, h = front.img.height;
  const out = document.createElement('canvas'); out.width = w; out.height = h;
  const g = out.getContext('2d');
  g.drawImage(keep, 0, 0);
  const lm = front.lm;
  const jaw = [234, 93, 132, 58, 172, 136, 150, 149, 176, 148, 152, 377, 400, 378, 379, 365, 397, 288, 361, 323, 454];
  g.save();
  g.beginPath();
  jaw.forEach((k, i) => { const x = lm[k].x * w, y = lm[k].y * h; i ? g.lineTo(x, y) : g.moveTo(x, y); });
  const chinY = lm[152].y * h, faceH = (lm[152].y - lm[10].y) * h;
  g.lineTo(lm[454].x * w, chinY + faceH * 0.35); g.lineTo(lm[234].x * w, chinY + faceH * 0.35);
  g.closePath(); g.clip();
  g.drawImage(person, 0, 0);
  g.restore();
  return out;
}

function exposureGain(front, v) {
  const gf = front.img.getContext('2d', { willReadFrequently: true });
  const gv = v.img.getContext('2d', { willReadFrequently: true });
  const a = [0, 0, 0], b = [0, 0, 0];
  let n = 0;
  for (let k = 0; k < 468; k += 3) {
    if (facing(front.T, k) < 0.5 || facing(v.T, k) < 0.5) continue;
    const pf = gf.getImageData(front.lm[k].x * front.img.width, front.lm[k].y * front.img.height, 1, 1).data;
    const pv = gv.getImageData(v.lm[k].x * v.img.width, v.lm[k].y * v.img.height, 1, 1).data;
    for (let c = 0; c < 3; c++) { a[c] += pf[c]; b[c] += pv[c]; }
    n++;
  }
  if (n < 10) return new THREE.Vector3(1, 1, 1);
  return new THREE.Vector3(...a.map((x, c) => Math.min(1.6, Math.max(0.6, x / Math.max(1, b[c])))));
}

function bakeAtlas(front, sides, size, skin) {
  const canvas = document.createElement('canvas');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, preserveDrawingBuffer: true });
  renderer.setSize(size, size, false);
  renderer.autoClear = false; // views accumulate into one target
  const acc = new THREE.WebGLRenderTarget(size, size, { type: THREE.HalfFloatType, depthBuffer: false });
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, -1, 1);
  renderer.setRenderTarget(acc);
  renderer.setClearColor(0x000000, 0);
  renderer.clear();
  const pos = new Float32Array(468 * 3);
  for (let k = 0; k < 468; k++) { pos[k * 3] = CANON_UV[k * 2] * 2 - 1; pos[k * 3 + 1] = CANON_UV[k * 2 + 1] * 2 - 1; }
  const frontW = new Float32Array(468);
  for (let k = 0; k < 468; k++) frontW[k] = smooth(0.18, 0.62, facing(front.T, k));
  const draw = (v, weightOf, gain) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const src = new Float32Array(468 * 2), wt = new Float32Array(468);
    for (let k = 0; k < 468; k++) {
      src[k * 2] = v.lm[k].x; src[k * 2 + 1] = 1 - v.lm[k].y;
      const e = Math.min(v.lm[k].x, 1 - v.lm[k].x, v.lm[k].y, 1 - v.lm[k].y);
      wt[k] = weightOf(k) * Math.min(1, Math.max(0, e * 20));
    }
    g.setAttribute('src', new THREE.BufferAttribute(src, 2));
    g.setAttribute('wt', new THREE.BufferAttribute(wt, 1));
    g.setAttribute('up', new THREE.BufferAttribute(UPPER, 1));
    g.setIndex(new THREE.BufferAttribute(TRIS, 1));
    const tex = new THREE.CanvasTexture(v.img);
    tex.colorSpace = THREE.NoColorSpace;
    tex.minFilter = THREE.LinearFilter;
    const keepTex = v.parts?.keep ? new THREE.CanvasTexture(v.parts.keep) : null;
    const mat = new THREE.ShaderMaterial({
      uniforms: { img: { value: tex }, gain: { value: gain }, keep: { value: keepTex }, useKeep: { value: keepTex ? 1 : 0 } },
      vertexShader: 'attribute vec2 src; attribute float wt; attribute float up; varying vec2 vSrc; varying float vW; varying float vUp; void main(){ vSrc=src; vW=wt; vUp=up; gl_Position=vec4(position.xy,0.,1.); }',
      // your real hair (forehead, temples, sideburns) is dropped, so the new cut sits on clean skin
      fragmentShader: 'uniform sampler2D img; uniform sampler2D keep; uniform float useKeep; uniform vec3 gain; varying vec2 vSrc; varying float vW; varying float vUp; void main(){ vec3 c=min(texture2D(img,vSrc).rgb*gain, vec3(1.)); float k = useKeep > 0.5 ? mix(1.0, texture2D(keep, vSrc).a, vUp) : 1.0; float w = vW * k * k; gl_FragColor=vec4(c*w, w); }',
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
      blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor,
      depthTest: false, depthWrite: false, side: THREE.DoubleSide,
    });
    const scene = new THREE.Scene();
    scene.add(new THREE.Mesh(g, mat));
    renderer.render(scene, cam);
    g.dispose(); mat.dispose(); tex.dispose(); keepTex?.dispose();
  };
  // front photo: full weight wherever it sees the surface reasonably well
  draw(front, (k) => Math.max(0.02, frontW[k]), new THREE.Vector3(1, 1, 1));
  // turned views: only where the front is weak, and only where they see it head-on
  for (const v of sides) {
    const gain = v.gain || exposureGain(front, v);
    draw(v, (k) => (1 - frontW[k]) * Math.pow(Math.max(0, (facing(v.T, k) - 0.25) / 0.75), 2) * 1.5, gain);
  }
  const sk = skin.clone().convertLinearToSRGB();
  const norm = new THREE.ShaderMaterial({
    uniforms: { acc: { value: acc.texture }, skin: { value: new THREE.Vector3(sk.r, sk.g, sk.b) } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }',
    fragmentShader: 'uniform sampler2D acc; uniform vec3 skin; varying vec2 vUv; void main(){ vec4 a=texture2D(acc,vUv); vec3 c = a.a > 1e-4 ? a.rgb / a.a : skin; gl_FragColor=vec4(mix(skin, c, smoothstep(0.0, 0.015, a.a)), 1.); }',
    depthTest: false,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), norm);
  const s2 = new THREE.Scene(); s2.add(quad);
  const out = new THREE.WebGLRenderTarget(size, size, { depthBuffer: false });
  renderer.setRenderTarget(out);
  renderer.render(s2, cam);
  const px = new Uint8Array(size * size * 4);
  renderer.readRenderTargetPixels(out, 0, 0, size, size, px);
  renderer.setRenderTarget(null);
  const atlas = document.createElement('canvas');
  atlas.width = size; atlas.height = size;
  const ctx = atlas.getContext('2d');
  const id = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) id.data.set(px.subarray((size - 1 - y) * size * 4, (size - y) * size * 4), y * size * 4);
  ctx.putImageData(id, 0, 0);
  acc.dispose(); out.dispose(); norm.dispose(); quad.geometry.dispose();
  renderer.dispose(); renderer.forceContextLoss();
  return atlas;
}

function sampleSkin(v) {
  const g = v.img.getContext('2d', { willReadFrequently: true });
  const w = v.img.width, h = v.img.height;
  const vals = [];
  for (const i of [151, 9, 108, 337, 50, 280, 205, 425]) {
    const x = Math.round(v.lm[i].x * w), y = Math.round(v.lm[i].y * h);
    const d = g.getImageData(Math.max(0, x - 3), Math.max(0, y - 3), 7, 7).data;
    for (let k = 0; k < d.length; k += 4) vals.push([d[k], d[k + 1], d[k + 2]]);
  }
  return medianColor(vals);
}

// Average colour of your top: below the chin, inside the person mask.
function sampleShirt(v, mask) {
  const w = v.img.width, h = v.img.height;
  const g = v.img.getContext('2d', { willReadFrequently: true });
  const chinY = v.lm[152].y * h, faceH = (v.lm[152].y - v.lm[10].y) * h;
  const y0 = Math.min(h - 2, chinY + faceH * 0.9), y1 = Math.min(h - 1, chinY + faceH * 1.4);
  if (y1 - y0 < 4) return null;
  const x0 = v.lm[234].x * w, x1 = v.lm[454].x * w;
  const d = g.getImageData(x0, y0, Math.max(1, x1 - x0), y1 - y0).data;
  const m = mask ? mask.getContext('2d', { willReadFrequently: true }).getImageData(x0, y0, Math.max(1, x1 - x0), y1 - y0).data : null;
  const vals = [];
  for (let k = 0; k < d.length; k += 16) if (!m || m[k + 3] > 128) vals.push([d[k], d[k + 1], d[k + 2]]);
  return vals.length > 20 ? medianColor(vals) : null;
}

function medianColor(vals) {
  vals.sort((a, b) => a[0] + a[1] + a[2] - (b[0] + b[1] + b[2]));
  const mid = vals.slice(Math.floor(vals.length * 0.3), Math.floor(vals.length * 0.7));
  const avg = [0, 1, 2].map((c) => mid.reduce((s, x) => s + x[c], 0) / mid.length / 255);
  return new THREE.Color().setRGB(avg[0], avg[1], avg[2], THREE.SRGBColorSpace);
}
