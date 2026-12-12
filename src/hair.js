// Strand hair: thousands of polyline strands grown from a scalp, then simulated
// every frame (Verlet + length constraints + pull back to the styled shape),
// so long hair swings when you turn your head.
import * as THREE from 'three';

// Head shape in canonical centimetres (y up, z toward camera, origin ~ middle of the face).
export const SKULL = { c: new THREE.Vector3(0, 2.4, -4.4), r: new THREE.Vector3(7.95, 10.6, 9.9) };

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;

// Hairline height (cm) around the head; phi = 0 is the forehead, +-PI is the back.
export function hairline(phi) {
  const a = Math.abs(phi);
  const pts = [[0, 7.7], [0.55, 7.0], [1.05, 4.6], [1.45, 3.4], [1.85, 1.2], [2.4, -2.0], [Math.PI, -3.6]];
  for (let i = 1; i < pts.length; i++) {
    if (a <= pts[i][0]) {
      const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
      return mix(y0, y1, smooth(0, 1, (a - x0) / (x1 - x0)));
    }
  }
  return -3.6;
}

export const STYLES = {
  buzz: { name: 'Buzz cut', top: 0.6, side: 0.45, back: 0.45, fade: 0, comb: 'forward', lift: 0.35, front: 0, curl: 0, stiff: 1, messy: 0.25 },
  crew: { name: 'Crew cut', top: 2.4, side: 0.9, back: 0.9, fade: 0.4, comb: 'forward', lift: 0.35, front: 0.3, curl: 0, stiff: 1, messy: 0.3 },
  fade: { name: 'Skin fade + crop', top: 4.2, side: 1.0, back: 0.9, fade: 1, comb: 'forward', lift: 0.22, front: 0.1, curl: 0.1, stiff: 0.9, messy: 0.55 },
  quiff: { name: 'Quiff', top: 7.5, side: 1.4, back: 1.4, fade: 0.6, comb: 'back', lift: 0.3, front: 0.75, curl: 0, stiff: 0.95, messy: 0.2 },
  slick: { name: 'Slick back', top: 9, side: 2.2, back: 2.5, fade: 0.2, comb: 'back', lift: 0.1, front: 0.15, curl: 0, stiff: 0.75, messy: 0.08 },
  sidepart: { name: 'Side part', top: 6, side: 1.8, back: 1.8, fade: 0.2, comb: 'side', lift: 0.12, front: 0.3, curl: 0, stiff: 0.85, messy: 0.12 },
  curly: { name: 'Curly top', top: 6.5, side: 1.2, back: 1.2, fade: 0.8, comb: 'up', lift: 0.55, front: 0.2, curl: 0.7, coil: 1.6, stiff: 0.6, messy: 0.3 },
  long: { name: 'Shoulder length', top: 28, side: 26, back: 30, fade: 0, comb: 'part', lift: 0.05, front: 0, curl: 0, stiff: 0.2, messy: 0.12 },
  mullet: { name: 'Mullet', top: 4, side: 1.3, back: 20, fade: 0.4, comb: 'forward', lift: 0.25, front: 0.1, curl: 0.15, stiff: 0.35, messy: 0.4 },
  pixie: { name: 'Pixie', group: 'long', top: 5.5, side: 2.2, back: 2, fade: 0.25, comb: 'side', lift: 0.18, front: 0.15, curl: 0.05, stiff: 0.8, messy: 0.4, bang: 6, bangComb: 'side' },
  bob: { name: 'Bob', group: 'long', top: 17, side: 15, back: 13, fade: 0, comb: 'part', lift: 0.05, front: 0, curl: 0, stiff: 0.35, messy: 0.06 },
  bobbangs: { name: 'Bob + bangs', group: 'long', top: 17, side: 15, back: 13, fade: 0, comb: 'part', lift: 0.05, front: 0, curl: 0, stiff: 0.35, messy: 0.06, bang: 7.5, bangComb: 'blunt' },
  layers: { name: 'Long layers', group: 'long', top: 34, side: 30, back: 40, fade: 0, comb: 'part', lift: 0.06, front: 0, curl: 0.06, stiff: 0.2, messy: 0.22 },
  curtain: { name: 'Curtain bangs', group: 'long', top: 34, side: 30, back: 40, fade: 0, comb: 'part', lift: 0.06, front: 0, curl: 0.06, stiff: 0.2, messy: 0.18, bang: 10, bangComb: 'curtain' },
  waves: { name: 'Long waves', group: 'long', top: 36, side: 32, back: 42, fade: 0, comb: 'part', lift: 0.08, front: 0, curl: 0.75, wave: 7, stiff: 0.2, messy: 0.25 },
  ponytail: { name: 'Ponytail', group: 'long', top: 10, side: 10, back: 10, fade: 0, comb: 'tie', lift: 0, front: 0, curl: 0.04, stiff: 0.3, messy: 0.12, tie: 'pony', tieY: 4.5, tail: 28 },
  bun: { name: 'Top bun', group: 'long', top: 10, side: 10, back: 10, fade: 0, comb: 'tie', lift: 0, front: 0, curl: 0, stiff: 0.8, messy: 0.15, tie: 'bun', tieY: 11.5, tail: 16 },
};
STYLES.long.group = 'long';
STYLES.long.name = 'Shoulder length';

