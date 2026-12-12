// Face tracking: MediaPipe Face Landmarker runs on-device (WASM + GPU/CPU).
// We turn its 478 image-space points into a pose-free face in centimetres by
// aligning them to MediaPipe's canonical face (Umeyama similarity fit).
import { FaceLandmarker, FilesetResolver, ImageSegmenter } from '@mediapipe/tasks-vision';
import { CANON } from './canon.js';

const BASE = import.meta.env.BASE_URL;

// Points that barely move when you talk or smile: forehead, temples, nose bridge,
// outer eye corners, cheekbones. Pose comes from these only.
export const RIGID = [10, 151, 9, 8, 168, 6, 197, 195, 5, 4, 1, 33, 133, 263, 362,
  127, 356, 234, 454, 21, 251, 54, 284, 103, 332, 67, 297, 109, 338, 116, 345, 123, 352,
  143, 372, 70, 300, 63, 293, 105, 334];

let landmarker = null;
let files = null;
let segmenter = null;

export async function loadLandmarker(onStatus) {
  if (landmarker) return landmarker;
  onStatus?.('Loading face model (3.7 MB, runs on your device)...');
  files = files || (await FilesetResolver.forVisionTasks(BASE + 'wasm'));
  const opts = (delegate) => ({
    baseOptions: { modelAssetPath: BASE + 'models/face_landmarker.task', delegate },
    runningMode: 'VIDEO',
    numFaces: 1,
    outputFacialTransformationMatrixes: false,
    outputFaceBlendshapes: true,
  });
  try {
    landmarker = await FaceLandmarker.createFromOptions(files, opts('GPU'));
  } catch (e) {
    console.warn('GPU delegate failed, using CPU', e);
    landmarker = await FaceLandmarker.createFromOptions(files, opts('CPU'));
  }
  return landmarker;
}

let lastTs = -1;
export function detect(video, now) {
  if (!landmarker || video.readyState < 2) return null;
  const ts = Math.max(now, lastTs + 1);
  lastTs = ts;
  const res = landmarker.detectForVideo(video, ts);
  if (!res.faceLandmarks || !res.faceLandmarks.length) return null;
  return { lm: res.faceLandmarks[0], blend: res.faceBlendshapes?.[0]?.categories };
}

// Image landmarks -> 3D points in a right-handed frame (y up, z toward camera), pixel units.
export function toPoints(lm, w, h) {
  const n = 468;
  const P = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    P[i * 3] = lm[i].x * w;
    P[i * 3 + 1] = -lm[i].y * h;
    P[i * 3 + 2] = -lm[i].z * w;
  }
  return P;
}

// Umeyama: find s, R, t so that s*R*src + t ~= dst over the given indices.
// Returns { s, R (row-major 3x3), t }.
export function umeyama(src, dst, idx) {
  const n = idx.length;
  const ms = [0, 0, 0], md = [0, 0, 0];
  for (const i of idx) for (let k = 0; k < 3; k++) { ms[k] += src[i * 3 + k]; md[k] += dst[i * 3 + k]; }
  for (let k = 0; k < 3; k++) { ms[k] /= n; md[k] /= n; }
  const C = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  let vs = 0;
  for (const i of idx) {
    const a = [src[i * 3] - ms[0], src[i * 3 + 1] - ms[1], src[i * 3 + 2] - ms[2]];
    const b = [dst[i * 3] - md[0], dst[i * 3 + 1] - md[1], dst[i * 3 + 2] - md[2]];
    vs += a[0] * a[0] + a[1] * a[1] + a[2] * a[2];
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) C[r * 3 + c] += b[r] * a[c];
  }
  for (let k = 0; k < 9; k++) C[k] /= n;
  vs /= n;
  const { U, S, V } = svd3(C);
  const d = det3(U) * det3(V) < 0 ? -1 : 1;
  const D = [1, 1, d];
  // R = U * diag(D) * V^T
  const R = new Array(9).fill(0);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
    let s = 0;
    for (let k = 0; k < 3; k++) s += U[r * 3 + k] * D[k] * V[c * 3 + k];
    R[r * 3 + c] = s;
  }
  const s = (S[0] * D[0] + S[1] * D[1] + S[2] * D[2]) / vs;
  const t = [0, 1, 2].map((r) => md[r] - s * (R[r * 3] * ms[0] + R[r * 3 + 1] * ms[1] + R[r * 3 + 2] * ms[2]));
  return { s, R, t };
}

