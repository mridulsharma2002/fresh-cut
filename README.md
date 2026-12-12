# Fresh Cut

Scan your face with your phone like Face ID setup, become a 3D model, and try haircuts before you sit in the chair: fades and crops, bobs, layers, curtain bangs, ponytails, buns. Describe the cut the way you'd say it to your barber ("skin fade, #2 on the sides, 3 inches on top") and see it on a 3D you.

**Everything runs in the browser tab.** The camera frame is never uploaded or saved. After the page loads, it works offline.

## How it works

1. **360 scan.** Like Face ID setup: look straight, then slowly circle your head. Ticks around a ring fill in as your nose sweeps past them, and the scanner keeps the sharpest frame for each of 8 directions plus straight ahead (`src/scan.js`).
1. **Face tracking.** [MediaPipe Face Landmarker](https://ai.google.dev/edge/mediapipe/solutions/vision/face_landmarker) (WASM, GPU when available) finds 478 3D points on your face, live.
2. **Pose-free face.** A Umeyama similarity fit on ~40 points that don't move when you talk (forehead, nose bridge, eye corners, temples) aligns your points to MediaPipe's canonical face. That removes head tilt and gives your face shape in centimetres.
3. **Fusing the angles.** Each face point is averaged across views, weighted by how directly that view saw it. The texture is baked on the GPU into one 1024x1024 map in MediaPipe's canonical UV layout: every view is drawn into it with a per-pixel weight (facing the camera = strong, edge-on = zero), then divided by the total weight. So your cheeks come from the side views and your chin from the look-up view.
3. **The 3D you.** The 468-vertex face mesh wears that fused texture. A skull is ray-cast against the face so it tucks in behind your cheeks, and the face texture fades into your sampled skin tone at the edges.
4. **Hair.** 8k to 15k strands are grown from a scalp region with a hairline. Each style is just numbers: length on top, sides and back, fade, comb direction, lift, curl, stiffness. Strands bend toward the comb direction and are pushed out of the skull as they grow.
5. **Physics.** Every frame, strands run Verlet integration with length constraints, skull collision and a pull back to the styled shape. When you turn your head, points are counter-rotated so they keep their momentum, which is why long hair swings.
6. **"Describe it".** A small rule-based parser (`src/parse.js`) understands clipper guards (#0 to #8), inches/cm/mm, fades, tapers, style names and colours. No AI model and no server.
7. **Mirror me.** Live landmarks drive the head's rotation and expressions in real time.
8. **Barber card.** Front, side, back and other side on one image to show your barber.

## Reuse the scanner

`src/scan.js` has no DOM or app state, so other projects can use it:

```js
import { loadLandmarker, detect } from './face.js';
import { FaceScanner } from './scan.js';

const scanner = new FaceScanner();
// each camera frame:
const r = detect(video, performance.now());
if (r) {
  const st = scanner.feed(r.lm, video, performance.now()); // st.ring, st.hint, st.filled, st.done
  if (st.done) {
    const face = scanner.fuse(); // { atlas: canvas, uv, C: 468 points in cm, skin, views }
  }
}
```

`face.C` + `face.uv` + `src/canon.js`'s `TRIS` give you a textured 3D face mesh you can drop into three.js.

## Run it

```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # static site in dist/
npm run deploy   # build + deploy to Cloudflare (wrangler)
```

Camera access needs HTTPS (or localhost).

## Credits

- Face model and canonical face mesh: [MediaPipe](https://github.com/google-ai-edge/mediapipe) (Apache 2.0).
- 3D: [three.js](https://threejs.org) (MIT).
- Inspired by the buzz around real-time AI personas like Nuance Labs' Nora. Not affiliated with Nuance Labs. This project goes the other way: instead of a generated face, it's your own face, and it never leaves your phone.

MIT licensed. Built by [@mridulmerges](https://mridulmerges.ca).
