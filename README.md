# Fresh Cut

Scan your face with your phone, become a 3D model, and try haircuts before you sit in the chair. Describe the cut the way you'd say it to your barber ("skin fade, #2 on the sides, 3 inches on top") and see it on a 3D you.

**Everything runs in the browser tab.** The camera frame is never uploaded or saved. After the page loads, it works offline.

## How it works

1. **Face tracking.** [MediaPipe Face Landmarker](https://ai.google.dev/edge/mediapipe/solutions/vision/face_landmarker) (WASM, GPU when available) finds 478 3D points on your face, live.
2. **Pose-free face.** A Umeyama similarity fit on ~40 points that don't move when you talk (forehead, nose bridge, eye corners, temples) aligns your points to MediaPipe's canonical face. That removes head tilt and gives your face shape in centimetres.
3. **The 3D you.** The 468-vertex face mesh is textured with the frame you scanned (each point's image position becomes its UV). A skull is ray-cast against the face so it tucks in behind your cheeks, and the face texture fades into your sampled skin tone at the edges.
4. **Hair.** 8k to 15k strands are grown from a scalp region with a hairline. Each style is just numbers: length on top, sides and back, fade, comb direction, lift, curl, stiffness. Strands bend toward the comb direction and are pushed out of the skull as they grow.
5. **Physics.** Every frame, strands run Verlet integration with length constraints, skull collision and a pull back to the styled shape. When you turn your head, points are counter-rotated so they keep their momentum, which is why long hair swings.
6. **"Describe it".** A small rule-based parser (`src/parse.js`) understands clipper guards (#0 to #8), inches/cm/mm, fades, tapers, style names and colours. No AI model and no server.
7. **Mirror me.** Live landmarks drive the head's rotation and expressions in real time.
8. **Barber card.** Front, side, back and other side on one image to show your barber.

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