export const COLORS = {
  black: '#16110e', 'dark brown': '#3b2417', brown: '#6a4329', auburn: '#7c3218', blonde: '#c9a061',
  platinum: '#e7dcc2', grey: '#9a9a9a', red: '#a8321f', pink: '#e27aa8', blue: '#3a6fd8', green: '#3f9b5a',
};

// Deterministic random so the same style always looks the same.
function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

const _u = new THREE.Vector3();
const _c = new THREE.Vector3();

function nAt(p, out) {
  return out.set((p.x - SKULL.c.x) / (SKULL.r.x * SKULL.r.x), (p.y - SKULL.c.y) / (SKULL.r.y * SKULL.r.y), (p.z - SKULL.c.z) / (SKULL.r.z * SKULL.r.z)).normalize();
}

// Direction the barber combs the hair at point p (tangent to the head).
function combAt(style, p, n, out, comb = _c, mode = style.comb) {
  switch (mode) {
    case 'back': comb.set(0, 0.1, -1); break;
    case 'forward': comb.set(0, -0.15, 1); break;
    case 'side': comb.set(p.x < -2.6 ? -1 : 1, -0.1, 0.2); break;
    case 'part': comb.set(Math.sign(p.x || 1) * 0.9 * smooth(-9, -3, p.z), -0.5, p.z > 0 ? -0.15 : -0.35); break;
    case 'curtain': comb.set(Math.sign(p.x || 1) * 0.8, -0.55, 0.75); break;
    case 'blunt': comb.set(0, -0.6, 1); break;
    case 'tie': comb.copy(tiePoint(style)).sub(p); break;
    default: comb.copy(n);
  }
  if (mode === 'tie' || mode === 'curtain' || mode === 'blunt') {
    out.copy(comb).addScaledVector(n, -comb.dot(n));
    return out.lengthSq() < 1e-6 ? out.set(0, -1, 0) : out.normalize();
  }
  // the sides and back are always combed down a bit
  const wSide = 1 - smooth(3.5, 8.5, p.y);
  comb.lerp(_u.set(0, -1, p.z < -6 ? -0.2 : 0), wSide * (style.comb === 'up' ? 0.3 : 0.7));
  out.copy(comb).addScaledVector(n, -comb.dot(n));
  if (out.lengthSq() < 1e-4) out.set(0, -1, 0).addScaledVector(n, -n.y);
  return out.normalize();
}
export function tiePoint(st) {
  // on the back of the head (ponytail) or the crown (bun), just outside the skull
  const y = st.tieY ?? 4.5;
  const uy = (y - SKULL.c.y) / SKULL.r.y;
  const uz = -Math.sqrt(Math.max(0, 1 - uy * uy));
  return _t.set(0, y, SKULL.c.z + uz * SKULL.r.z * 1.04);
}
const _t = new THREE.Vector3();
const isBangRoot = (st, y, phi) => st.bang > 0 && Math.abs(phi) < 0.95 && y > 6.2;

// Push p out of the skull ellipsoid inflated by `off` (fraction of radius).
function collide(p, off) {
  _u.set((p.x - SKULL.c.x) / SKULL.r.x, (p.y - SKULL.c.y) / SKULL.r.y, (p.z - SKULL.c.z) / SKULL.r.z);
  const l = _u.length(), min = 1 + off;
  if (l < min && l > 1e-6) {
    _u.multiplyScalar(min / l);
    p.set(SKULL.c.x + _u.x * SKULL.r.x, SKULL.c.y + _u.y * SKULL.r.y, SKULL.c.z + _u.z * SKULL.r.z);
  }
}

function lengthAt(st, y, phi) {
  if (isBangRoot(st, y, phi)) return st.bang;
  const hl = hairline(phi);
  const wTop = smooth(5.2, 10, y);
  const wBack = smooth(0.2, 0.85, -Math.cos(phi));
  let len = mix(mix(st.side, st.back, wBack), st.top, wTop);
  if (st.fade > 0) {
    // short near the hairline, growing toward the parietal ridge
    const f = smooth(hl, hl + 3 + 3 * st.fade, y);
    len *= mix(1, 0.08 + 0.92 * f, st.fade);
  }
  return Math.max(len, 0.05);
}

