// Multi-angle face scan, Face ID style. Reusable: no DOM or app state in here.
//
//   const scanner = new FaceScanner();
//   // every camera frame:
//   const st = scanner.feed(landmarks, video, nowMs);   // st.ring, st.hint, st.phase, st.done
//   // when st.done (or the user taps Done):
//   const face = scanner.fuse();   // { atlas, uv, C, skin, views }
//
// face.C     Float32Array(468*3)  fused face shape, canonical centimetres (y up, z toward camera)
// face.uv    Float32Array(468*2)  MediaPipe canonical UVs (v up) into face.atlas
// face.atlas HTMLCanvasElement    1024x1024 texture blended from every angle you showed
// face.skin  THREE.Color          sampled skin tone
// Landmarks are MediaPipe Face Landmarker `faceLandmarks[0]` (normalized x, y, z).
import * as THREE from 'three';
import { CANON, CANON_UV, TRIS } from './canon.js';
import { canonicalize } from './face.js';

export const RING = 48; // ticks around the ring
const DEG = 180 / Math.PI;
// 8 directions + straight ahead. Angles are in image space (0 = image right, 90 = up).
const BUCKETS = 8;

// Canonical vertex normals (used to tell which way each part of the face points).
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

// Head direction from the similarity fit. R maps camera -> canonical, so the face's
// forward axis in camera space is R's third row.
export function headDirection(T) {
  const fx = T.R[6], fy = T.R[7], fz = T.R[8];
  return { yaw: Math.atan2(fx, fz) * DEG, pitch: Math.atan2(fy, fz) * DEG, fx, fy, fz };
}

// How much each vertex faces the camera in a given view (0..1).
function facing(T, k) {
  const R = T.R;
  return R[2] * NORMALS[k * 3] + R[5] * NORMALS[k * 3 + 1] + R[8] * NORMALS[k * 3 + 2];
}

export class FaceScanner {
  constructor() { this.reset(); }

  reset() {
    this.ring = new Float32Array(RING);
    this.views = new Array(BUCKETS + 1).fill(null); // [0] = straight, 1..8 = directions
    this.prev = null;
    this.phase = 'center';
  }

  // Feed one tracked frame. Returns progress for the UI.
  feed(lm, video, now) {
    const w = video.videoWidth, h = video.videoHeight;
    const { C, T } = canonicalize(lm, w, h);
    const d = headDirection(T);
    const mag = Math.hypot(d.yaw, d.pitch);
    // motion between frames (blurry frames make bad textures)
    let motion = 0;
    if (this.prev) {
      for (const k of [1, 33, 263, 61, 291, 152, 10]) motion += Math.hypot(lm[k].x - this.prev[k].x, lm[k].y - this.prev[k].y);
      motion = (motion / 7) * w;
    }
    this.prev = lm.map((p) => ({ x: p.x, y: p.y }));
    const still = motion < 2.2;

    // image-space angle the nose points to (y up)
    const ang = Math.atan2(d.fy, d.fx);
    if (this.phase === 'center') {
      if (mag < 7 && still) this._keep(0, 10 - mag, lm, video, T, C, now);
      if (this.views[0]) this.phase = 'circle';
    } else if (mag > 11) {
      // fill the ring ticks the nose sweeps over
      const t = ((ang / (2 * Math.PI)) * RING + RING) % RING;
      const k0 = Math.round(t);
      const fill = Math.min(1, (mag - 11) / 9);
      for (let j = -1; j <= 1; j++) {
        const k = (k0 + j + RING) % RING;
        this.ring[k] = Math.max(this.ring[k], fill * (j === 0 ? 1 : 0.85));
      }
      const b = 1 + (Math.round(((ang / (2 * Math.PI)) * BUCKETS + BUCKETS)) % BUCKETS);
      // best keyframe for a direction: ~25 degrees out, steady
      if (still && mag > 14 && mag < 42) this._keep(b, 20 - Math.abs(mag - 25), lm, video, T, C, now);
    }
    const filled = this.ring.reduce((s, v) => s + (v > 0.8 ? 1 : 0), 0) / RING;
    const views = this.views.filter(Boolean).length;
    const done = this.phase === 'circle' && filled > 0.9 && views >= 7;
    return { phase: this.phase, ring: this.ring, filled, views, done, yaw: d.yaw, pitch: d.pitch, angle: ang, mag, hint: this._hint(filled) };
  }

  _keep(i, score, lm, video, T, C, now) {
    const v = this.views[i];
    if (v && (score <= v.score + 0.5 || now - v.t < 120)) return;
    const w = video.videoWidth, h = video.videoHeight;
    const img = v?.img || document.createElement('canvas');
    img.width = w; img.height = h;
    img.getContext('2d').drawImage(video, 0, 0, w, h);
    this.views[i] = { img, lm: lm.slice(0, 468).map((p) => ({ x: p.x, y: p.y })), T, C, score, t: now };
  }