export function applySim(T, src, out = new Float32Array(src.length)) {
  const { s, R, t } = T;
  for (let i = 0; i < src.length; i += 3) {
    const x = src[i], y = src[i + 1], z = src[i + 2];
    out[i] = s * (R[0] * x + R[1] * y + R[2] * z) + t[0];
    out[i + 1] = s * (R[3] * x + R[4] * y + R[5] * z) + t[1];
    out[i + 2] = s * (R[6] * x + R[7] * y + R[8] * z) + t[2];
  }
  return out;
}

// Pose-free face in canonical centimetres, plus the head rotation (camera frame).
export function canonicalize(lm, w, h) {
  const P = toPoints(lm, w, h);
  const T = umeyama(P, CANON, RIGID);
  const C = applySim(T, P);
  return { C, T, P };
}

function det3(m) {
  return m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);
}

// 3x3 SVD via Jacobi eigen-decomposition of A^T A.
function svd3(A) {
  const AtA = new Array(9).fill(0);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
    let s = 0;
    for (let k = 0; k < 3; k++) s += A[k * 3 + r] * A[k * 3 + c];
    AtA[r * 3 + c] = s;
  }
  const { vals, vecs } = jacobi(AtA);
  const order = [0, 1, 2].sort((a, b) => vals[b] - vals[a]);
  const V = new Array(9), S = [0, 0, 0], U = new Array(9).fill(0);
  order.forEach((o, j) => { for (let r = 0; r < 3; r++) V[r * 3 + j] = vecs[r * 3 + o]; S[j] = Math.sqrt(Math.max(vals[o], 0)); });
  for (let j = 0; j < 3; j++) {
    const u = [0, 1, 2].map((r) => A[r * 3] * V[j] + A[r * 3 + 1] * V[3 + j] + A[r * 3 + 2] * V[6 + j]);
    const l = Math.hypot(u[0], u[1], u[2]);
    if (l > 1e-12) for (let r = 0; r < 3; r++) U[r * 3 + j] = u[r] / l;
  }
  // fix a degenerate last column
  if (S[2] < 1e-9 * (S[0] || 1)) {
    const a = [U[0], U[3], U[6]], b = [U[1], U[4], U[7]];
    const c = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    U[2] = c[0]; U[5] = c[1]; U[8] = c[2];
  }
  return { U, S, V };
}

function jacobi(M) {
  const a = M.slice();
  const v = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  for (let sweep = 0; sweep < 30; sweep++) {
    let off = Math.abs(a[1]) + Math.abs(a[2]) + Math.abs(a[5]);
    if (off < 1e-14) break;
    for (const [p, q] of [[0, 1], [0, 2], [1, 2]]) {
      const apq = a[p * 3 + q];
      if (Math.abs(apq) < 1e-18) continue;
      const app = a[p * 3 + p], aqq = a[q * 3 + q];
      const th = (aqq - app) / (2 * apq);
      const t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1));
      const c = 1 / Math.sqrt(t * t + 1), s = t * c;
      for (let k = 0; k < 3; k++) {
        const akp = a[k * 3 + p], akq = a[k * 3 + q];
        a[k * 3 + p] = c * akp - s * akq;
        a[k * 3 + q] = s * akp + c * akq;
      }
      for (let k = 0; k < 3; k++) {
        const apk = a[p * 3 + k], aqk = a[q * 3 + k];
        a[p * 3 + k] = c * apk - s * aqk;
        a[q * 3 + k] = s * apk + c * aqk;
      }
      for (let k = 0; k < 3; k++) {
        const vkp = v[k * 3 + p], vkq = v[k * 3 + q];
        v[k * 3 + p] = c * vkp - s * vkq;
        v[k * 3 + q] = s * vkp + c * vkq;
      }
    }
  }
  return { vals: [a[0], a[4], a[8]], vecs: v };
}