// How much the scalp at point p (on the skull) is covered by hair: 0..1.
export function coverage(st, p) {
  if (!st) return 0;
  const phi = Math.atan2(p.x - SKULL.c.x, p.z - SKULL.c.z);
  const hl = hairline(phi);
  const edge = smooth(hl - 0.4, hl + 0.6, p.y);
  if (edge <= 0) return 0;
  const len = lengthAt(st, p.y, phi);
  return edge * smooth(0.0, 0.5, len) * 0.92;
}

// Ponytail / bun: comb every strand along the scalp to the tie point, then let it
// hang (ponytail) or wind around the tie (bun).
function growTied(st, root, rand, pts) {
  const T = tiePoint(st).clone();
  const q = root.clone(), n = new THREE.Vector3(), t = new THREE.Vector3(), dir = new THREE.Vector3();
  pts.push(q.x, q.y, q.z);
  let cnt = 1;
  for (let i = 0; i < 24 && q.distanceTo(T) > 1.2; i++) {
    nAt(q, n); combAt(st, q, n, t, _c, 'tie');
    const step = Math.min(1.2, q.distanceTo(T));
    q.addScaledVector(t, step);
    collide(q, 0.012);
    pts.push(q.x, q.y, q.z); cnt++;
  }
  // gather tightly at the tie
  const j = new THREE.Vector3((rand() - 0.5) * 1.2, (rand() - 0.5) * 1.2, (rand() - 0.5) * 0.6);
  q.copy(T).add(j);
  pts.push(q.x, q.y, q.z); cnt++;
  const tail = st.tail * (0.75 + rand() * 0.35);
  if (st.tie === 'pony') {
    dir.set(0, -0.35, -1).normalize();
    const segs = Math.ceil(tail / 1.6);
    // each strand keeps its own offset from the centre line, so the tail has volume
    const sa = rand() * Math.PI * 2, sr = Math.sqrt(rand());
    const c = T.clone();
    for (let i = 1; i <= segs; i++) {
      const f = i / segs;
      dir.y -= 0.22; dir.normalize();
      c.addScaledVector(dir, tail / segs);
      const r = sr * (0.7 + 2.0 * Math.sin(Math.min(1, f * 1.6) * Math.PI * 0.5)) * (1 - 0.35 * f * f);
      q.set(c.x + Math.cos(sa) * r, c.y + Math.sin(sa) * r * 0.5, c.z + Math.sin(sa) * r * 0.6);
      if (st.curl > 0) q.x += Math.sin(i * 1.7 + sa) * st.curl * 0.8;
      collide(q, 0.03);
      pts.push(q.x, q.y, q.z); cnt++;
    }
  } else {
    // bun: spiral around an axis pointing out of the head at the tie
    const axis = T.clone().sub(SKULL.c).normalize();
    const b1 = new THREE.Vector3().crossVectors(axis, new THREE.Vector3(1, 0, 0)).normalize();
    const b2 = new THREE.Vector3().crossVectors(axis, b1).normalize();
    const a0 = rand() * Math.PI * 2, R0 = 2.2 + rand() * 2.0, h0 = 1 + rand() * 3.2;
    const segs = 14;
    for (let i = 1; i <= segs; i++) {
      const a = a0 + i * 0.75;
      const r = R0 * Math.sin((i / segs) * Math.PI * 0.9 + 0.3);
      q.copy(T).addScaledVector(axis, 1.2 + h0 * (i / segs)).addScaledVector(b1, Math.cos(a) * r).addScaledVector(b2, Math.sin(a) * r);
      pts.push(q.x, q.y, q.z); cnt++;
    }
  }
  return cnt;
}

export class Hair {
  constructor() {
    this.geom = new THREE.BufferGeometry();
    // Strand shading (Kajiya-Kay): light along each hair's direction, two highlights
    // (a white sheen and a softer coloured one), so hair shows texture and shine.
    // WebGL lines are 1 device pixel, which reads thin on a 3x phone screen, so the
    // same strands are drawn twice more, nudged a fraction of a pixel (~3 px wide).
    this.px = { value: new THREE.Vector2(0.004, 0.002) };
    this.mat = hairMaterial(this.px, 0, 0);
    this.mesh = new THREE.LineSegments(this.geom, this.mat);
    this.mesh.frustumCulled = false;
    this.extra = [[1, 0], [0, 1]].map(([ax, ay]) => {
      const l = new THREE.LineSegments(this.geom, hairMaterial(this.px, ax, ay));
      l.frustumCulled = false;
      this.mesh.add(l);
      return l;
    });
    this.style = null;
    this.prevQ = new THREE.Quaternion();
    this.gravity = new THREE.Vector3(0, -1, 0);
  }

