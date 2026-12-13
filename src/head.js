// The 3D you: a face mesh textured with your own camera frame, a skull that
// tucks in behind it, ears, neck, shoulders, and strand hair on top.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CANON, TRIS } from './canon.js';
import { SKULL, Hair, coverage } from './hair.js';

export class HeadScene {
  constructor(canvas) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(30, 1, 1, 500);
    this.camera.position.set(0, 2, 88);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.target.set(0, -4, -3);
    this.controls.enableDamping = true;
    this.controls.enablePan = false;
    this.controls.minDistance = 35;
    this.controls.maxDistance = 140;

    this.scene.add(new THREE.HemisphereLight(0xffffff, 0xd8cfc4, 2.1));
    const key = new THREE.DirectionalLight(0xffffff, 1.1);
    key.position.set(30, 40, 60);
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(0xfff1e0, 0.7);
    rim.position.set(-40, 20, -50);
    this.scene.add(rim);

    this.root = new THREE.Group(); // follows your head pose
    this.scene.add(this.root);
    this.headQ = new THREE.Quaternion();

    this.skin = new THREE.Color('#c99a7a');
    this.hairTone = new THREE.Color('#2a1d14');
    this.style = null;
    this.hairColor = '#16110e';

    this._buildFace();
    this._buildSkull();
    this._buildBody();
    this.hair = new Hair();
    // long hair stops where the photo of your body fades out
    this.renderer.localClippingEnabled = true;
    this.hairClip = [new THREE.Plane(new THREE.Vector3(0, 1, 0), 33)];
    this.hair.setClip(this.hairClip);
    this.root.add(this.hair.mesh);
    this.resize();
  }

  _buildFace() {
    const g = new THREE.BufferGeometry();
    this.facePos = new Float32Array(CANON);
    g.setAttribute('position', new THREE.BufferAttribute(this.facePos, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(468 * 2), 2));
    g.setIndex(new THREE.BufferAttribute(TRIS, 1));
    // edge weight: 0 on the outer contour -> 1 three rings in, used to blend into skin
    const nb = Array.from({ length: 468 }, () => new Set());
    const cnt = new Map();
    for (let i = 0; i < TRIS.length; i += 3) {
      const t = [TRIS[i], TRIS[i + 1], TRIS[i + 2]];
      for (let k = 0; k < 3; k++) {
        const a = t[k], b = t[(k + 1) % 3];
        nb[a].add(b); nb[b].add(a);
        const key = a < b ? a * 1000 + b : b * 1000 + a;
        cnt.set(key, (cnt.get(key) || 0) + 1);
      }
    }
    const ring = new Array(468).fill(99);
    const q = [];
    for (const [key, c] of cnt) if (c === 1) { const a = Math.floor(key / 1000), b = key % 1000; ring[a] = 0; ring[b] = 0; q.push(a, b); }
    while (q.length) { const a = q.shift(); for (const b of nb[a]) if (ring[b] > ring[a] + 1) { ring[b] = ring[a] + 1; q.push(b); } }
    this.ring = ring;
    const edge = new Float32Array(468);
    for (let i = 0; i < 468; i++) {
      // fade to skin only along the forehead and temples; the jaw meets your real
      // neck from the photo, which already matches
      const y = CANON[i * 3 + 1];
      const low = Math.min(1, Math.max(0, (-y - 1) / 4));
      edge[i] = 1; void low; // real hair is masked out of the photos now, so no fade is needed
    }
    g.setAttribute('edge', new THREE.BufferAttribute(edge, 1));
    // the face's outer rings dissolve into the head behind it, so it doesn't read as a mask
    const rim = new Float32Array(468);
    for (let i = 0; i < 468; i++) rim[i] = Math.min(1, ring[i] / 2.5);
    g.setAttribute('rim', new THREE.BufferAttribute(rim, 1));
    // how much the new cut covers each face point (top of the forehead under a fringe):
    // painted hair-coloured so bits of forehead can't poke through the hair as skin blobs
    g.setAttribute('cov', new THREE.BufferAttribute(new Float32Array(468), 1));
    g.computeVertexNormals();
    this.faceGeom = g;
    this.faceMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.75, metalness: 0 });
    this.faceMat.onBeforeCompile = (sh) => {
      sh.uniforms.skinTone = { value: this.skin };
      sh.uniforms.hairTone = { value: this.hairTone };
      this._faceShader = sh;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float edge;\nattribute float rim;\nattribute float cov;\nvarying float vEdge;\nvarying float vRim;\nvarying float vCov;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvEdge = edge;\nvRim = rim;\nvCov = cov;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vEdge;\nvarying float vRim;\nvarying float vCov;\nuniform vec3 skinTone;\nuniform vec3 hairTone;')
        .replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.rgb = mix(skinTone, diffuseColor.rgb, smoothstep(0.0, 1.0, vEdge));\ndiffuseColor.rgb = mix(diffuseColor.rgb, hairTone, vCov);');
    };
    this.face = new THREE.Mesh(g, this.faceMat);
    this.root.add(this.face);
  }

  _buildSkull() {
    const g = new THREE.SphereGeometry(1, 96, 72);
    const p = g.attributes.position;
    this.skullBase = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      // taper the lower half toward the jaw and neck
      const lo = Math.max(0, -p.getY(i));
      this.skullBase[i * 3] = SKULL.c.x + p.getX(i) * SKULL.r.x * (1 - 0.42 * lo * lo);
      this.skullBase[i * 3 + 1] = SKULL.c.y + p.getY(i) * SKULL.r.y;
      this.skullBase[i * 3 + 2] = SKULL.c.z + p.getZ(i) * SKULL.r.z * (1 - 0.3 * lo * lo);
    }
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(p.count * 3), 3));
    this.skullGeom = g;
    this.skull = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }));
    this.root.add(this.skull);
  }

  _buildBody() {
    this.skinMat = new THREE.MeshStandardMaterial({ color: this.skin, roughness: 0.8 });
    const ear = new THREE.SphereGeometry(1, 24, 16);
    this.ears = [];
    ear.setAttribute('color', new THREE.BufferAttribute(new Float32Array(ear.attributes.position.count * 3).fill(1), 3));
    for (const s of [-1, 1]) {
      const e = new THREE.Mesh(ear.clone(), this.skinMat);
      this.ears.push(e);
      e.scale.set(0.75, 2.3, 1.35);
      e.position.set(s * 7.6, 1.3, -4.6);
      e.rotation.y = s * 0.35;
      this.root.add(e);
    }
    // neck follows the head a little; body stays put
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(5.0, 5.9, 13, 40, 1, true), this.skinMat);
    neck.position.set(0, -10.5, -4.6);
    this.neck = neck;
    this.scene.add(neck);
    const shirt = new THREE.MeshStandardMaterial({ color: '#f4f1ec', roughness: 0.95 });
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(8.5, 24, 16, 48), shirt);
    torso.rotation.z = Math.PI / 2;
    torso.scale.set(1, 1, 0.55);
    torso.position.set(0, -24.5, -5);
    this.scene.add(torso);
    const collar = new THREE.Mesh(new THREE.TorusGeometry(5.9, 0.7, 12, 40), shirt);
    collar.rotation.x = Math.PI / 2;
    collar.position.set(0, -16.4, -4.6);
    this.scene.add(collar);
    this.shirtMat = shirt;
    this.clayBody = [torso, collar];
    this.bust = null;
  }

  // Your real neck and shoulders: a curved sheet below the head, textured by
  // projecting the front photo onto it, cut out with the person mask so the
  // silhouette is your own. Its back side is your shirt colour.
  setBody(front, mask, shirt) {
    if (this.bust) { this.scene.remove(this.bust); this.bust.geometry.dispose(); this.bust.material.dispose(); this.bust = null; }
    for (const m of this.clayBody) m.visible = true;
    if (shirt) this.shirtMat.color.copy(shirt);
    this.hairClip[0].constant = 33;
    if (!front || !mask) return;
    const NX = 60, NY = 60, X = 30, Y0 = 4, Y1 = -46;
    const g = new THREE.PlaneGeometry(2 * X, Y0 - Y1, NX, NY);
    const p = g.attributes.position, uv = g.attributes.uv;
    const { s, R, t } = front.T;
    const w = front.img.width, h = front.img.height;
    const inside = new Float32Array(p.count);
    let lowest = 0;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i) + (Y0 + Y1) / 2;
      const ax = Math.abs(x) / X;
      // chest forward, shoulders curving back, neck column set back
      const shoulderDrop = Math.max(0, -y - 14) / 30;
      let z = -1.5 - 11 * ax * ax - 3.5 * (1 - shoulderDrop) * Math.exp(-((x / 6) ** 2)) * (y > -16 ? 1 : 0);
      if (y > -16 && Math.abs(x) < 7) z = -4.6 + Math.sqrt(Math.max(0, 36 - x * x)) * 0.95; // neck front
      p.setXYZ(i, x, y, z);
      // canonical -> camera image (inverse of the face fit), as the photo saw it
      const cx = (x - t[0]) / s, cy = (y - t[1]) / s, cz = (z - t[2]) / s;
      const px = R[0] * cx + R[3] * cy + R[6] * cz, py = R[1] * cx + R[4] * cy + R[7] * cz;
      const u = px / w, v = -py / h;
      uv.setXY(i, u, 1 - v);
      // soft top edge so the shoulders don't end in a straight cut
      const ax2 = Math.abs(x);
      const topY = -6 + 10 * Math.min(1, Math.max(0, (ax2 - 8.5) / 4)); // sides go up to the shoulders' real height
      const top = Math.min(1, Math.max(0, (topY - y) / 1.5));
      const bottom = Math.min(1, Math.max(0, (0.985 - v) / 0.12)); // fade where the photo ends
      const sides = Math.min(1, Math.max(0, Math.min(u, 1 - u) / 0.04));
      inside[i] = (u > 0.002 && u < 0.998 && v > 0.002 && v < 0.995 ? 1 : 0) * top * bottom * sides;
      if (Math.abs(x) < 12 && inside[i] > 0.6) lowest = Math.min(lowest, y);
    }
    // long hair ends where the photo of your body ends, not in mid-air below it
    this.hairClip[0].constant = -Math.max(-46, lowest) - 1;
    g.setAttribute('inside', new THREE.BufferAttribute(inside, 1));
    g.computeVertexNormals();
    const img = new THREE.CanvasTexture(front.img); img.colorSpace = THREE.SRGBColorSpace;
    const mk = new THREE.CanvasTexture(mask);
    const back = (shirt || new THREE.Color('#888')).clone();
    const mat = new THREE.ShaderMaterial({
      uniforms: { img: { value: img }, mask: { value: mk }, back: { value: back } },
      vertexShader: 'attribute float inside; varying vec2 vUv; varying float vIn; varying vec3 vN; void main(){ vUv=uv; vIn=inside; vN=normalize(normalMatrix*normal); vec4 mv=modelViewMatrix*vec4(position,1.); vec4 p0=projectionMatrix*mv; vec4 p1=projectionMatrix*vec4(mv.xy, mv.z-4.5, 1.); gl_Position=vec4(p0.xy/p0.w*p1.w, p1.z, p1.w); }', // depth pushed back: hair resting on your shoulders stays in front
      fragmentShader: `uniform sampler2D img; uniform sampler2D mask; uniform vec3 back; varying vec2 vUv; varying float vIn; varying vec3 vN;
        void main(){
          float a = texture2D(mask, vUv).a * smoothstep(0.0, 1.0, vIn);
          if (a < 0.05) discard;
          vec3 c = gl_FrontFacing ? texture2D(img, vUv).rgb : back * (0.55 + 0.45 * abs(vN.y));
          gl_FragColor = vec4(c, smoothstep(0.05, 0.6, a));
          #include <colorspace_fragment>
        }`,
      side: THREE.DoubleSide, transparent: true, depthWrite: true,
    });
    this.bust = new THREE.Mesh(g, mat);
    this.bust.renderOrder = -1;
    this.scene.add(this.bust);
    for (const m of this.clayBody) m.visible = false;
  }

  // Small picture of a style on your head, for the gallery.
  thumb(style, color, W = 220, H = 260) {
    const keep = { style: this.style, color: this.hairColor };
    // separate hair so the main view never flickers
    if (!this.thumbHair) { this.thumbHair = new Hair(); this.thumbHair.setClip(this.hairClip); this.thumbHair.setPixel(W, H, 0.6); this.thumbHair.mesh.visible = false; this.root.add(this.thumbHair.mesh); }
    this.thumbHair.build(style, color, 0.6);
    const col = this.skullGeom.attributes.color;
    const saved = col.array.slice();
    this.style = style; this.hairColor = color; this.paintSkull();
    this.hair.mesh.visible = false; this.thumbHair.mesh.visible = true;
    const rt = this._thumbRT || (this._thumbRT = new THREE.WebGLRenderTarget(W, H, { samples: 4 }));
    rt.texture.colorSpace = THREE.SRGBColorSpace;
    const cam = this._thumbCam || (this._thumbCam = new THREE.PerspectiveCamera(28, W / H, 1, 400));
    const a = 0.45;
    cam.position.set(Math.sin(a) * 74, 4, -3 + Math.cos(a) * 74);
    cam.lookAt(0, -1, -3);
    const q = this.root.quaternion.clone();
    this.root.quaternion.identity();
    const bg = this.scene.background;
    this.scene.background = new THREE.Color('#efe9df');
    this.renderer.setRenderTarget(rt);
    this.renderer.render(this.scene, cam);
    this.renderer.setRenderTarget(null);
    this.scene.background = bg;
    this.root.quaternion.copy(q);
    const px = new Uint8Array(W * H * 4);
    this.renderer.readRenderTargetPixels(rt, 0, 0, W, H, px);
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const ctx = c.getContext('2d'); const id = ctx.createImageData(W, H);
    for (let y = 0; y < H; y++) id.data.set(px.subarray((H - 1 - y) * W * 4, (H - y) * W * 4), y * W * 4);
    ctx.putImageData(id, 0, 0);
    this.style = keep.style; this.hairColor = keep.color;
    col.array.set(saved); col.needsUpdate = true;
    this.thumbHair.mesh.visible = false; this.hair.mesh.visible = !!this.style;
    return c.toDataURL('image/jpeg', 0.82);
  }

  // Tuck the skull in behind the face so it never pokes through the cheeks.
  _fitSkull() {
    const P = this.facePos;
    const p = this.skullGeom.attributes.position;
    const ray = new THREE.Raycaster();
    this.face.updateMatrixWorld();
    const saved = this.root.matrixWorld.clone();
    this.root.matrixWorld.identity();
    this.face.matrixWorld.identity();
    const v = new THREE.Vector3();
    const col = this.skullGeom.attributes.color;
    for (let i = 0; i < p.count; i++) {
      v.set(this.skullBase[i * 3], this.skullBase[i * 3 + 1], this.skullBase[i * 3 + 2]);
      if (v.z > -6) {
        ray.set(new THREE.Vector3(v.x, v.y, 30), new THREE.Vector3(0, 0, -1));
        const hit = ray.intersectObject(this.face, false)[0];
        if (hit && v.z > hit.point.z - 0.6) v.z = hit.point.z - 0.6;
      }
      p.setXYZ(i, v.x, v.y, v.z);
    }
    this.root.matrixWorld.copy(saved);
    this.face.updateMatrixWorld(true);
    p.needsUpdate = true;
    this.skullGeom.computeVertexNormals();
    this.paintSkull();
    void P; void col;
  }

  // Colour the jaw sides, lower skull and ears from the scan photos (beard,
  // stubble, real skin tone), so the head isn't plain skin outside the face mask.
  // Only below the hairline band: your real hair must never fight the new cut.
  setPhotoViews(views, atlas) {
    const n = this.skullGeom.attributes.position.count;
    this.photoCol = new Float32Array(n * 3);
    this.photoW = new Float32Array(n);
    const pv = (views || []).map((x, i) => prepView(x, i === 0));
    const ext = atlas ? this._edgeColors(atlas) : null;
    if (ext) {
      // the head's base skin = the skin at the sides of the face border (cheeks, temples),
      // so face and head meet without a colour step
      const vals = [];
      for (let k = 0; k < ext.idx.length; k++) if (Math.abs(this.facePos[ext.idx[k] * 3]) > 5 && this.facePos[ext.idx[k] * 3 + 1] > -3 && this.facePos[ext.idx[k] * 3 + 1] < 4) vals.push([ext.col[k * 3], ext.col[k * 3 + 1], ext.col[k * 3 + 2]]);
      if (vals.length > 8) {
        vals.sort((a, b) => a[0] + a[1] + a[2] - (b[0] + b[1] + b[2]));
        const mid = vals.slice(Math.floor(vals.length * 0.35), Math.floor(vals.length * 0.85));
        this.skin.setRGB(...[0, 1, 2].map((c) => mid.reduce((t, x) => t + x[c], 0) / mid.length));
        this.skinMat.color.copy(this.skin);
        this.faceMat.userData.skin?.value.copy(this.skin);
      }
    }
    const v = new THREE.Vector3(), nrm = new THREE.Vector3(), c = new THREE.Color();
    const paint = (pos, i, normal, out, ow, isEar) => {
      let wSum = 0, r = 0, g = 0, b = 0;
      for (const view of pv) {
        const f = normal.x * view.dir[0] + normal.y * view.dir[1] + normal.z * view.dir[2];
        let w = smooth(0.12, 0.55, f) * (view.front ? 1 : 0.8);
        if (w <= 0) continue;
        if (!sampleView(view, pos, c)) continue;
        r += c.r * w; g += c.g * w; b += c.b * w; wSum += w;
      }
      // carry the colour just inside the face border outward (beard keeps going
      // to the ears, cheek skin wraps round), strongest right next to the face
      let ew = 0;
      if (ext) {
        let best = 1e9, bi = -1;
        for (let k = 0; k < ext.idx.length; k++) {
          const j = ext.idx[k];
          const dx = pos.x - this.facePos[j * 3], dy = pos.y - this.facePos[j * 3 + 1], dz = pos.z - this.facePos[j * 3 + 2];
          const d = dx * dx + dy * dy + dz * dz;
          if (d < best) { best = d; bi = k; }
        }
        ew = Math.exp(-best / 400) * (isEar ? 0.5 : 1);
        if (wSum > 1e-3) { r /= wSum; g /= wSum; b /= wSum; } else { r = this.skin.r; g = this.skin.g; b = this.skin.b; }
        const pw = Math.min(1, wSum * 1.4) * 0.55; // photos tint the head; the face border colour leads
        const t = ew / (ew + pw * (1 - ew) + 1e-6);
        r = r + (ext.col[bi * 3] - r) * t; g = g + (ext.col[bi * 3 + 1] - g) * t; b = b + (ext.col[bi * 3 + 2] - b) * t;
        wSum = Math.max(pw, ew); r *= wSum; g *= wSum; b *= wSum;
        if (wSum < 1e-3) return;
        const band = 1; // real hair and the room are masked out of the photos, so the whole head can take their colour
        out[i * 3] = r / wSum; out[i * 3 + 1] = g / wSum; out[i * 3 + 2] = b / wSum;
        ow[i] = wSum * band;
        return;
      }
      if (wSum < 1e-3) return;
      // only the lower head: jaw, cheeks behind the mask, ears, nape
      const band = 1; // real hair and the room are masked out of the photos, so the whole head can take their colour
      out[i * 3] = r / wSum; out[i * 3 + 1] = g / wSum; out[i * 3 + 2] = b / wSum;
      ow[i] = Math.min(1, wSum * 1.4) * band;
    };
    const p = this.skullGeom.attributes.position;
    for (let i = 0; i < n; i++) {
      v.fromBufferAttribute(p, i);
      nrm.set((v.x - SKULL.c.x) / SKULL.r.x ** 2, (v.y - SKULL.c.y) / SKULL.r.y ** 2, (v.z - SKULL.c.z) / SKULL.r.z ** 2).normalize();
      paint(v, i, nrm, this.photoCol, this.photoW, false);
    }
    // ears: per-vertex colours in their own geometry
    for (const e of this.ears) {
      e.updateMatrix();
      const g = e.geometry, ep = g.attributes.position, en = g.attributes.normal, ec = g.attributes.color;
      const nm = new THREE.Matrix3().getNormalMatrix(e.matrix);
      const cols = new Float32Array(ep.count * 3), ws = new Float32Array(ep.count);
      for (let i = 0; i < ep.count; i++) {
        v.fromBufferAttribute(ep, i).applyMatrix4(e.matrix);
        nrm.fromBufferAttribute(en, i).applyMatrix3(nm).normalize();
        paint(v, i, nrm, cols, ws, true);
        c.copy(this.skin).lerp(new THREE.Color(cols[i * 3], cols[i * 3 + 1], cols[i * 3 + 2]), ws[i]);
        ec.setXYZ(i, c.r, c.g, c.b);
      }
      ec.needsUpdate = true;
      e.material = this.skinMat; // photo ears pick up hair behind them; plain skin reads better
    }
    this.paintSkull();
  }

  // Colours of the face atlas two rings inside the border (blurred a little).
  _edgeColors(atlas) {
    const S = 256;
    const c = document.createElement('canvas'); c.width = S; c.height = S;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.filter = 'blur(2px)';
    g.drawImage(atlas, 0, 0, S, S);
    const d = g.getImageData(0, 0, S, S).data;
    const idx = [], col = [];
    const uv = this.faceGeom.attributes.uv.array, tmp = new THREE.Color();
    for (let j = 0; j < 468; j++) {
      if (this.ring[j] !== 2) continue;
      const x = Math.min(S - 1, Math.floor(uv[j * 2] * S)), y = Math.min(S - 1, Math.floor((1 - uv[j * 2 + 1]) * S));
      const k = (y * S + x) * 4;
      tmp.setRGB(d[k] / 255, d[k + 1] / 255, d[k + 2] / 255, THREE.SRGBColorSpace);
      idx.push(j); col.push(tmp.r, tmp.g, tmp.b);
    }
    return { idx, col };
  }

  paintSkull() {
    const p = this.skullGeom.attributes.position;
    const col = this.skullGeom.attributes.color;
    const hc = new THREE.Color(this.hairColor).multiplyScalar(0.8);
    const v = new THREE.Vector3(), c = new THREE.Color(), pc = new THREE.Color();
    const PW = this.photoW, PC = this.photoCol;
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i);
      const k = coverage(this.style, v);
      c.copy(this.skin);
      if (PW && PW[i] > 0) c.lerp(pc.setRGB(PC[i * 3], PC[i * 3 + 1], PC[i * 3 + 2]), PW[i]);
      // very short cuts let some scalp show through, like the real thing (and never a flat dark dome)
      c.lerp(hc, k * (this.style && this.style.top < 3 ? 0.7 : 0.92));
      col.setXYZ(i, c.r, c.g, c.b);
    }
    col.needsUpdate = true;
    // same paint on the top of the face mesh, so the forehead edge blends into the cut
    this.hairTone.copy(hc);
    const cov = this.faceGeom.attributes.cov;
    const f = this.style && this.style.top < 3 ? 0.7 : 0.95;
    for (let i = 0; i < 468; i++) {
      v.set(this.facePos[i * 3], this.facePos[i * 3 + 1], this.facePos[i * 3 + 2]);
      cov.array[i] = Math.min(1, coverage(this.style, v) / 0.92) * f;
    }
    cov.needsUpdate = true;
  }

  // scan = { image: canvas, uv: Float32Array(468*2), C: canonical points, skin: Color }
  setScan(scan) {
    if (this.faceTex) this.faceTex.dispose();
    this.faceTex = new THREE.CanvasTexture(scan.image);
    this.faceTex.colorSpace = THREE.SRGBColorSpace;
    this.faceMat.map = this.faceTex;
    this.faceMat.color.set(0xffffff);
    this.faceMat.needsUpdate = true;
    this.faceGeom.attributes.uv.array.set(scan.uv);
    this.faceGeom.attributes.uv.needsUpdate = true;
    this.setFaceShape(scan.C);
    this.skin.copy(scan.skin);
    this.skinMat.color.copy(this.skin);
    this._fitSkull();
    this.setPhotoViews(scan.all || null, scan.image);
  }

  // mannequin: no camera, plain canonical face
  setMannequin() {
    this.faceMat.map = null;
    this.faceMat.needsUpdate = true;
    this.skin.set('#d9b8a0');
    this.skinMat.color.copy(this.skin);
    this.faceMat.color.copy(this.skin);
    this.facePos.set(CANON);
    this.faceGeom.attributes.position.needsUpdate = true;
    this.faceGeom.computeVertexNormals();
    this._fitSkull();
    this.setPhotoViews(null);
  }

  setFaceShape(C) {
    for (let i = 0; i < 468 * 3; i++) this.facePos[i] = C[i];
    this.faceGeom.attributes.position.needsUpdate = true;
    this.faceGeom.computeVertexNormals();
    this.faceGeom.computeBoundingSphere();
  }

  setStyle(style, color) {
    this.style = style;
    if (color) this.hairColor = color;
    if (style) this.hair.build(style, this.hairColor);
    this.hair.mesh.visible = !!style;
    this.paintSkull();
  }

  setPose(q) {
    this.headQ.slerp(q, 0.5);
  }

  resize() {
    const c = this.renderer.domElement;
    const w = c.clientWidth || 1, h = c.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.hair.setPixel(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  render() {
    this.root.quaternion.copy(this.headQ);
    this.neck.quaternion.identity().slerp(this.headQ, 0.3);
    this.neck.visible = !this.bust;
    this.hair.step(this.headQ);
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }
}

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// A small, slightly blurred copy of a scan photo for colour lookups.
function prepView(view, front) {
  const W = 200, H = Math.round((W * view.img.height) / view.img.width);
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.filter = 'blur(1px)';
  g.drawImage(view.img, 0, 0, W, H);
  let alpha = null;
  if (view.mask) {
    const m = document.createElement('canvas'); m.width = W; m.height = H;
    const mg = m.getContext('2d', { willReadFrequently: true });
    mg.drawImage(view.mask, 0, 0, W, H);
    alpha = mg.getImageData(0, 0, W, H).data;
  }
  const R = view.T.R;
  return {
    alpha, data: g.getImageData(0, 0, W, H).data, W, H, T: view.T, w: view.img.width, h: view.img.height,
    dir: [R[2], R[5], R[8]], gain: view.gain || { x: 1, y: 1, z: 1 }, front,
  };
}

// canonical point -> photo colour (linear), via the inverse of the face fit
function sampleView(pv, pos, out) {
  const { s, R, t } = pv.T;
  const cx = (pos.x - t[0]) / s, cy = (pos.y - t[1]) / s, cz = (pos.z - t[2]) / s;
  const px = R[0] * cx + R[3] * cy + R[6] * cz, py = R[1] * cx + R[4] * cy + R[7] * cz;
  const u = px / pv.w, v = -py / pv.h;
  if (u < 0.02 || u > 0.98 || v < 0.02 || v > 0.98) return false;
  const i = (Math.floor(v * pv.H) * pv.W + Math.floor(u * pv.W)) * 4;
  if (pv.alpha && pv.alpha[i + 3] < 170) return false; // background, not you
  const d = pv.data, gn = pv.gain;
  out.setRGB(Math.min(1, (d[i] / 255) * gn.x), Math.min(1, (d[i + 1] / 255) * gn.y), Math.min(1, (d[i + 2] / 255) * gn.z), THREE.SRGBColorSpace);
  return true;
}