// Person mask (selfie segmenter, 250 KB) for one still frame: returns a canvas the
// same size as `img` whose alpha is 1 on you (hair, neck, shoulders) and 0 on the room.
export async function personMask(img) {
  try {
    files = files || (await FilesetResolver.forVisionTasks(BASE + 'wasm'));
    segmenter = segmenter || (await ImageSegmenter.createFromOptions(files, {
      baseOptions: { modelAssetPath: BASE + 'models/selfie_segmenter.tflite', delegate: 'CPU' },
      runningMode: 'IMAGE', outputConfidenceMasks: true, outputCategoryMask: false,
    }));
    const res = segmenter.segment(img);
    const m = res.confidenceMasks?.[0];
    if (!m) return null;
    const mw = m.width, mh = m.height, data = m.getAsFloat32Array();
    const small = document.createElement('canvas');
    small.width = mw; small.height = mh;
    const g = small.getContext('2d');
    const id = g.createImageData(mw, mh);
    for (let i = 0; i < mw * mh; i++) { id.data[i * 4 + 3] = Math.round(Math.min(1, Math.max(0, (data[i] - 0.35) / 0.3)) * 255); }
    g.putImageData(id, 0, 0);
    m.close?.();
    const out = document.createElement('canvas');
    out.width = img.width; out.height = img.height;
    out.getContext('2d').drawImage(small, 0, 0, out.width, out.height);
    return out;
  } catch (e) {
    console.warn('segmentation unavailable', e);
    return null;
  }
}

// Parts of one still frame from the multiclass selfie segmenter (16 MB, loaded
// once): background, hair, body skin, face skin, clothes, other. Returns canvases
// the size of `img` whose alpha is the chance of: `person` (anything but room),
// `hair` (your real hair), `keep` (you minus your hair). Falls back to the small
// person-only model if the big one can't load.
let parts = null;
export function preloadParts() { if (!parts) parts = makeParts(); return parts; }
async function makeParts() {
  files = files || (await FilesetResolver.forVisionTasks(BASE + 'wasm'));
  return ImageSegmenter.createFromOptions(files, {
    baseOptions: { modelAssetPath: BASE + 'models/selfie_multiclass_256x256.tflite', delegate: 'CPU' },
    runningMode: 'IMAGE', outputConfidenceMasks: true, outputCategoryMask: false,
  });
}
export async function segmentParts(img) {
  try {
    const seg = await preloadParts();
    const res = seg.segment(img);
    const ms = res.confidenceMasks;
    if (!ms || ms.length < 6) throw new Error('no masks');
    const mw = ms[0].width, mh = ms[0].height;
    const bg = ms[0].getAsFloat32Array(), hair = ms[1].getAsFloat32Array();
    const mk = () => { const c = document.createElement('canvas'); c.width = mw; c.height = mh; const g = c.getContext('2d'); return { c, g, id: g.createImageData(mw, mh) }; };
    const P = mk(), H = mk(), K = mk();
    const ramp = (x, a, b) => Math.round(Math.min(1, Math.max(0, (x - a) / (b - a))) * 255);
    for (let i = 0; i < mw * mh; i++) {
      const person = 1 - bg[i];
      P.id.data[i * 4 + 3] = ramp(person, 0.35, 0.65);
      H.id.data[i * 4 + 3] = ramp(hair[i], 0.3, 0.6);
      K.id.data[i * 4 + 3] = ramp(person - hair[i], 0.35, 0.65);
    }
    for (const m of ms) m.close?.();
    const up = (s) => { s.g.putImageData(s.id, 0, 0); const o = document.createElement('canvas'); o.width = img.width; o.height = img.height; const g = o.getContext('2d'); g.imageSmoothingEnabled = true; g.drawImage(s.c, 0, 0, o.width, o.height); return o; };
    return { person: up(P), hair: up(H), keep: up(K) };
  } catch (e) {
    console.warn('multiclass segmentation unavailable', e);
    const person = await personMask(img);
    return person ? { person, hair: null, keep: person } : null;
  }
}