  build(style, colorHex, density = 1) {
    this.style = style;
    const rand = rng(1234);
    const isLong = style.top > 12 || style.back > 12 || !!style.tie;
    this.isLong = isLong;
    const N = Math.round((isLong ? (style.wave ? 4800 : 8000) : style.coil ? 9000 : 15000) * density);
    const col = new THREE.Color(colorHex);
    const roots = [], counts = [], bangOf = [];
    const pts = [];
    const n = new THREE.Vector3(), t = new THREE.Vector3(), comb = new THREE.Vector3();
    const p = new THREE.Vector3(), dir = new THREE.Vector3(), b1 = new THREE.Vector3(), b2 = new THREE.Vector3();
    let tries = 0;
    while (roots.length < N && tries < N * 8) {
      tries++;
      // uniform direction on the sphere -> point on ellipsoid
      const zz = rand() * 2 - 1, a = rand() * Math.PI * 2, rr = Math.sqrt(1 - zz * zz);
      _u.set(rr * Math.cos(a), zz, rr * Math.sin(a));
      p.set(SKULL.c.x + _u.x * SKULL.r.x, SKULL.c.y + _u.y * SKULL.r.y, SKULL.c.z + _u.z * SKULL.r.z);
      const phi = Math.atan2(p.x - SKULL.c.x, p.z - SKULL.c.z);
      const hl = hairline(phi);
      // fringes root a little lower and denser, so no bare strip shows above them
      const fringe = style.bang > 0 && Math.abs(phi) < 0.95;
      if (p.y < hl - (fringe ? 0.6 : 0) + (rand() - 0.5) * 0.5) continue;
      const bangRoot = isBangRoot(style, p.y, phi);
      const mode = bangRoot ? style.bangComb : style.comb;
      let len = lengthAt(style, p.y, phi) * (1 + (rand() - 0.5) * 0.25 * (1 + style.messy));
      // ellipsoid normal
      n.set(_u.x / SKULL.r.x, _u.y / SKULL.r.y, _u.z / SKULL.r.z).normalize();
      if (style.tie && !bangRoot) {
        const start = pts.length / 3;
        const cnt = growTied(style, p, rand, pts);
        roots.push(start); counts.push(cnt); bangOf.push(0);
        continue;
      }
      combAt(style, p, n, t, comb, mode);
      const wFront = smooth(-3, 3, p.z) * smooth(5, 9, p.y);
      const lift = clamp(style.lift + style.front * wFront + (rand() - 0.5) * 0.3 * style.messy, 0, 1);
      dir.copy(t).multiplyScalar(1 - lift).addScaledVector(n, lift).normalize();
      dir.x += (rand() - 0.5) * style.messy * 0.5; dir.z += (rand() - 0.5) * style.messy * 0.5; dir.normalize();
      const coiled = style.coil > 0;
      const segs = coiled ? clamp(Math.ceil(len / (style.coil > 3 ? 0.6 : 0.3)), 4, 60) : clamp(Math.ceil(len / 0.8), 2, 16);
      const bend = 0.45 * (1 - lift);
      const seg = len / segs;
      const layer = 0.01 + rand() * 0.035;
      const start = pts.length / 3;
      pts.push(p.x, p.y, p.z);
      const q = p.clone();
      b1.crossVectors(dir, n).normalize(); b2.crossVectors(dir, b1).normalize();
      // coils clump: neighbouring roots share a phase so curls read as ringlets
      const phase = coiled ? (Math.floor(p.x * 1.2) * 1.7 + Math.floor(p.y * 1.2) * 2.3 + Math.floor(p.z * 1.2) * 3.1) % 6.283 + rand() * 0.5 : rand() * 6.28;
      const curlR = coiled ? style.curl * (0.55 + rand() * 0.35) * (style.coil > 3 ? 0.9 : 0.95) : style.curl * (0.35 + rand() * 0.3);
      const pitch = (style.coil || 3) * (0.8 + rand() * 0.4);
      const axis = p.clone();
      const wPhase = Math.atan2(p.x, p.z) * 1.2 + p.y * 0.05; // neighbours wave together
      for (let i = 1; i <= segs; i++) {
        const f = i / segs;
        // gravity bends the strand more the longer it is and the further from the root
        const g = isLong ? 0.55 : 0.12 * (1 - style.stiff * 0.7);
        dir.y -= g * seg * 0.35 * (0.3 + f);
        // strands lie down along the comb direction as they grow
        const cq = coiled ? axis : q;
        nAt(cq, n); combAt(style, cq, n, t, comb, mode);
        dir.lerp(t, bangRoot ? 0.6 : bend).normalize();
        if (coiled) {
          // a real coil: walk a centre line, sit the strand on a helix round it
          axis.addScaledVector(dir, seg);
          b1.crossVectors(dir, n); if (b1.lengthSq() < 1e-6) b1.set(1, 0, 0); b1.normalize(); b2.crossVectors(dir, b1).normalize();
          const ang = phase + (i * seg / pitch) * 6.283;
          const r = curlR * Math.min(1, i / 3);
          q.copy(axis).addScaledVector(b1, Math.cos(ang) * r).addScaledVector(b2, Math.sin(ang) * r);
          collide(axis, layer + f * 0.02 * (isLong ? 1 : 0.4) + curlR / 9); // margin is in skull radii, not cm
        } else q.addScaledVector(dir, seg);
        if (style.wave) { /* added after growth */ } else if (!coiled && curlR > 0) {
          const ang = phase + i * 1.9;
          q.addScaledVector(b1, Math.cos(ang) * curlR).addScaledVector(b2, Math.sin(ang) * curlR);
        }
        collide(q, layer + f * 0.02 * (isLong ? 1 : 0.4));
        // keep fringes off the eyes
        const minY = bangRoot ? 4.9 : 5.2;
        if (q.z > 1.5 && q.y < minY && Math.abs(q.x) < 7.2) q.y = minY;
        pts.push(q.x, q.y, q.z);
      }
      let cnt = segs + 1;
      if (style.wave) cnt = waveStrand(pts, start, cnt, style.wave, wPhase, b1);
      roots.push(start);
      counts.push(cnt);
      bangOf.push(bangRoot ? 1 : 0);
    }
    clumpAndFly(style, isLong, pts, roots, counts, rand);
    // one hidden point past every tip, so the shader always has a "next" point
    // to take the strand's direction from (keeps tips shaded right)
    const out = [], roots2 = [];
    for (let s = 0; s < roots.length; s++) {
      const r0 = roots[s], cnt = counts[s];
      roots2.push(out.length / 3);
      for (let i = 0; i < cnt * 3; i++) out.push(pts[r0 * 3 + i]);
      const t = (r0 + cnt - 1) * 3, q = cnt > 1 ? t - 3 : t;
      for (let c = 0; c < 3; c++) out.push(2 * pts[t + c] - pts[q + c] + (cnt > 1 ? 0 : 0.1));
    }
    out.push(0, 0, 0); // padding read by the last "next" lookup
    roots.length = 0; roots.push(...roots2);
    const P = new Float32Array(out);
    const C = new Float32Array(P.length);
    const idx = [];
    const stiffK = new Float32Array(P.length / 3);
    const restLen = new Float32Array(P.length / 3);
    const hsl = {}; col.getHSL(hsl);
    const c = new THREE.Color();
    for (let s = 0; s < roots.length; s++) {
      const r0 = roots[s], cnt = counts[s];
      const tint = (rand() - 0.5) * 0.12;
      for (let i = 0; i < cnt; i++) {
        const k = r0 + i, f = cnt > 1 ? i / (cnt - 1) : 0;
        c.setHSL(hsl.h, clamp(hsl.s + tint * 0.5, 0, 1), clamp(hsl.l * (0.55 + 0.75 * f) + tint * 0.25 + 0.02, 0, 0.95));
        C[k * 3] = c.r; C[k * 3 + 1] = c.g; C[k * 3 + 2] = c.b;
        stiffK[k] = i === 0 ? 1 : mix(0.5, 0.012, Math.pow(f, 0.6)) * (0.25 + 0.75 * style.stiff) * (isLong && !style.tie && !bangOf[s] ? 0.75 : 1) + (isLong ? 0 : 0.25); // long hair: a looser pull back to shape, so it flows
        if (bangOf[s] && i > 0) stiffK[k] = Math.max(stiffK[k], 0.1); // a fringe falls back into place
        if (style.coil && !style.wave) stiffK[k] = Math.max(stiffK[k], 0.7); // springy coils keep their shape
        if (i > 0) {
          idx.push(k - 1, k);
          restLen[k] = Math.hypot(P[k * 3] - P[k * 3 - 3], P[k * 3 + 1] - P[k * 3 - 2], P[k * 3 + 2] - P[k * 3 - 1]);
        }
      }
    }
    this.rest = P;
    this.pos = P.slice();
    this.prev = P.slice();
    this.stiffK = stiffK;
    this.restLen = restLen;
    this.roots = roots;
    this.counts = counts;
    this.geom.dispose();
    this.geom = new THREE.BufferGeometry();
    // position and the next point share one buffer: one upload per frame
    this.posBuf = new THREE.InterleavedBuffer(this.pos, 3);
    this.posBuf.setUsage(THREE.DynamicDrawUsage);
    this.posAttr = this.posBuf;
    this.geom.setAttribute('position', new THREE.InterleavedBufferAttribute(this.posBuf, 3, 0));
    this.geom.setAttribute('nextPos', new THREE.InterleavedBufferAttribute(this.posBuf, 3, 3));
    this.geom.setAttribute('color', new THREE.BufferAttribute(C, 3));
    this.geom.setIndex(idx);
    this.mesh.geometry = this.geom;
    for (const l of this.extra) l.geometry = this.geom;
    this.strandCount = roots.length;
  }