  _hint(filled) {
    if (this.phase === 'center') return 'Look straight at the camera';
    if (filled > 0.9) return 'Got it';
    // biggest gap on the ring -> which way to look (in the user's own left/right)
    let best = -1, bestLen = 0;
    for (let s = 0; s < RING; s++) {
      let len = 0;
      while (len < RING && this.ring[(s + len) % RING] < 0.8) len++;
      if (len > bestLen) { bestLen = len; best = s; }
    }
    if (bestLen === RING) return 'Slowly move your head in a circle';
    const mid = ((best + bestLen / 2) / RING) * 2 * Math.PI;
    const x = Math.cos(mid), y = Math.sin(mid);
    const v = y > 0.38 ? 'up' : y < -0.38 ? 'down' : '';
    // nose toward image right = the user's own left
    const hz = x > 0.38 ? 'left' : x < -0.38 ? 'right' : '';
    return `Keep circling: look ${[v, hz].filter(Boolean).join(' and ')}`;
  }

  // Blend every view into one texture (per pixel weight = how directly that view saw it)
  // and average the face shape the same way.
  fuse(size = 1024) {
    const views = this.views.filter(Boolean);
    if (!views.length) throw new Error('No views captured');
    // shape
    const C = new Float32Array(468 * 3);
    for (let k = 0; k < 468; k++) {
      let ws = 0;
      for (const v of views) {
        const w = Math.pow(Math.max(0.03, facing(v.T, k)), 3);
        C[k * 3] += v.C[k * 3] * w; C[k * 3 + 1] += v.C[k * 3 + 1] * w; C[k * 3 + 2] += v.C[k * 3 + 2] * w;
        ws += w;
      }
      C[k * 3] /= ws; C[k * 3 + 1] /= ws; C[k * 3 + 2] /= ws;
    }
    const skin = sampleSkin(views[0]);
    const atlas = bakeAtlas(views, size, skin);
    return { atlas, uv: CANON_UV, C, skin, views: views.length };
  }
}

function bakeAtlas(views, size, skin) {
  const canvas = document.createElement('canvas');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, preserveDrawingBuffer: true });
  renderer.setSize(size, size, false);
  const acc = new THREE.WebGLRenderTarget(size, size, { type: THREE.HalfFloatType, depthBuffer: false });
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, -1, 1);
  renderer.setRenderTarget(acc);
  renderer.setClearColor(0x000000, 0);
  renderer.clear();
  const pos = new Float32Array(468 * 3);
  for (let k = 0; k < 468; k++) { pos[k * 3] = CANON_UV[k * 2] * 2 - 1; pos[k * 3 + 1] = CANON_UV[k * 2 + 1] * 2 - 1; }
  for (const v of views) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const src = new Float32Array(468 * 2), wt = new Float32Array(468);
    for (let k = 0; k < 468; k++) {
      src[k * 2] = v.lm[k].x; src[k * 2 + 1] = 1 - v.lm[k].y;
      const f = facing(v.T, k);
      // edge of the camera frame counts less
      const e = Math.min(v.lm[k].x, 1 - v.lm[k].x, v.lm[k].y, 1 - v.lm[k].y);
      wt[k] = Math.pow(Math.max(0, (f - 0.12) / 0.88), 3) * Math.min(1, Math.max(0, e * 20)) * (v === views[0] ? 1.3 : 1);
    }
    g.setAttribute('src', new THREE.BufferAttribute(src, 2));
    g.setAttribute('wt', new THREE.BufferAttribute(wt, 1));
    g.setIndex(new THREE.BufferAttribute(TRIS, 1));
    const tex = new THREE.CanvasTexture(v.img);
    tex.colorSpace = THREE.NoColorSpace;
    const mat = new THREE.ShaderMaterial({
      uniforms: { img: { value: tex } },
      vertexShader: 'attribute vec2 src; attribute float wt; varying vec2 vSrc; varying float vW; void main(){ vSrc=src; vW=wt; gl_Position=vec4(position.xy,0.,1.); }',
      fragmentShader: 'uniform sampler2D img; varying vec2 vSrc; varying float vW; void main(){ vec3 c=texture2D(img,vSrc).rgb; gl_FragColor=vec4(c*vW, vW); }',
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
      blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor,
      depthTest: false, depthWrite: false, side: THREE.DoubleSide,
    });
    const scene = new THREE.Scene();
    scene.add(new THREE.Mesh(g, mat));
    renderer.render(scene, cam);
    g.dispose(); mat.dispose(); tex.dispose();
  }
  // normalize: rgb / weight, skin where nothing saw it
  const sk = skin.clone().convertLinearToSRGB();
  const norm = new THREE.ShaderMaterial({
    uniforms: { acc: { value: acc.texture }, skin: { value: new THREE.Vector3(sk.r, sk.g, sk.b) } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }',
    fragmentShader: 'uniform sampler2D acc; uniform vec3 skin; varying vec2 vUv; void main(){ vec4 a=texture2D(acc,vUv); vec3 c = a.a > 1e-4 ? a.rgb / a.a : skin; float k = smoothstep(0.0, 0.02, a.a); gl_FragColor=vec4(mix(skin, c, k), 1.); }',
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
  // GL rows are bottom-up; canvas rows are top-down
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
  vals.sort((a, b) => a[0] + a[1] + a[2] - (b[0] + b[1] + b[2]));
  const mid = vals.slice(Math.floor(vals.length * 0.3), Math.floor(vals.length * 0.7));
  const avg = [0, 1, 2].map((c) => mid.reduce((s, x) => s + x[c], 0) / mid.length / 255);
  return new THREE.Color().setRGB(avg[0], avg[1], avg[2], THREE.SRGBColorSpace);
}
