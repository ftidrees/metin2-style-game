'use strict';
/* Full-scale maps for the 3D layer (maps with `scaled: true` in shared/world.js).
   One metre is WORLD.UNIT (63) world units, so a character is 1.83 m tall next to
   real-size halls, gates and trees. Builds the terrain (hills, river beds, roads),
   the village from modular CC0 pieces, the forest, grass and far mountains.
   Models: client/assets/world/*.glb (see LICENSES.md there). If they cannot be
   loaded the map falls back to the code-drawn buildings of three3d.js. */
(function () {
  if (typeof THREE === 'undefined' || !window.WORLD) return;
  const U = WORLD.UNIT, TAU = Math.PI * 2, BASE = 'assets/world/';
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const rng = seed => { let s = (seed >>> 0) || 1; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; };
  const api = window.WORLD3D = { state: 'idle', groundY: () => 0, build: null, update: null, load: null, clearView: null };

  // ---------- assets ----------
  const SRC = {}, TREES = {}, TEX = {};
  function readPart(mesh) { // plain arrays in metres, ready to be merged
    const g = mesh.geometry, p = g.attributes.position, n = g.attributes.normal, c = g.attributes.color;
    const pos = new Float32Array(p.count * 3), nor = new Float32Array(p.count * 3), col = new Uint8Array(p.count * 3);
    const v = new THREE.Vector3(), nm = new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld);
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(mesh.matrixWorld).toArray(pos, i * 3);
      v.fromBufferAttribute(n, i).applyMatrix3(nm).normalize().toArray(nor, i * 3);
      for (let k = 0; k < 3; k++) col[i * 3 + k] = Math.round(c.getComponent(i, k) * 255);
    }
    const name = mesh.material.name || '';
    return { kind: /^Light/.test(name) ? 'light' : name === 'Metal' ? 'metal' : 'painted', pos, nor, col, idx: g.index.array };
  }
  api.load = function () {
    if (api.loading) return api.loading;
    api.state = 'loading';
    const gltf = new THREE.GLTFLoader(), tl = new THREE.TextureLoader();
    const tex = (name, repeat) => tl.loadAsync(BASE + name + '.webp').then(t => {
      t.colorSpace = THREE.SRGBColorSpace; t.flipY = false; t.anisotropy = 4;
      if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
      TEX[name] = t; });
    return api.loading = Promise.all([gltf.loadAsync(BASE + 'village.glb'), gltf.loadAsync(BASE + 'nature.glb'),
      tex('bark-oak', 1), tex('bark-pine', 1), tex('leaf-oak'), tex('leaf-pine')]).then(([village, nature]) => {
      for (const s of [village.scene, nature.scene]) s.updateMatrixWorld(true);
      for (const model of village.scene.children) {
        const parts = []; model.traverse(o => { if (o.isMesh) parts.push(readPart(o)); });
        SRC[model.name] = parts;
      }
      for (const model of nature.scene.children) {
        const parts = []; let top = 0;
        model.traverse(o => { if (!o.isMesh) return;
          const g = o.geometry.clone().applyMatrix4(new THREE.Matrix4());
          const q = g.attributes.position, pos = new Float32Array(q.count * 3), v = new THREE.Vector3();
          for (let i = 0; i < q.count; i++) { v.fromBufferAttribute(q, i).applyMatrix4(o.matrixWorld).toArray(pos, i * 3); top = Math.max(top, v.y); }
          g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
          const leaf = /leaf$/.test(o.material.name);
          if (leaf) { // light the crown as one round volume instead of card by card
            g.computeBoundingBox(); const c = g.boundingBox.getCenter(new THREE.Vector3()), n = new Float32Array(pos.length); c.y -= (g.boundingBox.max.y - c.y) * 0.5;
            for (let i = 0; i < q.count; i++) v.fromArray(pos, i * 3).sub(c).normalize().toArray(n, i * 3);
            g.setAttribute('normal', new THREE.BufferAttribute(n, 3)); }
          parts.push({ geo: g, leaf }); });
        for (const p of parts) p.geo.scale(1 / top, 1 / top, 1 / top); // one unit tall, sized per tree
        TREES[model.name] = parts;
      }
      api.state = 'ready';
    }).catch(e => { api.state = 'failed'; console.warn('world assets unavailable, using code-drawn buildings', e && e.message); });
  };

  // ---------- textures drawn in code ----------
  const canvasTex = {};
  function drawn(key, size, draw, srgb) {
    if (canvasTex[key]) return canvasTex[key];
    const c = document.createElement('canvas'); c.width = c.height = size; draw(c.getContext('2d'), size);
    const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
    if (srgb !== false) t.colorSpace = THREE.SRGBColorSpace;
    return canvasTex[key] = t;
  }
  function soil(g, s, base, cols, n, seed, blades) {
    const rnd = rng(seed); g.fillStyle = base; g.fillRect(0, 0, s, s);
    const wrap = (x, y, r, f) => { for (const ox of [0, -s, s]) for (const oy of [0, -s, s]) // seamless edges
      if (x + ox > -r && x + ox < s + r && y + oy > -r && y + oy < s + r) f(x + ox, y + oy); };
    for (let i = 0; i < n; i++) {
      const x = rnd() * s, y = rnd() * s, a = 2 + rnd() * 20, b = 1 + rnd() * 11, t = rnd() * 3;
      g.globalAlpha = 0.07 + rnd() * 0.2; g.fillStyle = cols[i % cols.length];
      wrap(x, y, a, (px, py) => { g.beginPath(); g.ellipse(px, py, a, b, t, 0, 7); g.fill(); });
    }
    for (let i = 0; i < n * 3; i++) {
      const x = rnd() * s, y = rnd() * s; g.globalAlpha = 0.24;
      if (blades) { g.strokeStyle = cols[i % cols.length]; g.lineWidth = 1.2; g.beginPath(); g.moveTo(x, y); g.lineTo(x + rnd() * 6 - 3, y - 3 - rnd() * 7); g.stroke(); }
      else { g.fillStyle = cols[i % cols.length]; const r = 0.6 + rnd() * 1.9; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); }
    }
    g.globalAlpha = 1;
  }
  const grassTex = () => drawn('grass', 1024, (g, s) => soil(g, s, '#5b652f', ['#414d23', '#717a3a', '#7d7842', '#4b5828', '#68712f'], 2600, 7, true));
  const dirtTex = () => drawn('dirt', 1024, (g, s) => soil(g, s, '#8b7551', ['#6e5b3c', '#a38d64', '#7d6a48', '#94805a', '#5f4f35'], 1900, 21));
  const paveTex = () => drawn('pave', 1024, (g, s) => {
    const rnd = rng(77); g.fillStyle = '#4f4a3f'; g.fillRect(0, 0, s, s);
    const rows = 8, rh = s / rows, cols = ['#8f887a', '#857e70', '#9a9284', '#7c7669', '#938a78'];
    for (let r = 0; r < rows; r++) { const n = 6, w = s / n, off = (r % 2) * w * 0.5;
      for (let i = -1; i <= n; i++) { const x = i * w + off, j = () => rnd() * 5;
        g.fillStyle = cols[Math.floor(rnd() * cols.length)];
        g.beginPath(); g.roundRect(x + 3 + j(), r * rh + 3 + j(), w - 7 - j(), rh - 7 - j(), 9); g.fill();
        for (let k = 0; k < 26; k++) { g.globalAlpha = 0.13; g.fillStyle = k % 2 ? '#4a4539' : '#b9b09c';
          g.beginPath(); g.ellipse(x + 8 + rnd() * (w - 16), r * rh + 8 + rnd() * (rh - 16), 1 + rnd() * 12, 1 + rnd() * 6, rnd() * 3, 0, 7); g.fill(); }
        g.globalAlpha = 1; } } });
  // greyscale weathering laid over the painted models: stains, streaks and grain
  const grungeTex = () => drawn('grunge', 512, (g, s) => {
    const rnd = rng(313); g.fillStyle = '#a8a8a8'; g.fillRect(0, 0, s, s);
    for (let i = 0; i < 420; i++) { const d = rnd() < 0.55; g.globalAlpha = 0.05 + rnd() * 0.09; g.fillStyle = d ? '#3a3a3a' : '#f2f2f2';
      const x = rnd() * s, y = rnd() * s, a = 8 + rnd() * 54, b = 5 + rnd() * 26;
      for (const ox of [0, -s, s]) for (const oy of [0, -s, s]) { g.beginPath(); g.ellipse(x + ox, y + oy, a, b, 0, 0, 7); g.fill(); } }
    for (let i = 0; i < 240; i++) { g.globalAlpha = 0.05 + rnd() * 0.1; g.fillStyle = '#2c2c2c'; g.fillRect(rnd() * s, rnd() * s, 1 + rnd() * 3, 30 + rnd() * 130); }
    for (let i = 0; i < 15000; i++) { g.globalAlpha = 0.1; g.fillStyle = i % 2 ? '#000' : '#fff'; g.fillRect(rnd() * s, rnd() * s, 1.3, 1.3); }
    g.globalAlpha = 1; }, false);
  const tuftTex = () => drawn('tuft', 128, (g, s) => {
    const rnd = rng(61); g.clearRect(0, 0, s, s); g.lineCap = 'round';
    for (let i = 0; i < 34; i++) { const x = 16 + rnd() * (s - 32), lean = rnd() * 40 - 20, h = s * (0.35 + rnd() * 0.6);
      g.strokeStyle = ['#67722f', '#707b36', '#5f6b2e', '#7c7f40'][i % 4]; g.lineWidth = 2.2 + rnd() * 2;
      g.beginPath(); g.moveTo(x, s); g.quadraticCurveTo(x + lean * 0.2, s - h * 0.6, x + lean, s - h); g.stroke(); } });

  // ---------- terrain fields ----------
  function segDist(x, y, a, b) {
    const vx = b[0] - a[0], vy = b[1] - a[1], t = clamp(((x - a[0]) * vx + (y - a[1]) * vy) / (vx * vx + vy * vy || 1), 0, 1);
    return Math.hypot(x - a[0] - vx * t, y - a[1] - vy * t);
  }
  const lineDist = (x, y, pts) => { let d = 1e9; for (let i = 1; i < pts.length; i++) d = Math.min(d, segDist(x, y, pts[i - 1], pts[i])); return d; };
  function roadDist(map, x, y) { let d = 1e9; for (const r of map.roads || []) d = Math.min(d, lineDist(x, y, r.pts) - r.w / 2); return d; }
  function waterDist(map, x, y) { // distance to the nearest shore, negative in the water
    let d = 1e9;
    for (const w of map.waters) {
      if (w.type === 'river') d = Math.min(d, lineDist(x, y, w.pts) - w.width / 2);
      else if (w.rx) d = Math.min(d, (Math.hypot((x - w.x) / w.rx, (y - w.y) / w.ry) - 1) * Math.min(w.rx, w.ry));
    }
    return d;
  }
  const WATER_Y = -12, BED = 58, EDGE = 3000; // the terrain runs on past the playable edge
  const wave = (x, y) => 0.5 + 0.28 * Math.sin(x * 0.00105 + 1.3) * Math.cos(y * 0.00125 + 0.4) +
    0.16 * Math.sin(x * 0.0021 - y * 0.0017 + 2) + 0.06 * Math.sin(x * 0.0043 + y * 0.0051);
  let field = null; // height grid of the current map
  function makeField(map, cell) {
    const flats = [map.portal, ...(map.travel || []), ...map.docks, ...map.campfires, ...map.stones];
    const nx = Math.round((map.w + EDGE * 2) / cell), ny = Math.round((map.h + EDGE * 2) / cell);
    const h = new Float32Array((nx + 1) * (ny + 1)), mix = new Float32Array(h.length * 2), tint = new Float32Array(h.length * 3);
    const v = map.village;
    for (let j = 0, k = 0; j <= ny; j++) for (let i = 0; i <= nx; i++, k++) {
      const x = i * cell - EDGE, y = j * cell - EDGE;
      const dv = Math.hypot(x - v.x, y - v.y), dr = roadDist(map, x, y), dw = waterDist(map, x, y);
      let calm = smooth(v.r, v.r * 1.8, dv) * smooth(60, 1000, dr) * smooth(60, 1000, dw);
      let spot = 1; for (const f of flats) spot = Math.min(spot, smooth(220, 820, Math.hypot(x - f.x, y - f.y)));
      const n = wave(x, y), edge = Math.min(x, y, map.w - x, map.h - y);
      const rim = smooth(1000, -1400, edge) * (0.35 + 0.65 * smooth(0, 900, dr)) * smooth(40, 1100, dw);
      let y0 = n * (map.hills || 0) * calm * spot + rim * (620 + 620 * n);
      y0 += (-BED - y0) * smooth(20, -150, dw);
      h[k] = y0;
      const noise = wave(x * 7.3 + 90, y * 6.1 - 40);
      let dirt = smooth(110, -70, dr);
      dirt = Math.max(dirt, 0.74 * smooth(v.r * 0.95, v.r * 0.3, dv) * (0.5 + noise * 0.75), 0.95 * smooth(190, 10, dw));
      for (const s of map.stones) dirt = Math.max(dirt, 0.9 * smooth(330, 120, Math.hypot(x - s.x, y - s.y)));
      for (const s of map.solids || []) dirt = Math.max(dirt, 0.8 * smooth(Math.max(s.hw, s.hh) + 330, Math.max(s.hw, s.hh), Math.hypot(x - s.x, y - s.y)));
      const pave = Math.max(smooth(950, 800, dv), map.pagoda ? smooth(480, 400, Math.hypot(x - map.pagoda.x, y - map.pagoda.y)) : 0,
        smooth(330, 250, Math.abs(x - v.x)) * (y < v.y && y > v.y - 1180 ? 1 : 0));
      mix[k * 2] = dirt; mix[k * 2 + 1] = pave;
      const shade = 0.8 + n * 0.34, dry = smooth(0.45, 0.75, wave(x * 1.7 - 300, y * 1.9 + 800));
      tint[k * 3] = shade * (1 + dry * 0.22); tint[k * 3 + 1] = shade * (1 + dry * 0.07); tint[k * 3 + 2] = shade * (1 - dry * 0.1);
    }
    return { map, cell, nx, ny, h, mix, tint };
  }
  // decks raise whoever stands on them: bridges (an arch) and fishing platforms
  function deckY(map, x, y) {
    for (const b of map.bridges) if (Math.abs(x - b.x) < b.w / 2 && Math.abs(y - b.y) < b.h / 2)
      return bridgeArch(b, y - b.y);
    for (const d of field.decks || []) { const c = Math.cos(d.a), s = Math.sin(d.a), dx = x - d.x, dy = y - d.y;
      if (Math.abs(dx * c - dy * s) < d.hw && Math.abs(dx * s + dy * c - d.hh) < d.hh) return d.top; }
    return -1e9;
  }
  const bridgeArch = (b, dy) => Math.sin(clamp(dy / b.h + 0.5, 0, 1) * Math.PI) * 78 + 4;
  function terrainY(x, y) { // the exact height of the terrain triangle under (x, y)
    const f = field, gx = clamp((x + EDGE) / f.cell, 0, f.nx - 0.001), gy = clamp((y + EDGE) / f.cell, 0, f.ny - 0.001);
    const i = gx | 0, j = gy | 0, u = gx - i, v = gy - j, w = f.nx + 1, k = j * w + i;
    const a = f.h[k], d = f.h[k + 1], b = f.h[k + w], c = f.h[k + w + 1];
    return u + v <= 1 ? a + u * (d - a) + v * (b - a) : c + (1 - u) * (b - c) + (1 - v) * (d - c);
  }
  api.groundY = (map, x, y) => map && map.scaled && field && field.map === map ? Math.max(terrainY(x, y), deckY(map, x, y)) : 0;

  function buildTerrain(map) {
    const f = field, w = f.nx + 1, pos = new Float32Array(f.h.length * 3), uv = new Float32Array(f.h.length * 2), idx = new Uint32Array(f.nx * f.ny * 6);
    for (let j = 0, k = 0; j <= f.ny; j++) for (let i = 0; i <= f.nx; i++, k++) {
      const x = i * f.cell - EDGE, z = j * f.cell - EDGE;
      pos[k * 3] = x; pos[k * 3 + 1] = f.h[k]; pos[k * 3 + 2] = z; uv[k * 2] = x / 520; uv[k * 2 + 1] = z / 520; }
    for (let j = 0, q = 0; j < f.ny; j++) for (let i = 0; i < f.nx; i++) { const a = j * w + i, b = a + w;
      idx[q++] = a; idx[q++] = b; idx[q++] = a + 1; idx[q++] = b; idx[q++] = b + 1; idx[q++] = a + 1; }
    const geo = new THREE.BufferGeometry(); geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setAttribute('color', new THREE.BufferAttribute(f.tint, 3)); geo.setAttribute('aMix', new THREE.BufferAttribute(f.mix, 2));
    geo.computeVertexNormals();
    const m = new THREE.MeshStandardMaterial({ map: grassTex(), vertexColors: true, roughness: 1, envMapIntensity: 0.35 });
    m.onBeforeCompile = sh => {
      sh.uniforms.dirtMap = { value: dirtTex() }; sh.uniforms.paveMap = { value: paveTex() };
      sh.vertexShader = 'attribute vec2 aMix; varying vec2 vMix;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vMix = aMix;');
      sh.fragmentShader = 'uniform sampler2D dirtMap, paveMap; varying vec2 vMix;\n' + sh.fragmentShader.replace('#include <map_fragment>', `
        vec3 g1 = texture2D(map, vMapUv).rgb, g2 = texture2D(map, vMapUv * .21 + .37).rgb;
        vec3 grassC = mix(g1, g2, .42), dirtC = mix(texture2D(dirtMap, vMapUv * .9).rgb, texture2D(dirtMap, vMapUv * .23).rgb, .35);
        vec3 paveC = texture2D(paveMap, vMapUv * .8).rgb;
        float n = dot(g2, vec3(1.6)) - .18;                       // uneven, natural borders
        float kd = smoothstep(.3, .62, vMix.x + (n - .25) * .55), kp = smoothstep(.42, .58, vMix.y + (n - .25) * .25);
        diffuseColor.rgb *= mix(mix(grassC, dirtC, kd), paveC * mix(vec3(.9), dirtC * 1.6, .35), kp);`);
    };
    const mesh = new THREE.Mesh(geo, m); mesh.receiveShadow = true; return mesh;
  }

  // ---------- merged static models ----------
  const MATS = {};
  function paintedMat() {
    if (MATS.painted) return MATS.painted;
    const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, side: THREE.DoubleSide });
    m.onBeforeCompile = sh => {
      sh.uniforms.grunge = { value: grungeTex() };
      sh.vertexShader = 'varying vec3 vWp, vWn;\n' + sh.vertexShader.replace('#include <begin_vertex>',
        '#include <begin_vertex>\n vWp = (modelMatrix * vec4(transformed, 1.)).xyz; vWn = mat3(modelMatrix) * objectNormal;');
      sh.fragmentShader = 'uniform sampler2D grunge; varying vec3 vWp, vWn;\n' + sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
        { vec3 w = abs(normalize(vWn)); w /= w.x + w.y + w.z; const float s = 1. / 210.;
          float g = texture2D(grunge, vWp.zy * s).r * w.x + texture2D(grunge, vWp.xz * s).r * w.y + texture2D(grunge, vWp.xy * s).r * w.z;
          diffuseColor.rgb *= mix(.42, 1.2, g) * vec3(.96, .92, .85);
          diffuseColor.rgb *= mix(vec3(1.), vec3(.66, .58, .46), smoothstep(85., 0., vWp.y) * .75); }`);
    };
    return MATS.painted = m;
  }
  const metalMat = () => MATS.metal || (MATS.metal = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.55 }));
  function Kit(lightMat) { // collects placements, then bakes them into a few meshes per area
    const list = [], M = new THREE.Matrix4(), Q = new THREE.Quaternion(), P = new THREE.Vector3(), S = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);
    const boxes = {}, baked = [];
    const kit = { baked,
      add(model, x, y, z, ry, scale, parent, tint) { // metres inside `parent`, world units without one
        const parts = SRC[model]; if (!parts) return;
        const k = scale == null ? 1 : scale, sxz = Array.isArray(k) ? k[0] : k, sy = Array.isArray(k) ? k[1] : k, u = parent ? 1 : U;
        const m = new THREE.Matrix4().compose(P.set(x, y, z), Q.setFromAxisAngle(UP, ry || 0), S.set(sxz * u, sy * u, sxz * u));
        if (parent) m.premultiply(parent);
        for (const part of parts) list.push({ part, m, tint });
      },
      box(color, x, y, z, sx, sy, sz, parent, rot) { // a plain timber/stone block
        const part = boxes[color] || (boxes[color] = (() => { const g = new THREE.BoxGeometry(1, 1, 1), n = g.attributes.position.count, c = new THREE.Color(color), col = new Uint8Array(n * 3);
          for (let i = 0; i < n; i++) { col[i * 3] = c.r * 255; col[i * 3 + 1] = c.g * 255; col[i * 3 + 2] = c.b * 255; }
          return { kind: 'painted', pos: g.attributes.position.array, nor: g.attributes.normal.array, col, idx: g.index.array }; })());
        const m = new THREE.Matrix4().compose(P.set(x, y, z), Q.setFromEuler(new THREE.Euler(...(rot || [0, 0, 0]))), S.set(sx, sy, sz));
        if (parent) m.premultiply(parent); list.push({ part, m });
      },
      bake(group, cell) {
        const buckets = new Map();
        for (const it of list) { const e = it.m.elements, key = it.part.kind + ':' + Math.floor(e[12] / cell) + ':' + Math.floor(e[14] / cell);
          if (!buckets.has(key)) buckets.set(key, []); buckets.get(key).push(it); }
        const v = new THREE.Vector3(), nm = new THREE.Matrix3();
        for (const items of buckets.values()) {
          let nv = 0, ni = 0; for (const it of items) { nv += it.part.pos.length / 3; ni += it.part.idx.length; }
          const pos = new Float32Array(nv * 3), nor = new Int8Array(nv * 4), col = new Uint8Array(nv * 4), idx = new Uint32Array(ni);
          let o = 0, q = 0;
          for (const { part, m, tint } of items) { nm.getNormalMatrix(m); const n = part.pos.length / 3;
            for (let i = 0; i < n; i++) { v.fromArray(part.pos, i * 3).applyMatrix4(m).toArray(pos, (o + i) * 3);
              v.fromArray(part.nor, i * 3).applyMatrix3(nm).normalize(); const a = (o + i) * 4;
              nor[a] = v.x * 127; nor[a + 1] = v.y * 127; nor[a + 2] = v.z * 127;
              let r = part.col[i * 3], g = part.col[i * 3 + 1], b = part.col[i * 3 + 2];
              if (tint) [r, g, b] = tint(r, g, b);
              col[a] = r; col[a + 1] = g; col[a + 2] = b; col[a + 3] = 255; }
            for (let i = 0; i < part.idx.length; i++) idx[q++] = part.idx[i] + o; o += n; }
          const geo = new THREE.BufferGeometry(); geo.setIndex(new THREE.BufferAttribute(idx, 1));
          geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('normal', new THREE.BufferAttribute(nor, 4, true));
          geo.setAttribute('color', new THREE.BufferAttribute(col, 4, true));
          const kind = items[0].part.kind, mesh = new THREE.Mesh(geo, kind === 'painted' ? paintedMat() : kind === 'metal' ? metalMat() : lightMat);
          mesh.castShadow = kind !== 'light'; mesh.receiveShadow = true; group.add(mesh); geo.computeBoundingSphere(); baked.push(mesh);
        }
        list.length = 0;
      },
    };
    return kit;
  }

  // ---------- houses ----------
  const FRONTS = { blacksmith: ['wall-shop', 'wall-door', 'wall-shop'], armor: ['wall-lattice', 'wall-door', 'wall-shop'],
    general: ['tea-house-front', 'wall-door', 'tea-house-front'], potions: ['wall-shop', 'wall-door', 'wall-lattice'],
    warehouse: ['wall-lattice', 'wall-door', 'wall-door', 'wall-lattice'], stable: ['wall-shop', 'wall-door', 'wall-shop'],
    house: ['wall-lattice', 'wall-door', 'wall-lattice'], grand: ['wall-lattice', 'tea-house-front', 'wall-door', 'tea-house-front', 'wall-lattice'] };
  // grey roof tiles take on the kingdom's colour, kept dark and weathered
  function roofTint(king) { const c = new THREE.Color(king.roof), hi = Math.max(c.r, c.g, c.b) || 1;
    return (r, g, b) => { const max = Math.max(r, g, b), min = Math.min(r, g, b);
      if (max - min > 34 || max > 78) return [r, g, b]; // paint, plaster and pale stone stay
      const l = (r + g + b) / 3 * 1.25; return [0.34 * r + 0.66 * l * c.r / hi, 0.34 * g + 0.66 * l * c.g / hi, 0.34 * b + 0.66 * l * c.b / hi]; }; }
  function addHall(kit, b, king) {
    const n = b.bays, x0 = -n * 2, tint = roofTint(king), fronts = FRONTS[b.grand ? 'grand' : b.type];
    const m = new THREE.Matrix4().makeRotationY(b.face).setPosition(b.x, 0, b.y)
      .multiply(new THREE.Matrix4().makeScale(U, U, U)).multiply(new THREE.Matrix4().makeTranslation(0, 0.3, 4));
    const put = (name, x, y, z, ry, t) => kit.add(name, x, y, z, ry, 1, m, t);
    kit.box(0x837b6c, 0, -0.17, -4, n * 4 + 1.1, 0.34, 9.1, m); // stone plinth and doorstep
    kit.box(0x928a7a, 0, -0.24, 0.95, 3.4, 0.2, 1, m);
    for (let s = 0; s < b.storeys; s++) { const y = s * 3.6;
      for (let i = 0; i < n; i++) { const cx = x0 + 2 + i * 4;
        put(s ? 'wall-upper' : fronts[i % fronts.length], cx, y, 0, 0); put(s ? 'wall-lattice' : 'wall-plain', cx, y, -8, Math.PI);
        if (s) { put('gallery', cx, y, 0.12, 0); put('eave-roof', cx, y - 0.85, 0.12, 0, tint); } }
      for (const q of [-2, -6]) { put(s ? 'wall-lattice' : 'wall-plain', x0, y, q, -Math.PI / 2); put(s ? 'wall-lattice' : 'wall-plain', -x0, y, q, Math.PI / 2); }
      for (const a of [x0, -x0]) for (const c of [0, -8]) put('wall-corner', a, y, c, 0); }
    const top = b.storeys * 3.6;
    for (let i = 0; i < n; i++) put('roof-bay', x0 + 2 + i * 4, top, -4, 0, tint);
    put('roof-end', -x0, top, -4, Math.PI / 2, tint); put('roof-end', x0, top, -4, -Math.PI / 2, tint);
    put('ridge-curl', -x0, top + 2.67, -4, 0, tint); put('ridge-curl', x0, top + 2.67, -4, Math.PI, tint);
    // goods in front of each service
    const wood = 0x6a4a2c, dark = 0x3b2818;
    const crate = (x, y, z, s, r) => { kit.box(wood, x, y + s / 2, z, s, s, s, m, [0, r, 0]); kit.box(dark, x, y + s / 2, z, s * 1.04, s * 0.12, s * 1.04, m, [0, r, 0]); };
    if (b.type === 'blacksmith') {
      kit.box(0x5f5a52, -4.1, 0.3, 1.9, 1.5, 1.2, 1.1, m); kit.box(0x4a4640, -4.1, 1.5, 1.9, 0.9, 1.6, 0.7, m); // forge
      kit.box(dark, -2.2, 0, 2, 0.6, 0.6, 0.6, m); kit.box(0x5a6068, -2.2, 0.42, 2, 0.95, 0.26, 0.34, m); // anvil on its block
      kit.box(wood, 4, 0.55, 1.5, 2.3, 0.1, 0.12, m); kit.box(wood, 4, 1.15, 1.5, 2.3, 0.1, 0.12, m);
      for (const s of [-1, 1]) kit.box(dark, 4 + s * 1.15, 0.55, 1.5, 0.12, 1.5, 0.12, m);
      for (let i = 0; i < 5; i++) { kit.box(0xaab4be, 3.1 + i * 0.45, 0.95, 1.62, 0.07, 1.25, 0.03, m, [0.14, 0, 0]); kit.box(0x8a6a2e, 3.1 + i * 0.45, 0.28, 1.72, 0.22, 0.06, 0.07, m); }
    } else if (b.type === 'armor') {
      for (const x of [-4.6, -3.3, 3.5]) { kit.box(dark, x, 0.35, 1.7, 0.12, 1.3, 0.12, m); kit.box(dark, x, 1.15, 1.7, 0.95, 0.1, 0.1, m);
        kit.box(x < -4 ? 0x7f2b22 : 0x59636e, x, 0.95, 1.72, 0.66, 0.75, 0.34, m); kit.box(0x9a7b35, x, 1.28, 1.72, 0.95, 0.16, 0.42, m); kit.box(0x59636e, x, 1.6, 1.7, 0.3, 0.3, 0.32, m); }
    } else if (b.type === 'general') { kit.add('silk-rack', -4.1, -0.3, 2.3, 0.1, 1, m); kit.add('umbrella-stand', 4.2, -0.3, 2.2, -0.2, 1, m);
    } else if (b.type === 'potions') {
      kit.box(wood, -4, 0.45, 1.8, 2.6, 0.12, 0.8, m); for (const s of [-1, 1]) kit.box(dark, -4 + s * 1.2, 0.05, 1.8, 0.12, 0.8, 0.7, m);
      [0xa8322c, 0x2f5f95, 0x3f8a4a, 0x7a4a95, 0xa8322c].forEach((c, i) => { kit.box(c, -4.9 + i * 0.45, 0.66, 1.8, 0.24, 0.32, 0.24, m); kit.box(0xc9b489, -4.9 + i * 0.45, 0.86, 1.8, 0.12, 0.1, 0.12, m); });
      kit.add('potted-tree', 3.6, -0.3, 1.5, 0, 1.2, m);
    } else if (b.type === 'warehouse') { crate(5.6, -0.3, 2, 0.95, 0.1); crate(6.7, -0.3, 2.1, 0.9, -0.2); crate(6.1, 0.65, 2, 0.8, 0.4); crate(-6.4, -0.3, 1.9, 1, 0.2); crate(-5.3, -0.3, 1.8, 0.75, 0.5);
    } else if (b.type === 'stable') {
      for (let i = 0; i < 6; i++) kit.box(0xb89a52, 4.6 + (i % 3) * 0.95, -0.02 + Math.floor(i / 3) * 0.55, 2 + (i % 2) * 0.2, 0.9, 0.52, 0.6, m, [0, i * 0.13, 0]);
      const rail = (x1, z1, x2, z2) => { const len = Math.hypot(x2 - x1, z2 - z1), k = Math.round(len / 1.7);
        for (let i = 0; i <= k; i++) kit.box(dark, x1 + (x2 - x1) * i / k, 0.3, z1 + (z2 - z1) * i / k, 0.14, 1.2, 0.14, m);
        for (const y of [0.25, 0.7]) kit.box(wood, (x1 + x2) / 2, y, (z1 + z2) / 2, len, 0.1, 0.08, m, [0, -Math.atan2(z2 - z1, x2 - x1), 0]); };
      rail(-6.4, 1, -6.4, 6.4); rail(-6.4, 6.4, -1.6, 6.4); kit.box(wood, -5.6, -0.05, 3.4, 0.7, 0.45, 2, m);
    } else if (!b.grand) { kit.add('potted-tree', 3.4, -0.3, 1.2, 0, 1.1, m); }
    return m;
  }

  // ---------- map ----------
  let live = null; // per-map objects that follow the player
  api.build = function (map, ctx) {
    const { g, king, anim, tier } = ctx, rnd = rng(map.treeSeed * 3 + 1), v = map.village;
    field = makeField(map, tier === 'low' ? 150 : tier === 'medium' ? 110 : 88);
    field.decks = map.docks.map(d => { // platforms reach from the shore over the water
      let best = null, bd = 1e9; for (let i = 0; i < 24; i++) { const a = i / 24 * TAU, w = waterDist(map, d.x + Math.sin(a) * 260, d.y + Math.cos(a) * 260); if (w < bd) { bd = w; best = a; } }
      return { x: d.x + Math.sin(best) * 50, y: d.y + Math.cos(best) * 50, a: best, hw: 2 * U, hh: 1.5 * U, top: 3 }; });
    live = { map, trees: [], grass: null, horizon: null, next: 0 };
    g.add(buildTerrain(map));
    const wtex = ctx.waterTex().clone(); wtex.repeat.set(46, 46); wtex.needsUpdate = true;
    const wmat = new THREE.MeshStandardMaterial({ map: wtex, color: 0x5d8a86, transparent: true, opacity: 0.86, roughness: 0.12, metalness: 0.1, depthWrite: false });
    wmat.userData.own = true; anim.waters.push(wmat);
    const water = new THREE.Mesh(new THREE.PlaneGeometry(map.w + EDGE * 2, map.h + EDGE * 2), wmat); // shows only where the ground dips
    water.rotation.x = -Math.PI / 2; water.position.set(map.w / 2, WATER_Y, map.h / 2); water.receiveShadow = true; g.add(water);

    const kit = Kit(anim.lanternMat), ready = api.state === 'ready', tint = roofTint(king);
    const gy = (x, y) => terrainY(x, y);
    // bridges: planks over an arch that matches deckY()
    for (const b of map.bridges) { const n = 30;
      for (let i = 0; i < n; i++) { const z = ((i + 0.5) / n - 0.5) * b.h, y = bridgeArch(b, z), slope = (bridgeArch(b, z + 9) - bridgeArch(b, z - 9)) / 18;
        kit.box(i % 3 ? 0x6e5234 : 0x5c4328, b.x, y - 5, b.y + z, b.w, 10, b.h / n + 1.5, null, [-Math.atan(slope), 0, 0]); }
      for (const s of [-1, 1]) for (let i = 0; i <= 9; i++) { const z = (i / 9 - 0.5) * b.h * 0.97, y = bridgeArch(b, z), x = b.x + s * (b.w / 2 - 8);
        kit.box(0x7a2c20, x, y + 30, b.y + z, 11, 74, 11); kit.box(0x3a2617, x, y + 69, b.y + z, 16, 7, 16);
        if (i < 9) { const z2 = ((i + 1) / 9 - 0.5) * b.h * 0.97, y2 = bridgeArch(b, z2), len = Math.hypot(z2 - z, y2 - y);
          for (const k of [26, 54]) kit.box(0x7a2c20, x, (y + y2) / 2 + k, b.y + (z + z2) / 2, 7, 7, len, null, [-Math.atan2(y2 - y, z2 - z), 0, 0]); } }
      for (const s of [-1, 1]) for (const t of [-0.28, 0.28]) kit.box(0x4b3520, b.x + s * (b.w / 2 - 30), -20, b.y + t * b.h, 20, 150, 20); }

    if (ready) {
      for (const b of map.buildings) addHall(kit, b, king);
      // gates: a gate house on the road and a wall to each side
      for (const gate of map.gates) { const c = Math.cos(gate.face), s = Math.sin(gate.face), W = map.gateWall;
        kit.add('gate-house', gate.x, 0, gate.y, gate.face, 1.95, null, tint);
        for (const k of [-1, 1]) for (let i = 0; i < 4; i++) { const off = k * (W.half + 3 * U + i * 6 * U);
          kit.add('garden-wall', gate.x + c * off, 0, gate.y - s * off, gate.face, 1.5, null, tint);
          if (i === 3) { const e = k * (W.half + W.wall); kit.add('garden-pillar', gate.x + c * e, 0, gate.y - s * e, gate.face, 1.5, null, tint); } } }
      if (map.pagoda) { const p = map.pagoda; kit.add('pagoda-base', p.x, 0, p.y, 0, 1, null, tint);
        kit.add('pagoda-storey', p.x, 3.6 * U, p.y, 0, [0.92, 1], null, tint); kit.add('pagoda-storey', p.x, 7.2 * U, p.y, 0, [0.846, 1], null, tint);
        kit.add('pagoda-top', p.x, 10.8 * U, p.y, 0, [0.846, 1], null, tint); }
      if (map.pavilion) kit.add('pavilion-six', map.pavilion.x, 0, map.pavilion.y, 0.3, 1.15, null, tint);
      const roofed = /stall|stage/; // stone and lantern pieces keep their own greys
      const heavy = /bamboo|lotus|plum|willow|drum|rack|umbrella/; // weak devices skip the small scenery
      const deco = (name, mx, my, ry, s, y) => tier === 'low' && heavy.test(name) ? 0 : kit.add(name, v.x + mx * U, y || 0, v.y + my * U, ry || 0, s, null, roofed.test(name) ? tint : null);
      deco('stone-lions', -4.6, -15.4, 0, 1.5); deco('stone-lions', 4.6, -15.4, 0, 1.5); deco('great-drum', -8.6, -15.2, 0.4, 1.35);
      deco('dumpling-stall', -12.2, 8.6, 1.1, 1); deco('dumpling-stall', 12.4, -5.4, -1.9, 1); deco('umbrella-stand', 12.6, 6, -1.4, 1.1); deco('silk-rack', -12.6, -6.3, 1.4, 1);
      deco('opera-stage', 42, -33, -0.5, 1.15); deco('stone-table', -30, 27, 0, 1); deco('stone-table', 29, 27, 1, 1); deco('rock-pond', -40, -28, 0, 1);
      for (const [x, y] of [[-9.5, 6], [9.5, 6], [-9.5, -6], [9.5, -6], [-5, 22], [5, 22], [-5, 42], [5, 42], [-34, -4.4], [34, -4.4], [-54, 4.4], [54, 4.4], [-19, -44], [-10.5, -58], [-5.8, 57], [5.8, 57]])
        deco('festival-lantern', x, y, Math.atan2(-x, -y), 1.15);
      for (const [x, y, s] of [[-12.5, 13.5, 1.35], [13, 13, 1.25], [-27, -24, 1.4], [30, -25, 1.3], [-29, 20, 1.3], [7, 24, 1.1]]) deco('plum-tree', x, y, x, s);
      if (tier !== 'low') for (const [x, y, s] of [[28, 39, 1.6], [45, 29, 1.7], [44, 41, 1.5], [-39, 26, 1.6], [-27, 39, 1.5]]) kit.add('willow', v.x + x * U, 0, v.y + y * U, y, s, null, (r, gr, b) => gr > r ? [r * 0.62, gr * 0.5, b * 0.5] : [r, gr, b]);
      for (const [x, y, s] of [[-40, -37, 1.6], [-26, -39, 1.5], [-43, -24, 1.5], [33, -16, 1.4], [-50, 15, 1.5], [50, -16, 1.5], [26, 42, 1.4], [-10, 44, 1.4]]) deco('bamboo-grove', x, y, x + y, s);
      for (const [x, y, s] of [[-38, -18, 1.3], [29, 28, 1.2], [44, 35, 1.4], [-24, 28, 1.1], [12, 44, 1.2]]) deco('scholar-rock-large', x, y, x, s);
      for (const [x, y] of [[33, 33], [39, 36], [-77, 34], [-84, 38], [81, 28], [88, 33]]) deco('lotus-patch', x, y, x, 1.2, WATER_Y);
      deco('water-wheel', 9, 86 - 11.6, Math.PI, 1.3, 0);
      for (const d of field.decks) kit.add('water-platform', d.x, 2, d.y, d.a, 1, null, tint);
      // boats float on their own so they can bob
      for (const [i, x, y, a] of [[0, 33.5, 36.5, 0.7], [1, -90, -74, 1.9], [2, -74, -70, 0.4], [3, 92, -66, 2.4], [4, -18, 83, 1.5]]) {
        const bg = new THREE.Group(), bk = Kit(anim.lanternMat); bk.add('sampan', 0, 0, 0, a, 1.05); bk.bake(bg, 1e9);
        bg.position.set(v.x + x * U, WATER_Y, v.y + y * U); g.add(bg); anim.boats.push({ group: bg, baseY: WATER_Y, phase: i * 1.7 }); }
    } else if (api.state === 'failed') for (const b of map.buildings) { // code-drawn stand-ins at the same size
      const h = ctx.buildBuilding(Object.assign({}, b, { w: 160, h: 104 }), map); h.scale.set(b.w / 160, 2.3 * b.storeys, b.h / 104); h.rotation.y = b.face; g.add(h); }

    // banners at the gates and the great hall
    const flags = map.gates.flatMap(t => [-1, 1].map(k => [t.x + Math.cos(t.face) * k * 330 + Math.sin(t.face) * 90, t.y - Math.sin(t.face) * k * 330 + Math.cos(t.face) * 90, 480, t.face]))
      .concat([-1, 1].map(k => [v.x + k * 700, v.y - 1010, 430, 0]));
    for (const [x, y, h, a] of flags) { kit.box(0x3a2617, x, h / 2, y, 10, h, 10); kit.box(0xb08a3a, x, h + 8, y, 17, 17, 17);
      const f = ctx.makeFlag(king, 92, 190); f.position.set(x, h - 14, y); f.rotation.y = a; g.add(f); }
    kit.bake(g, 2200); live.baked = kit.baked; live.bakedFar = tier === 'low' ? 3800 : tier === 'medium' ? 7000 : 12000;
    // signboards over the shop doors
    const names = { blacksmith: 'الحداد', warehouse: 'المخزن', general: 'المتجر العام', armor: 'الدروع', potions: 'الجرعات', stable: 'الإسطبل' };
    for (const b of map.buildings) { const label = b.ar || names[b.type]; if (!label) continue;
      const sign = ctx.textSprite(label, { board: 'rgba(46,26,14,.94)', w: b.grand ? 430 : 330, size: 58 });
      const out = b.h / 2 + (b.storeys > 1 ? 150 : 100); sign.position.set(b.x + Math.sin(b.face) * out, b.storeys > 1 ? 205 : 255, b.y + Math.cos(b.face) * out); g.add(sign); }
    // lantern light around the square after dark
    live.lamps = (tier === 'low' ? [] : [[-9.5, 6], [9.5, 6], [-9.5, -6], [9.5, -6]].slice(0, tier === 'high' ? 4 : 2)).map(([x, y]) => {
      const l = new THREE.PointLight(0xffa85a, 0, 1150, 0); l.position.set(v.x + x * U, 150, v.y + y * U); g.add(l); return l; });
    if (ready) plantForest(map, g, tier, rnd);
    scatterRocks(map, g, tier, rnd);
    if (tier !== 'low') growGrass(map, g, tier);
    raiseHorizon(map, g);
  };

  // ---------- forest: each block of the map has a detailed and a light version ----------
  function openGround(map, x, y, pad) {
    if (waterDist(map, x, y) < 60 + pad || roadDist(map, x, y) < 70 + pad) return false;
    for (const s of map.solids || []) if (Math.hypot(x - s.x, y - s.y) < Math.hypot(s.hw, s.hh) + 90 + pad) return false;
    for (const s of [map.portal, map.spawn, ...map.travel, ...map.docks, ...map.campfires, ...map.stones, ...map.gates]) if (Math.hypot(x - s.x, y - s.y) < 330 + pad) return false;
    return true;
  }
  // both faces of a leaf or blade are lit alike
  const ONE_SIDE = ['#include <normal_fragment_begin>', 'float faceDirection = 1.; vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;'];
  function leafMat(map, color) {
    const m = new THREE.MeshStandardMaterial({ map, color, alphaTest: 0.38, side: THREE.DoubleSide, roughness: 1, envMapIntensity: 0.5 });
    m.onBeforeCompile = sh => { sh.fragmentShader = sh.fragmentShader
      // averaged-out alpha would thin the leaves away in the distance, so it grows with the mip level
      .replace('#include <map_fragment>', `#include <map_fragment>
        { vec2 dx = dFdx(vMapUv) * 512., dy = dFdy(vMapUv) * 512.; diffuseColor.a *= 1. + max(0., .5 * log2(max(dot(dx, dx), dot(dy, dy)))) * .75;
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(dot(diffuseColor.rgb, vec3(.3, .6, .1))) * vec3(1.05, 1., .78), .3); }`)
      .replace(...ONE_SIDE); };
    return m;
  }
  function plantForest(map, g, tier, rnd) {
    const spots = [], v = map.village, want = Math.round(map.treeCount * (tier === 'low' ? 0.5 : tier === 'medium' ? 0.8 : 1));
    for (let guard = want * 30; spots.length < want && guard > 0; guard--) {
      const x = 100 + rnd() * (map.w - 200), y = 100 + rnd() * (map.h - 200), dv = Math.hypot(x - v.x, y - v.y);
      if (dv < v.r * 0.62 || (dv < v.r * 1.05 && rnd() > 0.35) || wave(x * 2.2, y * 2.4) < 0.3 + rnd() * 0.45 || !openGround(map, x, y, 0)) continue;
      const k = rnd(); spots.push({ x, y, kind: k < 0.42 ? 'oak' : k < 0.72 ? 'elm' : 'pine', h: (7 + rnd() * 6) * U, a: rnd() * TAU });
    }
    for (let i = 0; i < want * 0.75; i++) { // dense belt that closes the horizon
      const side = i % 4, t = rnd() * (map.w + 3600) - 1800, d = 380 - rnd() * 2300;
      const x = side < 2 ? t : side === 2 ? d : map.w - d, y = side === 0 ? d : side === 1 ? map.h - d : t;
      if (waterDist(map, x, y) < 120 || roadDist(map, x, y) < 200) continue;
      spots.push({ x, y, kind: rnd() < 0.62 ? 'pine' : 'oak', h: (9 + rnd() * 8) * U, a: rnd() * TAU });
    }
    const mats = {}; for (const k of ['oak', 'elm', 'pine']) { const t = k === 'pine' ? 'pine' : 'oak';
      mats[k + '-bark'] = new THREE.MeshStandardMaterial({ map: TEX['bark-' + t], color: k === 'pine' ? 0xb0a090 : 0x8a7566, roughness: 1 });
      mats[k + '-leaf'] = leafMat(TEX['leaf-' + t], k === 'pine' ? 0xa9b58a : k === 'elm' ? 0xc4bb78 : 0xa4ad72); }
    const size = 2700, blocks = new Map(), M = new THREE.Object3D();
    for (const s of spots) { const key = Math.floor(s.x / size) + ':' + Math.floor(s.y / size); if (!blocks.has(key)) blocks.set(key, []); blocks.get(key).push(s); }
    for (const [key, list] of blocks) { const [bx, by] = key.split(':').map(Number), near = new THREE.Group(), far = new THREE.Group();
      for (const kind of ['oak', 'elm', 'pine']) { const mine = list.filter(s => s.kind === kind); if (!mine.length) continue;
        for (const [lod, parent] of [[0, near], [1, far]]) for (const part of TREES[kind + lod]) {
          const im = new THREE.InstancedMesh(part.geo, mats[kind + (part.leaf ? '-leaf' : '-bark')], mine.length);
          mine.forEach((s, i) => { M.position.set(s.x, terrainY(s.x, s.y) - 12, s.y); M.rotation.set(0, s.a, 0); M.scale.setScalar(s.h); M.updateMatrix(); im.setMatrixAt(i, M.matrix); });
          im.castShadow = lod === 0; im.receiveShadow = lod === 0; im.computeBoundingSphere(); parent.add(im); } }
      near.visible = false; g.add(near, far); live.trees.push({ near, far, x0: bx * size, y0: by * size, size }); }
    live.treeDetail = tier === 'high' ? 1000 : tier === 'medium' ? 300 : -1;
    // bushes: the crown of a light tree, sunk into the ground
    const leaf = TREES.oak1.find(p => p.leaf); if (!leaf || tier === 'low') return;
    const bush = leaf.geo.clone(); bush.computeBoundingBox(); const c = bush.boundingBox.getCenter(new THREE.Vector3()), h = bush.boundingBox.max.y - bush.boundingBox.min.y;
    bush.translate(-c.x, -c.y, -c.z).scale(1 / h, 1 / h, 1 / h);
    const bs = []; for (let guard = 6000; bs.length < (tier === 'high' ? 420 : 220) && guard > 0; guard--) { const x = 60 + rnd() * (map.w - 120), y = 60 + rnd() * (map.h - 120);
      if (Math.hypot(x - v.x, y - v.y) > 1900 && openGround(map, x, y, -40)) bs.push([x, y]); }
    const im = new THREE.InstancedMesh(bush, mats['oak-leaf'], bs.length);
    bs.forEach(([x, y], i) => { M.position.set(x, terrainY(x, y) + 26, y); M.rotation.set(0, rnd() * TAU, 0); M.scale.set(150 + rnd() * 110, 96 + rnd() * 60, 150 + rnd() * 110); M.updateMatrix(); im.setMatrixAt(i, M.matrix); });
    im.castShadow = tier === 'high'; im.receiveShadow = true; im.computeBoundingSphere(); g.add(im);
  }
  function scatterRocks(map, g, tier, rnd) {
    const geo = new THREE.IcosahedronGeometry(0.5, 2), p = geo.attributes.position, v = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); const k = 0.82 + 0.22 * Math.sin(v.x * 9 + 1) * Math.cos(v.y * 7) + 0.14 * Math.sin(v.z * 13 + v.y * 5); v.multiplyScalar(k); p.setXYZ(i, v.x, v.y * 0.72, v.z); }
    geo.computeVertexNormals(); const n = geo.attributes.position.count, col = new Uint8Array(n * 4).fill(255);
    for (let i = 0; i < n; i++) { col[i * 4] = 92; col[i * 4 + 1] = 88; col[i * 4 + 2] = 78; } geo.setAttribute('color', new THREE.BufferAttribute(col, 4, true));
    const rock = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, map: grungeTex() });
    const list = [], M = new THREE.Object3D(); for (let guard = 5000; list.length < (tier === 'low' ? 90 : 230) && guard > 0; guard--) { const x = 60 + rnd() * (map.w - 120), y = 60 + rnd() * (map.h - 120), shore = Math.abs(waterDist(map, x, y)) < 130;
      if ((shore && roadDist(map, x, y) > 260) || (rnd() < 0.25 && Math.hypot(x - map.village.x, y - map.village.y) > 2600 && openGround(map, x, y, -20))) list.push([x, y, shore ? 40 + rnd() * 90 : 60 + rnd() * rnd() * 260]); }
    const falls = map.waters.find(w => w.type === 'waterfall'); // cliff behind the waterfall
    if (falls) for (let i = 0; i < 15; i++) list.push([falls.x - 900 + i * 128 + rnd() * 60, falls.y - 300 - rnd() * 260, 520 + rnd() * 420]);
    const im = new THREE.InstancedMesh(geo, rock, list.length);
    list.forEach(([x, y, s], i) => { M.position.set(x, terrainY(x, y) + s * 0.12, y); M.rotation.set(rnd() * 0.5, rnd() * TAU, rnd() * 0.5); M.scale.set(s, s * (0.7 + rnd() * 0.5), s * (0.8 + rnd() * 0.4)); M.updateMatrix(); im.setMatrixAt(i, M.matrix); });
    im.castShadow = im.receiveShadow = true; im.computeBoundingSphere(); g.add(im);
  }
  // ---------- grass: a fixed number of tufts that wraps around the player ----------
  function growGrass(map, g, tier) {
    const n = tier === 'high' ? 7000 : 2600, span = tier === 'high' ? 3400 : 2400, rnd = rng(911), base = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) { base[i * 4] = rnd() * span; base[i * 4 + 1] = rnd() * span; base[i * 4 + 2] = rnd() * TAU; base[i * 4 + 3] = 0.5 + rnd() * 0.55; }
    const a = new THREE.PlaneGeometry(58, 44).translate(0, 20, 0), b = a.clone().rotateY(Math.PI / 2), geo = THREE.BufferGeometryUtils.mergeGeometries([a, b]);
    const nor = geo.attributes.normal; for (let i = 0; i < nor.count; i++) nor.setXYZ(i, 0, 1, 0);
    const blade = new THREE.MeshStandardMaterial({ map: tuftTex(), color: 0xc9cfa6, alphaTest: 0.3, side: THREE.DoubleSide, roughness: 1, envMapIntensity: 0.35 });
    blade.onBeforeCompile = sh => { sh.fragmentShader = sh.fragmentShader.replace(...ONE_SIDE) // roots fade into the turf
      .replace('#include <color_fragment>', '#include <color_fragment>\n diffuseColor.rgb *= mix(.72, 1.05, vMapUv.y);'); };
    const im = new THREE.InstancedMesh(geo, blade, n);
    im.receiveShadow = true; im.frustumCulled = false; g.add(im);
    live.grass = { im, base, n, span, at: new Float32Array(n * 2).fill(1e9), px: 1e9, py: 1e9 };
  }
  const T = new THREE.Object3D();
  function wrapGrass(px, py) {
    const q = live.grass; if (Math.hypot(px - q.px, py - q.py) < 90) return; q.px = px; q.py = py; let touched = false;
    for (let i = 0; i < q.n; i++) { const bx = q.base[i * 4], by = q.base[i * 4 + 1];
      const x = Math.round((px - bx) / q.span) * q.span + bx, y = Math.round((py - by) / q.span) * q.span + by;
      if (q.at[i * 2] === x && q.at[i * 2 + 1] === y) continue; q.at[i * 2] = x; q.at[i * 2 + 1] = y; touched = true;
      const f = field, k = clamp(Math.round((y + EDGE) / f.cell), 0, f.ny) * (f.nx + 1) + clamp(Math.round((x + EDGE) / f.cell), 0, f.nx), h = terrainY(x, y);
      const grows = f.mix[k * 2] < 0.42 && f.mix[k * 2 + 1] < 0.3 && h > -6;
      T.position.set(x, grows ? h : -900, y); T.rotation.set(0, q.base[i * 4 + 2], 0); T.scale.setScalar(grows ? q.base[i * 4 + 3] : 0.001); T.updateMatrix(); q.im.setMatrixAt(i, T.matrix); }
    if (touched) q.im.instanceMatrix.needsUpdate = true;
  }
  // ---------- far mountains that stay on the horizon ----------
  function raiseHorizon(map, g) {
    const rnd = rng(4471), h = new THREE.Group(), mats = [0.42, 0.6].map(haze => Object.assign(new THREE.MeshBasicMaterial({ fog: false, vertexColors: true }), { userData: { haze } }));
    for (let i = 0; i < 44; i++) { const far = i % 2, a = i / 44 * TAU + rnd() * 0.1, r = far ? 11600 : 10200, geo = new THREE.ConeGeometry(1, 1, 14, 7), p = geo.attributes.position;
      const col = new Float32Array(p.count * 3); for (let k = 0; k < p.count; k++) { const t = p.getY(k) + 0.5, j = 1 + (Math.sin(k * 12.9 + i * 3) * 0.5) * (1 - t) * 0.5; p.setX(k, p.getX(k) * j); p.setZ(k, p.getZ(k) * j); p.setY(k, p.getY(k) + Math.sin(k * 7.7 + i) * 0.035); const s = 0.72 + t * 0.28 + Math.sin(k * 5.1) * 0.06; col[k * 3] = col[k * 3 + 1] = col[k * 3 + 2] = s; }
      geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
      const m = new THREE.Mesh(geo, mats[far]), w = 2600 + rnd() * 2200, t = (far ? 2300 : 1300) + rnd() * 1500; m.scale.set(w, t, w); m.position.set(Math.cos(a) * r, t * 0.36, Math.sin(a) * r); m.rotation.y = rnd() * TAU; h.add(m); }
    g.add(h); live.horizon = { group: h, mats, base: new THREE.Color(0x4f5a46) };
  }

  // ---------- per frame ----------
  api.update = function (map, focus, fogColor, now, night) {
    if (!live || live.map !== map) return;
    for (const l of live.lamps) l.intensity = night * 1.5;
    if (live.horizon) { live.horizon.group.position.set(focus.x, 0, focus.z);
      const light = Math.max(fogColor.r, fogColor.g, fogColor.b);
      for (const m of live.horizon.mats) m.color.copy(live.horizon.base).multiplyScalar(0.25 + light).lerp(fogColor, m.userData.haze); }
    if (live.grass) wrapGrass(focus.x, focus.z);
    if (now < live.next) return; live.next = now + 250;
    for (const m of live.baked) { const b = m.geometry.boundingSphere; m.visible = Math.hypot(b.center.x - focus.x, b.center.z - focus.z) - b.radius < live.bakedFar; }
    for (const t of live.trees) { const dx = Math.max(t.x0 - focus.x, 0, focus.x - t.x0 - t.size), dy = Math.max(t.y0 - focus.z, 0, focus.z - t.y0 - t.size), d = Math.hypot(dx, dy);
      t.near.visible = d < live.treeDetail; t.far.visible = !t.near.visible && d < (live.treeDetail < 0 ? 5200 : 9000); }
  };
  // the spot on the ground (or at the foot of a wall) a click points at
  api.rayGround = function (map, o, d) {
    if (!field || field.map !== map) return null;
    for (let t = 30; t < 9000; t += 30) { const x = o.x + d.x * t, y = o.y + d.y * t, z = o.z + d.z * t;
      let hit = y <= api.groundY(map, x, z);
      if (!hit) for (const s of map.solids || []) { if (y > s.tall) continue; const dx = x - s.x, dz = z - s.y, c = Math.cos(s.a), n = Math.sin(s.a);
        if (Math.abs(dx * c - dz * n) < s.hw && Math.abs(dx * n + dz * c) < s.hh) { hit = true; break; } }
      if (hit) { const p = WORLD.collide(map, x, z, 40); return { x: clamp(p.x, 30, map.w - 30), y: clamp(p.y, 30, map.h - 30) }; } }
    return null;
  };
  // how far the camera can pull back from `from` before a wall gets in the way (0..1)
  api.clearView = function (map, from, to) {
    if (!map.solids || !field || field.map !== map) return 1;
    for (let i = 2; i <= 20; i++) { const t = i / 20, x = from.x + (to.x - from.x) * t, y = from.y + (to.y - from.y) * t, z = from.z + (to.z - from.z) * t;
      if (y < terrainY(x, z) + 14) return Math.max(0.12, (i - 1) / 20);
      for (const s of map.solids) { if (y > s.tall) continue; const dx = x - s.x, dz = z - s.y; if (Math.abs(dx) + Math.abs(dz) > (s.hw + s.hh) * 1.5 + 160) continue;
        const c = Math.cos(s.a), n = Math.sin(s.a); if (Math.abs(dx * c - dz * n) < s.hw + 45 && Math.abs(dx * n + dz * c) < s.hh + 45) return Math.max(0.12, (i - 1.4) / 20); } }
    return 1;
  };
})();