  // headQ: current head rotation (world). Points live in head space; when the head
  // turns we counter-rotate them so they keep their momentum in the world.
  setClip(planes) { for (const m of [this.mat, ...this.extra.map((l) => l.material)]) { m.clippingPlanes = planes; m.clipping = true; } }
  // width of the extra strokes, in CSS pixels of the canvas
  setPixel(w, h, k = 0.75) { this.px.value.set((2 / w) * k, (2 / h) * k); }

  step(headQ, dt = 1 / 60) {
    if (!this.pos) return;
    const Q = new THREE.Quaternion().copy(headQ).invert().multiply(this.prevQ);
    this.prevQ.copy(headQ);
    const m = new THREE.Matrix3().setFromMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(Q));
    const e = m.elements;
    const gl = new THREE.Vector3(0, -1, 0).applyQuaternion(_q.copy(headQ).invert());
    const gx = (gl.x - 0) * 0.06, gy = (gl.y + 1) * 0.06, gz = gl.z * 0.06;
    const { pos, prev, rest, stiffK, restLen } = this;
    const n = pos.length / 3;
    const big = Math.abs(1 - Q.w) > 1e-7;
    for (let k = 0; k < n; k++) {
      const i = k * 3;
      if (stiffK[k] >= 1) { pos[i] = rest[i]; pos[i + 1] = rest[i + 1]; pos[i + 2] = rest[i + 2]; prev[i] = pos[i]; prev[i + 1] = pos[i + 1]; prev[i + 2] = pos[i + 2]; continue; }
      let x = pos[i], y = pos[i + 1], z = pos[i + 2];
      let px = prev[i], py = prev[i + 1], pz = prev[i + 2];
      if (big) {
        // three.js Matrix3.elements is column-major
        const nx = e[0] * x + e[3] * y + e[6] * z, ny = e[1] * x + e[4] * y + e[7] * z, nz = e[2] * x + e[5] * y + e[8] * z;
        const qx = e[0] * px + e[3] * py + e[6] * pz, qy = e[1] * px + e[4] * py + e[7] * pz, qz = e[2] * px + e[5] * py + e[8] * pz;
        x = nx; y = ny; z = nz; px = qx; py = qy; pz = qz;
      }
      const dmp = this.isLong ? 0.94 : 0.9; // long hair keeps swinging a little longer
      let vx = (x - px) * dmp, vy = (y - py) * dmp, vz = (z - pz) * dmp;
      const vm = Math.hypot(vx, vy, vz);
      if (vm > 1.5) { const g = 1.5 / vm; vx *= g; vy *= g; vz *= g; } // no strand outruns a fast head shake
      prev[i] = x; prev[i + 1] = y; prev[i + 2] = z;
      const s = stiffK[k];
      x += vx + gx + (rest[i] - x) * s;
      y += vy + gy + (rest[i + 1] - y) * s;
      z += vz + gz + (rest[i + 2] - z) * s;
      pos[i] = x; pos[i + 1] = y; pos[i + 2] = z;
    }
    // head space <-> world (body) space, for resting on the neck and shoulders
    const W = new THREE.Matrix4().makeRotationFromQuaternion(headQ).elements;
    const body = this.body !== false && this.isLong;
    const ftl = this.isLong ? 0.82 : 0.9;
    // length constraints, root -> tip, then collision
    for (let s = 0; s < this.roots.length; s++) {
      const r0 = this.roots[s], cnt = this.counts[s];
      for (let j = 1; j < cnt; j++) {
        const k = r0 + j, i = k * 3, a = i - 3;
        const ox = pos[i], oy = pos[i + 1], oz = pos[i + 2];
        let dx = pos[i] - pos[a], dy = pos[i + 1] - pos[a + 1], dz = pos[i + 2] - pos[a + 2];
        const d = Math.hypot(dx, dy, dz) || 1e-6;
        const f = restLen[k] / d;
        pos[i] = pos[a] + dx * f; pos[i + 1] = pos[a + 1] + dy * f; pos[i + 2] = pos[a + 2] + dz * f;
        // skull collision
        const ux = (pos[i] - SKULL.c.x) / SKULL.r.x, uy = (pos[i + 1] - SKULL.c.y) / SKULL.r.y, uz = (pos[i + 2] - SKULL.c.z) / SKULL.r.z;
        const l = Math.hypot(ux, uy, uz);
        if (l < 1.01) {
          const g = 1.01 / l;
          pos[i] = SKULL.c.x + ux * g * SKULL.r.x; pos[i + 1] = SKULL.c.y + uy * g * SKULL.r.y; pos[i + 2] = SKULL.c.z + uz * g * SKULL.r.z;
        }
        if (body) bodyCollide(pos, i, W);
        // follow-the-leader damping: most of a correction must not turn into speed
        prev[i] += (pos[i] - ox) * ftl; prev[i + 1] += (pos[i + 1] - oy) * ftl; prev[i + 2] += (pos[i + 2] - oz) * ftl;
      }
      const t = (r0 + cnt - 1) * 3, ph = t + 3, q = cnt > 1 ? t - 3 : t;
      pos[ph] = 2 * pos[t] - pos[q]; pos[ph + 1] = 2 * pos[t + 1] - pos[q + 1]; pos[ph + 2] = 2 * pos[t + 2] - pos[q + 2];
    }
    this.posAttr.needsUpdate = true;
  }
}
const _q = new THREE.Quaternion();

