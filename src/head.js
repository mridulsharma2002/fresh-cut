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
    this.camera.position.set(0, 3, 82);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.target.set(0, -1.5, -3);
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
    this.style = null;
    this.hairColor = '#16110e';

    this._buildFace();
    this._buildSkull();
    this._buildBody();
    this.hair = new Hair();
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
    const edge = new Float32Array(468);
    for (let i = 0; i < 468; i++) edge[i] = Math.min(1, ring[i] / 3);
    g.setAttribute('edge', new THREE.BufferAttribute(edge, 1));
    g.computeVertexNormals();
    this.faceGeom = g;
    this.faceMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.75, metalness: 0 });
    this.faceMat.onBeforeCompile = (sh) => {
      sh.uniforms.skinTone = { value: this.skin };
      this._faceShader = sh;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float edge;\nvarying float vEdge;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvEdge = edge;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vEdge;\nuniform vec3 skinTone;')
        .replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.rgb = mix(skinTone, diffuseColor.rgb, smoothstep(0.0, 1.0, vEdge));');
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
      this.skullBase[i * 3] = SKULL.c.x + p.getX(i) * SKULL.r.x * (1 - 0.28 * lo * lo);
      this.skullBase[i * 3 + 1] = SKULL.c.y + p.getY(i) * SKULL.r.y;
      this.skullBase[i * 3 + 2] = SKULL.c.z + p.getZ(i) * SKULL.r.z * (1 - 0.22 * lo * lo);
    }
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(p.count * 3), 3));
    this.skullGeom = g;
    this.skull = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }));
    this.root.add(this.skull);
  }

  _buildBody() {
    this.skinMat = new THREE.MeshStandardMaterial({ color: this.skin, roughness: 0.8 });
    const ear = new THREE.SphereGeometry(1, 24, 16);
    for (const s of [-1, 1]) {
      const e = new THREE.Mesh(ear, this.skinMat);
      e.scale.set(0.9, 2.9, 1.7);
      e.position.set(s * 7.75, 0.6, -4.6);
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

  paintSkull() {
    const p = this.skullGeom.attributes.position;
    const col = this.skullGeom.attributes.color;
    const hc = new THREE.Color(this.hairColor).multiplyScalar(0.8);
    const v = new THREE.Vector3(), c = new THREE.Color();
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i);
      const k = coverage(this.style, v);
      c.copy(this.skin).lerp(hc, k);
      col.setXYZ(i, c.r, c.g, c.b);
    }
    col.needsUpdate = true;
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
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  render() {
    this.root.quaternion.copy(this.headQ);
    this.neck.quaternion.identity().slerp(this.headQ, 0.3);
    this.hair.step(this.headQ);
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }
}