// Resample a grown strand finely, then lay soft S-waves along it (offsets that
// rise and fall with distance, so they never pile up). Returns the new count.
function waveStrand(pts, start, cnt, lambda, phase, side) {
  const src = pts.splice(start * 3, cnt * 3);
  const cum = [0];
  for (let i = 1; i < cnt; i++) cum.push(cum[i - 1] + Math.hypot(src[i * 3] - src[i * 3 - 3], src[i * 3 + 1] - src[i * 3 - 2], src[i * 3 + 2] - src[i * 3 - 1]));
  const L = cum[cnt - 1];
  const n = Math.max(2, Math.min(56, Math.ceil(L / 0.65)));
  let j = 0;
  for (let k = 0; k < n; k++) {
    const d = (k / (n - 1)) * L;
    while (j < cnt - 2 && cum[j + 1] < d) j++;
    const t = (d - cum[j]) / Math.max(1e-6, cum[j + 1] - cum[j]);
    const amp = Math.sin((d / lambda) * 6.283 + phase) * 1.0 * Math.min(1, d / 7);
    for (let c = 0; c < 3; c++) {
      const sc = c === 0 ? side.x : c === 1 ? side.y : side.z;
      pts.push(src[j * 3 + c] + (src[j * 3 + 3 + c] - src[j * 3 + c]) * t + sc * amp);
    }
  }
  return n;
}

function hairMaterial(px, ax, ay) {
  return new THREE.ShaderMaterial({
    uniforms: { uPx: px, uOff: { value: new THREE.Vector2(ax, ay) } },
    vertexColors: true, transparent: true, clipping: true,
    vertexShader: `
      #include <common>
      #include <clipping_planes_pars_vertex>
      attribute vec3 nextPos;
      uniform vec2 uPx; uniform vec2 uOff;
      varying vec3 vCol; varying vec3 vT; varying vec3 vPos;
      void main() {
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        vec3 nx = (modelViewMatrix * vec4(nextPos, 1.0)).xyz;
        vT = nx - mvPosition.xyz;
        vCol = color; vPos = mvPosition.xyz;
        gl_Position = projectionMatrix * mvPosition;
        gl_Position.xy += uOff * uPx * gl_Position.w;
        #include <clipping_planes_vertex>
      }`,
    fragmentShader: `
      #include <common>
      #include <clipping_planes_pars_fragment>
      varying vec3 vCol; varying vec3 vT; varying vec3 vPos;
      void main() {
        #include <clipping_planes_fragment>
        vec3 T = normalize(vT + vec3(1e-6));
        vec3 V = normalize(-vPos);
        vec3 L1 = normalize(vec3(0.45, 0.85, 0.55));   // key light, up and to the right
        vec3 L2 = normalize(vec3(-0.6, 0.2, 0.4));     // soft fill
        float d1 = sqrt(max(0.0, 1.0 - pow(dot(T, L1), 2.0)));
        float d2 = sqrt(max(0.0, 1.0 - pow(dot(T, L2), 2.0)));
        vec3 H = normalize(L1 + V);
        float th = dot(T, H);
        float s1 = pow(sqrt(max(0.0, 1.0 - pow(th + 0.12, 2.0))), 90.0);  // white sheen
        float s2 = pow(sqrt(max(0.0, 1.0 - pow(th - 0.16, 2.0))), 22.0);  // coloured, wider
        vec3 c = vCol * (0.28 + 0.62 * d1 + 0.22 * d2) + vec3(0.15) * s1 + vCol * 0.55 * s2;
        gl_FragColor = vec4(c, 0.95);
        #include <colorspace_fragment>
      }`,
  });
}

// Real hair clumps: neighbouring strands share a path toward their tips. A few
// flyaways break the outline so it doesn't look like a helmet.
function clumpAndFly(style, isLong, pts, roots, counts, rand) {
  if (style.coil && !style.wave) return; // coils are their own clumps
  const amt = style.clump ?? (isLong ? 0.55 : 0.4);
  const cell = isLong ? 1.6 : 1.1;
  const guides = new Map();
  for (let s = 0; s < roots.length; s++) {
    const r0 = roots[s] * 3, cnt = counts[s];
    const key = Math.floor(pts[r0] / cell) + ',' + Math.floor(pts[r0 + 1] / cell) + ',' + Math.floor(pts[r0 + 2] / cell);
    const g = guides.get(key);
    if (!g) { guides.set(key, s); continue; }
    const g0 = roots[g] * 3, gc = counts[g];
    if (gc < 2 || cnt < 2) continue;
    // pull toward the guide strand's shape, offset to start at our own root
    const ox = pts[r0] - pts[g0], oy = pts[r0 + 1] - pts[g0 + 1], oz = pts[r0 + 2] - pts[g0 + 2];
    // only clump strands that already go the same way (a bang next to a side strand doesn't)
    const te = (r0 + (cnt - 1) * 3), ge = (g0 + (gc - 1) * 3);
    const tipGap = Math.hypot(pts[te] - pts[ge] - ox, pts[te + 1] - pts[ge + 1] - oy, pts[te + 2] - pts[ge + 2] - oz);
    let len = 0; for (let i = 1; i < cnt; i++) len += Math.hypot(pts[r0 + i * 3] - pts[r0 + i * 3 - 3], pts[r0 + i * 3 + 1] - pts[r0 + i * 3 - 2], pts[r0 + i * 3 + 2] - pts[r0 + i * 3 - 1]);
    if (tipGap > Math.max(1.2, len * 0.35)) continue;
    const a = amt * (0.7 + rand() * 0.5);
    for (let i = 1; i < cnt; i++) {
      const f = i / (cnt - 1), gi = f * (gc - 1), j = Math.floor(gi), t = gi - j, j2 = Math.min(gc - 1, j + 1);
      const w = a * Math.pow(f, 1.1), keepRoot = 1 - f * 0.85; // tips meet, roots stay spread
      for (let c = 0; c < 3; c++) {
        const gp = pts[g0 + j * 3 + c] * (1 - t) + pts[g0 + j2 * 3 + c] * t;
        const target = gp + (c === 0 ? ox : c === 1 ? oy : oz) * keepRoot;
        pts[r0 + i * 3 + c] += (target - pts[r0 + i * 3 + c]) * w;
      }
    }
  }
  // flyaways: ~2.5% of strands drift off their clump near the tip
  for (let s = 0; s < roots.length; s++) {
    if (rand() > 0.025) continue;
    const r0 = roots[s] * 3, cnt = counts[s];
    const dx = rand() - 0.5, dy = rand() * 0.4, dz = rand() - 0.5;
    const mag = (isLong ? 0.8 : 0.6) * (0.5 + rand());
    for (let i = 1; i < cnt; i++) {
      const f = i / Math.max(1, cnt - 1), k = mag * f * f;
      pts[r0 + i * 3] += dx * k; pts[r0 + i * 3 + 1] += dy * k; pts[r0 + i * 3 + 2] += dz * k;
    }
  }
}

// Neck and shoulders, in world space (they don't turn with the head). W is the
// head rotation (column-major); points are in head space.
function bodyCollide(pos, i, W) {
  const x = pos[i], y = pos[i + 1], z = pos[i + 2];
  let wx = W[0] * x + W[4] * y + W[8] * z, wy = W[1] * x + W[5] * y + W[9] * z, wz = W[2] * x + W[6] * y + W[10] * z;
  if (wy > -7) return;
  let hit = false;
  // neck: a cylinder under the head
  const nx = wx, nz = wz + 4.6, nr = Math.hypot(nx, nz);
  if (wy > -20 && nr < 5.9) { const g = 5.9 / (nr || 1e-6); wx = nx * g; wz = nz * g - 4.6; hit = true; }
  // shoulders: a sloping surface from the neck out to the arms
  const ax = Math.abs(wx);
  if (ax > 5 && wz > -13 && wz < 5) {
    const top = -12.5 - 0.012 * (ax - 5) * (ax - 5);
    if (wy < top && wy > top - 4) { wy = top; hit = true; }
  }
  if (!hit) return;
  // back to head space (transpose)
  pos[i] = W[0] * wx + W[1] * wy + W[2] * wz;
  pos[i + 1] = W[4] * wx + W[5] * wy + W[6] * wz;
  pos[i + 2] = W[8] * wx + W[9] * wy + W[10] * wz;
}
