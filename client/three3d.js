'use strict';
/* Real 3D client layer (Three.js r186, vendored locally in three.min.js, MIT).
   Renders the same server-authoritative world in true 3D: rotating
   third-person camera, procedural 3D village/buildings/characters/monsters,
   day/night sky, shadows, water, glowing stones and skill effects.
   It changes NO gameplay: accounts/combat/economy/talents/attributes/boxing/
   chat/friends/proximity voice/updates/admin all stay in game.js + server.
   Stage one focus is the Red Kingdom 1-20 map; the scene builder is
   data-driven from shared/world.js, so every other map (Red 20-35, Blue,
   Yellow, caves, war ground) renders in the same 3D style with its own
   terrain palette. If WebGL is unavailable or the player turns 3D off in
   settings, the improved 2D renderer (graphics.js) takes over unchanged. */
(function () {
  const params = new URLSearchParams(location.search);
  const settings = () => window.GAME_SETTINGS || {};
  function wanted() {
    if (params.get('3d') === '0') return false;
    if (params.get('3d') === '1') return true;
    return settings().render3d !== 'off';
  }
  const api = window.THREE3D = { active: false, version: '3.3.0', ready: false,
    project: () => null, cameraBasis: null, setEnabled: null, stats: () => ({}) };
  if (typeof THREE === 'undefined' || !window.WORLD) return;

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const TAU = Math.PI * 2;
  function hash(n) { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }
  function rng(seed) { let s = (seed >>> 0) || 1; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
  function quality() {
    const s = settings();
    if (s.batterySaver) return 'low';
    return ['low', 'medium', 'high', 'ultra'].includes(s.quality) ? s.quality : 'high';
  }
  // Upscale presets: supersampling is capped by a pixel budget so a 4K TV,
  // ROG Ally (1080p), Steam Deck and phones each stay playable.
  const Q = () => quality() === 'low'
    ? { pr: 1, ss: 1, maxPixels: 1300000, shadow: 0, bloom: false, grass: 0, deco: 0.45, labels: 850, weather: 0, grade: 0 }
    : quality() === 'medium'
      ? { pr: 1.5, ss: 1.12, maxPixels: 3800000, shadow: 2048, bloom: false, grass: 1500, deco: 0.85, labels: 1200, weather: 550, grade: 0.45 }
      : quality() === 'ultra'
        ? { pr: 2.5, ss: 1.9, maxPixels: 17000000, shadow: 4096, bloom: true, grass: 5200, deco: 1.25, labels: 1600, weather: 1600, grade: 1 }
        : { pr: 2, ss: 1.45, maxPixels: 10500000, shadow: 3072, bloom: true, grass: 3200, deco: 1.05, labels: 1450, weather: 1100, grade: 0.82 };

  // ---------- renderer / scene / camera ----------
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance', stencil: false });
  } catch (e) { return; } // no WebGL: 2D fallback stays in charge
  const glCanvas = renderer.domElement;
  glCanvas.id = 'game3d';
  glCanvas.setAttribute('aria-label', 'عالم اللعبة ثلاثي الأبعاد');
  document.body.insertBefore(glCanvas, document.body.firstChild);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.02;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0xcfe4f2, 1550, 5800);
  const camera = new THREE.PerspectiveCamera(55, 1, 4, 9000);
  const hemi = new THREE.HemisphereLight(0xbfd9ff, 0x5a6b45, 0.92); scene.add(hemi);
  const fill = new THREE.DirectionalLight(0xbfd4ff, 0.32);
  fill.position.set(-900, 700, -600); scene.add(fill); scene.add(fill.target);
  const sun = new THREE.DirectionalLight(0xfff2d8, 2.6);
  sun.castShadow = true;
  sun.shadow.mapSize.set(3072, 3072);
  sun.shadow.camera.left = -840; sun.shadow.camera.right = 840;
  sun.shadow.camera.top = 840; sun.shadow.camera.bottom = -840;
  sun.shadow.camera.near = 100; sun.shadow.camera.far = 4200;
  sun.shadow.bias = -0.00028; sun.shadow.normalBias = 1.15; sun.shadow.radius = 4;
  scene.add(sun); scene.add(sun.target);
  const moonLight = new THREE.DirectionalLight(0x8fb4ff, 0); scene.add(moonLight);

  // optional bloom (high quality only); failure falls back to direct render
  let composer = null, bloomPass = null, gradePass = null;
  try {
    if (THREE.EffectComposer && THREE.RenderPass && THREE.UnrealBloomPass && THREE.OutputPass) {
      composer = new THREE.EffectComposer(renderer);
      composer.addPass(new THREE.RenderPass(scene, camera));
      bloomPass = new THREE.UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.5, 0.55, 0.74);
      composer.addPass(bloomPass);
      composer.addPass(new THREE.OutputPass());
      if (THREE.ShaderPass) {
        // Final original grade: gentle contrast/saturation, vignette and
        // edge-aware sharpening/FXAA-style smoothing at display resolution.
        gradePass = new THREE.ShaderPass({
          uniforms: { tDiffuse: { value: null }, resolution: { value: new THREE.Vector2(innerWidth, innerHeight) },
            strength: { value: 0.75 } },
          vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
          fragmentShader: [
            'uniform sampler2D tDiffuse; uniform vec2 resolution; uniform float strength; varying vec2 vUv;',
            'void main(){ vec2 px = 1.0 / resolution;',
            ' vec3 c = texture2D(tDiffuse, vUv).rgb;',
            ' vec3 blur = (texture2D(tDiffuse, vUv + vec2(px.x,0.0)).rgb + texture2D(tDiffuse, vUv - vec2(px.x,0.0)).rgb +',
            '   texture2D(tDiffuse, vUv + vec2(0.0,px.y)).rgb + texture2D(tDiffuse, vUv - vec2(0.0,px.y)).rgb) * 0.25;',
            ' c += (c - blur) * (0.42 * strength);',
            ' float lum = dot(c, vec3(0.2126,0.7152,0.0722));',
            ' c = mix(vec3(lum), c, 1.0 + 0.13 * strength);',
            ' c = (c - 0.5) * (1.0 + 0.07 * strength) + 0.5;',
            ' float vig = smoothstep(0.92, 0.38, length(vUv - 0.5) * 1.35);',
            ' c *= mix(1.0, 0.86 + 0.14 * vig, strength);',
            ' gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0); }',
          ].join('\n'),
        });
        composer.addPass(gradePass);
      }
    }
  } catch (e) { composer = null; gradePass = null; }

  // ---------- procedural canvas textures (original, code-drawn) ----------
  const texCache = {};
  function makeTex(key, size, draw, rx, ry) {
    if (texCache[key]) return texCache[key];
    const c = document.createElement('canvas'); c.width = c.height = size;
    draw(c.getContext('2d'), size);
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(rx || 1, ry || 1);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = Math.min(16, renderer.capabilities.getMaxAnisotropy());
    t.generateMipmaps = true;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.magFilter = THREE.LinearFilter;
    texCache[key] = t; return t;
  }
  function speckle(g, size, colors, n, rMin, rMax, seed) {
    const rnd = rng(seed);
    for (let i = 0; i < n; i++) {
      g.fillStyle = colors[i % colors.length];
      g.globalAlpha = 0.16 + rnd() * 0.34;
      g.beginPath();
      g.ellipse(rnd() * size, rnd() * size, rMin + rnd() * rMax, (rMin + rnd() * rMax) * 0.62, rnd() * 3, 0, 7);
      g.fill();
    }
    g.globalAlpha = 1;
  }
  const PAL = {
    green: { ground: '#47763a', g2: '#3c6831', g3: '#558a44', dirt: '#8a6f4d', plaza: '#b39b72',
      street: '#a68a62', water: 0x1f6fb8, sand: '#d9c08a', rock: 0x7d7d84, trunk: 0x5a3d22,
      leaf: 0x2e6b34, leaf2: 0x3f8a42, leaf3: 0x57a84e, sky: 0xcfe4f2, fog: 0xcfe4f2 },
    snow: { ground: '#e8f0f6', g2: '#d7e5f0', g3: '#f6fafc', dirt: '#b9c9d6', plaza: '#c3d2de',
      street: '#b7c9d7', water: 0x8fc3e2, sand: '#eef4f9', rock: 0x8a99a8, trunk: 0x4a3626,
      leaf: 0x1f4a3a, leaf2: 0x2a5f4a, leaf3: 0x3a7a5c, sky: 0xdcecf6, fog: 0xdcecf6 },
    desert: { ground: '#e3c37e', g2: '#d9b56a', g3: '#eed094', dirt: '#c39e57', plaza: '#d9ba7d',
      street: '#cfae6d', water: 0x1fa8a0, sand: '#f0d79c', rock: 0xa8845c, trunk: 0x7a5a34,
      leaf: 0x2f7a4a, leaf2: 0x3f9a5a, leaf3: 0x57b86e, sky: 0xf2e3c2, fog: 0xf0dfba },
    cave: { ground: '#38334a', g2: '#2e2a3e', g3: '#463f5c', dirt: '#4d4664', plaza: '#554e6e',
      street: '#4a4362', water: 0x1f6fb8, sand: '#554e6e', rock: 0x5f5878, trunk: 0x3a2f26,
      leaf: 0x3a5a4a, leaf2: 0x4a7a5c, leaf3: 0x5c9a72, sky: 0x14121e, fog: 0x14121e },
    icecave: { ground: '#46617e', g2: '#3a526c', g3: '#557695', dirt: '#62829d', plaza: '#6d8dab',
      street: '#5d7c99', water: 0x8fc3e2, sand: '#7d9cba', rock: 0x84a0b8, trunk: 0x3a2f26,
      leaf: 0x2a5f5a, leaf2: 0x3a7a72, leaf3: 0x4a9a8c, sky: 0x101a26, fog: 0x101a26 },
    sandcave: { ground: '#65502f', g2: '#554326', g3: '#77603c', dirt: '#847044', plaza: '#927c4e',
      street: '#7d6a42', water: 0x1fa8a0, sand: '#9a845a', rock: 0x8a724e, trunk: 0x4a3626,
      leaf: 0x3a6b42, leaf2: 0x4a8a54, leaf3: 0x5ca868, sky: 0x1c140c, fog: 0x1c140c },
  };
  function groundTex(terrain) {
    const p = PAL[terrain] || PAL.green;
    return makeTex('ground:' + terrain, 2048, (g, s) => {
      g.fillStyle = p.ground; g.fillRect(0, 0, s, s);
      speckle(g, s, [p.g2, p.g3, p.dirt], 9000, 3, 34, terrain.length * 977 + 13);
      const rnd = rng(terrain.length * 331 + 7);
      if (terrain === 'green') {
        g.strokeStyle = 'rgba(90,160,70,.55)'; g.lineWidth = 1.6;
        for (let i = 0; i < 6200; i++) { const x = rnd() * s, y = rnd() * s;
          g.beginPath(); g.moveTo(x, y);
          g.quadraticCurveTo(x + 2, y - 7, x + (rnd() * 9 - 4.5), y - 11 - rnd() * 8); g.stroke(); }
      } else if (terrain === 'snow' || terrain === 'icecave') {
        g.fillStyle = '#ffffff';
        for (let i = 0; i < 500; i++) { g.globalAlpha = 0.3 + rnd() * 0.65;
          g.beginPath(); g.arc(rnd() * s, rnd() * s, 1 + rnd() * 2.2, 0, 7); g.fill(); }
        g.globalAlpha = 1;
      } else if (terrain === 'desert' || terrain === 'sandcave') {
        g.strokeStyle = 'rgba(165,125,60,.5)'; g.lineWidth = 2.4;
        for (let i = 0; i < 42; i++) { const y = rnd() * s; g.beginPath(); g.moveTo(0, y);
          g.bezierCurveTo(s * 0.3, y - 18 + rnd() * 36, s * 0.7, y - 18 + rnd() * 36, s, y); g.stroke(); }
      } else {
        g.strokeStyle = 'rgba(0,0,0,.45)'; g.lineWidth = 1.8;
        for (let i = 0; i < 60; i++) { let x = rnd() * s, y = rnd() * s; g.beginPath(); g.moveTo(x, y);
          for (let j = 0; j < 4; j++) { x += rnd() * 60 - 30; y += rnd() * 40 - 20; g.lineTo(x, y); } g.stroke(); }
        g.fillStyle = '#b45cff';
        for (let i = 0; i < 90; i++) { g.globalAlpha = 0.25 + rnd() * 0.55;
          g.beginPath(); g.arc(rnd() * s, rnd() * s, 1 + rnd() * 2.6, 0, 7); g.fill(); }
        g.globalAlpha = 1;
      }
    }, 34, 34);
  }
  function cobbleTex(terrain) {
    const p = PAL[terrain] || PAL.green;
    return makeTex('cobble:' + terrain, 2048, (g, s) => {
      g.fillStyle = p.plaza; g.fillRect(0, 0, s, s);
      const rnd = rng(terrain.length * 613 + 3), cell = 170;
      for (let y = 0; y < s / cell; y++) for (let x = -1; x < s / cell; x++) {
        const ox = (y % 2) * cell * 0.5;
        g.fillStyle = [p.plaza, p.street, p.dirt][Math.floor(rnd() * 3)];
        g.globalAlpha = 0.75 + rnd() * 0.25;
        g.beginPath(); g.roundRect(x * cell + ox + 3, y * cell + 3, cell - 6, cell - 7, 13); g.fill();
        g.fillStyle = 'rgba(255,255,255,.13)';
        g.beginPath(); g.roundRect(x * cell + ox + 8, y * cell + 7, cell - 18, (cell - 7) * 0.38, 9); g.fill();
      }
      g.globalAlpha = 1;
      speckle(g, s, [p.dirt, p.street], 3200, 1, 9, 99);
    }, 14, 14);
  }
  const plasterTex = () => makeTex('plaster', 1024, (g, s) => {
    g.fillStyle = '#e9dcc2'; g.fillRect(0, 0, s, s);
    speckle(g, s, ['#dfcfae', '#f2e8d2', '#d3bf98', '#c9b184'], 4200, 2, 20, 41);
  }, 2, 1);
  const woodTex = () => makeTex('wood', 1024, (g, s) => {
    g.fillStyle = '#7a5636'; g.fillRect(0, 0, s, s);
    const rnd = rng(17);
    for (let x = 0; x < s; x += 64) {
      g.fillStyle = ['#86613e', '#6f4e30', '#7d5836'][Math.floor(rnd() * 3)];
      g.fillRect(x, 0, 62, s);
      g.strokeStyle = 'rgba(50,32,16,.65)'; g.lineWidth = 2;
      g.beginPath(); g.moveTo(x, 0); g.lineTo(x, s); g.stroke();
      g.strokeStyle = 'rgba(60,40,20,.4)'; g.lineWidth = 1.2;
      for (let i = 0; i < 14; i++) { const gx = x + 4 + rnd() * 54;
        g.beginPath(); g.moveTo(gx, 0); g.bezierCurveTo(gx + 3, s * 0.3, gx - 3, s * 0.6, gx, s); g.stroke(); }
    }
  }, 1, 1);
  function roofTex(color, dark) {
    return makeTex('roof:' + color, 1024, (g, s) => {
      g.fillStyle = color; g.fillRect(0, 0, s, s);
      const rnd = rng(color.length * 101 + 5);
      for (let y = 0; y < s; y += 42) for (let x = -28; x < s; x += 48) {
        const ox = ((y / 42) % 2) * 24;
        g.fillStyle = rnd() > 0.5 ? color : dark;
        g.globalAlpha = 0.82 + rnd() * 0.18;
        g.beginPath(); g.roundRect(x + ox + 1, y + 1, 46, 40, 9); g.fill();
        g.fillStyle = 'rgba(255,255,255,.14)';
        g.fillRect(x + ox + 5, y + 4, 36, 6);
      }
      g.globalAlpha = 1;
    }, 3, 2);
  }
  const stoneTex = () => makeTex('stone', 1024, (g, s) => {
    g.fillStyle = '#8b8b90'; g.fillRect(0, 0, s, s);
    speckle(g, s, ['#7a7a80', '#9a9aa0', '#6e6e74', '#a8a8ae'], 5200, 2, 22, 23);
    const rnd = rng(29); g.strokeStyle = 'rgba(40,40,46,.5)'; g.lineWidth = 2;
    for (let y = 0; y <= s; y += 74) { g.beginPath(); g.moveTo(0, y); g.lineTo(s, y); g.stroke();
      for (let x = (y / 74 % 2) * 62; x < s; x += 124) { g.beginPath(); g.moveTo(x, y); g.lineTo(x, y + 74); g.stroke(); } }
  }, 2, 1);
  const waterTex = () => makeTex('water', 1024, (g, s) => {
    g.fillStyle = '#2a7fc4'; g.fillRect(0, 0, s, s);
    const rnd = rng(31);
    g.strokeStyle = 'rgba(200,238,255,.5)'; g.lineWidth = 2;
    for (let i = 0; i < 520; i++) { const x = rnd() * s, y = rnd() * s, w = 18 + rnd() * 96;
      g.globalAlpha = 0.18 + rnd() * 0.4;
      g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + w / 2, y - 4 - rnd() * 5, x + w, y); g.stroke(); }
    g.globalAlpha = 1;
  }, 9, 9);
  const fallsTex = () => makeTex('falls', 256, (g, s) => {
    g.clearRect(0, 0, s, s);
    const rnd = rng(37);
    for (let i = 0; i < 240; i++) { const x = rnd() * s;
      g.strokeStyle = 'rgba(215,244,255,' + (0.25 + rnd() * 0.55) + ')';
      g.lineWidth = 1 + rnd() * 2.6;
      g.beginPath(); g.moveTo(x, rnd() * -30); g.lineTo(x + (rnd() * 6 - 3), s + 10); g.stroke(); }
  }, 2, 2);
  const glowTex = () => makeTex('glow', 256, (g, s) => {
    const gr = g.createRadialGradient(s / 2, s / 2, 2, s / 2, s / 2, s / 2);
    gr.addColorStop(0, 'rgba(255,255,255,1)');
    gr.addColorStop(0.35, 'rgba(255,255,255,.45)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, s, s);
  });
  function textSprite(text, opts) {
    opts = opts || {};
    const c = document.createElement('canvas'); c.width = 512; c.height = 128;
    const g = c.getContext('2d');
    if (opts.board) {
      g.fillStyle = opts.board; g.beginPath(); g.roundRect(56, 18, 400, 92, 14); g.fill();
      g.strokeStyle = '#d8b25c'; g.lineWidth = 5; g.stroke();
    }
    g.font = 'bold ' + (opts.size || 52) + 'px system-ui, sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.shadowColor = 'rgba(0,0,0,.85)'; g.shadowBlur = 7;
    g.fillStyle = opts.color || '#ffe9b0';
    g.fillText(text, 256, 66);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, transparent: true, depthWrite: false }));
    sp.material.userData.own = true; // disposeGroup frees the canvas texture
    sp.scale.set(opts.w || 190, (opts.w || 190) / 4, 1);
    return sp;
  }

  // ---------- shared geometry / material helpers ----------
  const GEO = {
    box: new THREE.BoxGeometry(1, 1, 1),
    cyl: new THREE.CylinderGeometry(0.5, 0.5, 1, 20),
    cyl6: new THREE.CylinderGeometry(0.5, 0.5, 1, 6),
    cone: new THREE.ConeGeometry(0.5, 1, 20),
    cone6: new THREE.ConeGeometry(0.5, 1, 6),
    sphere: new THREE.SphereGeometry(0.5, 28, 20),
    ico: new THREE.IcosahedronGeometry(0.5, 1),
    ico2: new THREE.IcosahedronGeometry(0.5, 2),
    octa: new THREE.OctahedronGeometry(0.5, 0),
    torus: new THREE.TorusGeometry(0.5, 0.07, 14, 56),
    circle: new THREE.CircleGeometry(0.5, 96),
    ring: new THREE.RingGeometry(0.42, 0.5, 96),
  };
  const matCache = {};
  function mat(color, o) {
    o = o || {};
    const key = [color, o.rough != null ? o.rough : 0.85, o.metal || 0, o.emissive || 0,
      o.ei || 0, o.flat ? 1 : 0, o.map || '', o.alpha != null ? o.alpha : 1].join('|');
    if (matCache[key]) return matCache[key];
    const m = new THREE.MeshStandardMaterial({
      color, roughness: o.rough != null ? o.rough : 0.85, metalness: o.metal || 0,
      flatShading: !!o.flat,
      emissive: o.emissive || 0x000000, emissiveIntensity: o.ei || 0,
      transparent: o.alpha != null && o.alpha < 1, opacity: o.alpha != null ? o.alpha : 1,
      map: o.mapTex || null,
    });
    matCache[key] = m; return m;
  }
  function texturedMat(tex, roughness, bumpScale, extra) {
    return new THREE.MeshStandardMaterial(Object.assign({
      map: tex, bumpMap: tex, bumpScale: bumpScale == null ? 0.55 : bumpScale,
      roughness: roughness == null ? 0.92 : roughness, metalness: 0.02,
    }, extra || {}));
  }
  function mesh(geo, material, x, y, z, sx, sy, sz, parent, shadow) {
    const m = new THREE.Mesh(geo, material);
    m.position.set(x || 0, y || 0, z || 0);
    m.scale.set(sx == null ? 1 : sx, sy == null ? 1 : sy, sz == null ? 1 : sz);
    if (shadow !== false) { m.castShadow = true; m.receiveShadow = true; }
    if (parent) parent.add(m);
    return m;
  }
  const box = (material, x, y, z, sx, sy, sz, parent, shadow) =>
    mesh(GEO.box, material, x, y, z, sx, sy, sz, parent, shadow);
  function glowSprite(color, scale, opacity) {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTex(), color, transparent: true, opacity: (opacity == null ? 0.75 : opacity) * 0.58,
      depthWrite: false, blending: THREE.AdditiveBlending }));
    sp.scale.set(scale, scale, 1);
    return sp;
  }

  // ---------- sky dome, stars, sun/moon, clouds (persistent) ----------
  const skyUniforms = {
    topColor: { value: new THREE.Color(0x3d7ac2) },
    midColor: { value: new THREE.Color(0x9fc8e8) },
    botColor: { value: new THREE.Color(0xe8f0e2) },
    sunDir: { value: new THREE.Vector3(0.4, 0.7, 0.35).normalize() },
    sunGlow: { value: 0.75 },
  };
  const sky = new THREE.Mesh(new THREE.SphereGeometry(4200, 48, 28), new THREE.ShaderMaterial({
    uniforms: skyUniforms, side: THREE.BackSide, depthWrite: false, fog: false,
    vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: 'uniform vec3 topColor; uniform vec3 midColor; uniform vec3 botColor;' +
      ' uniform vec3 sunDir; uniform float sunGlow; varying vec3 vP;' +
      'void main(){ vec3 dir = normalize(vP); float h = dir.y;' +
      ' vec3 c = h > 0.18 ? mix(midColor, topColor, smoothstep(0.18, 0.78, h))' +
      ' : mix(botColor, midColor, smoothstep(-0.12, 0.18, h));' +
      ' float sd = max(dot(dir, normalize(sunDir)), 0.0);' +
      ' c += vec3(1.0, 0.78, 0.48) * (pow(sd, 90.0) * 0.55 + pow(sd, 700.0) * 1.25) * sunGlow;' +
      ' c += vec3(0.35, 0.48, 0.62) * pow(1.0 - abs(h), 7.0) * 0.16;' +
      ' gl_FragColor = vec4(c, 1.0); }',
  }));
  sky.renderOrder = -10; scene.add(sky);
  const starGeo = new THREE.BufferGeometry();
  { const pts = [], rnd = rng(777);
    for (let i = 0; i < 1700; i++) { const a = rnd() * TAU, e = Math.asin(rnd() * 0.98);
      pts.push(Math.cos(a) * Math.cos(e) * 3900, Math.sin(e) * 3900 + 60, Math.sin(a) * Math.cos(e) * 3900); }
    starGeo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3)); }
  const stars = new THREE.Points(starGeo, new THREE.PointsMaterial({
    color: 0xffffff, map: glowTex(), alphaTest: 0.02, size: 5, sizeAttenuation: false, transparent: true, opacity: 0, fog: false, depthWrite: false }));
  scene.add(stars);
  const sunSprite = glowSprite(0xffe9a8, 620, 0.95); sunSprite.material.fog = false; scene.add(sunSprite);
  const moonSprite = glowSprite(0xdce8ff, 300, 0); moonSprite.material.fog = false; scene.add(moonSprite);
  const cloudGroup = new THREE.Group(); scene.add(cloudGroup);
  const cloudMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, transparent: true, opacity: 0.82, flatShading: true });
  { const rnd = rng(4242);
    for (let i = 0; i < 36; i++) {
      const cl = new THREE.Group();
      const n = 5 + Math.floor(rnd() * 5);
      for (let j = 0; j < n; j++)
        mesh(GEO.ico, cloudMat, j * 90 - n * 42, rnd() * 26, rnd() * 70 - 35,
          190 + rnd() * 190, 52 + rnd() * 34, 130 + rnd() * 90, cl, false);
      cl.position.set(rnd() * 5200 - 2600, 760 + rnd() * 340, rnd() * 5200 - 2600);
      cl.userData.speed = 4 + rnd() * 7;
      cloudGroup.add(cl);
    } }

  // ---------- map scene building (data-driven, all maps) ----------
  let mapGroup = null, currentMapId = null;
  let anim = null;
  function freshAnim() {
    return { flags: [], waters: [], falls: [], fires: [], portals: [], boats: [],
      npcRefs: [], smokes: [], lanternMat: null, windowMat: null, safeRing: null,
      fountainJets: null, decoHigh: null, crystals: [] };
  }
  function disposeGroup(g) {
    const sharedGeo = new Set(Object.values(GEO));
    const sharedMat = new Set(Object.values(matCache));
    g.traverse(o => {
      if (o.geometry && !sharedGeo.has(o.geometry)) o.geometry.dispose();
      const ms = Array.isArray(o.material) ? o.material : (o.material ? [o.material] : []);
      for (const m of ms) if (!sharedMat.has(m)) { if (m.map && m.map.isCanvasTexture && m.userData.own) m.map.dispose(); m.dispose(); }
      if (o.isInstancedMesh) o.dispose();
    });
  }
  function hipRoof(w, d, h, material) {
    const hw = w / 2, hd = d / 2, rw = hw * 0.44;
    const v = [
      // front trapezoid (+z)
      -hw, 0, hd, hw, 0, hd, rw, h, 0, -hw, 0, hd, rw, h, 0, -rw, h, 0,
      // back trapezoid
      hw, 0, -hd, -hw, 0, -hd, -rw, h, 0, hw, 0, -hd, -rw, h, 0, rw, h, 0,
      // left triangle
      -hw, 0, -hd, -hw, 0, hd, -rw, h, 0,
      // right triangle
      hw, 0, hd, hw, 0, -hd, rw, h, 0,
    ];
    const uv = [];
    for (let i = 0; i < v.length / 3; i++) uv.push((v[i * 3] / w + 0.5) * 3, (v[i * 3 + 1] / h) * 1.4 + (v[i * 3 + 2] / d + 0.5));
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, material);
    m.castShadow = true; m.receiveShadow = true;
    return m;
  }
  const SHOP_ICON = { blacksmith: '⚒️', warehouse: '📦', general: '🏪', armor: '🛡️', potions: '🧪', stable: '🐴', house: '🏠' };
  function buildBuilding(b, map, king, pal) {
    const g = new THREE.Group();
    g.position.set(b.x, 0, b.y);
    const cx = map.village.x, cy = map.village.y;
    g.rotation.y = Math.atan2(cx - b.x, cy - b.y); // front (+z) faces the plaza
    const W = b.w, D = b.h, wallH = b.type === 'house' ? 86 : 98;
    const roofMat = new THREE.MeshStandardMaterial({
      map: roofTex(king.roof, king.roofDark), bumpMap: roofTex(king.roof, king.roofDark), bumpScale: 0.8, roughness: 0.78 });
    const wallMat = texturedMat(plasterTex(), 0.9, 0.42);
    wallMat.color.setHSL(0.1, 0.16, 0.9 + hash(b.x * 3 + b.y) * 0.1); // subtle per-building tint
    const woodMat = texturedMat(woodTex(), 0.84, 0.55);
    const stoneMat = texturedMat(stoneTex(), 0.94, 0.8);
    const darkWood = mat(0x4a3420, { rough: 0.9 });
    // stone foundation + plaster walls + timber frame
    box(stoneMat, 0, 9, 0, W + 14, 18, D + 14, g);
    box(wallMat, 0, 18 + wallH / 2, 0, W, wallH, D, g);
    for (const sx of [-1, 1]) for (const sz of [-1, 1])
      box(darkWood, sx * (W / 2 - 4), 18 + wallH / 2, sz * (D / 2 - 4), 11, wallH + 4, 11, g);
    box(darkWood, 0, 18 + wallH - 5, D / 2 + 1, W + 4, 10, 6, g);
    box(darkWood, 0, 30, D / 2 + 1, W + 4, 9, 6, g);
    box(darkWood, 0, 18 + wallH - 5, -D / 2 - 1, W + 4, 10, 6, g);
    // extra upscale detail: stone quoins, side timber bands, porch posts,
    // roof ridge tiles and a dormer on houses (all shared geometry/materials)
    for (const sx of [-1, 1]) {
      box(darkWood, sx * (W / 2 + 1), 18 + wallH - 5, 0, 6, 10, D + 4, g);
      box(darkWood, sx * (W / 2 + 1), 30, 0, 6, 9, D + 4, g);
      for (let q = 0; q < 4; q++)
        box(stoneMat, sx * (W / 2 + 2), 28 + q * 24, D / 2 + 2, 13, 15, 13, g);
      const post = mesh(GEO.cyl, darkWood, sx * (W * 0.38), 58, D / 2 + 48, 9, 116, 9, g);
      post.castShadow = true;
      box(stoneMat, sx * (W * 0.38), 7, D / 2 + 48, 24, 14, 24, g);
    }
    box(woodMat, 0, 118, D / 2 + 30, W * 0.88, 7, 76, g).rotation.x = 0.3;
    for (let i = -4; i <= 4; i++)
      mesh(GEO.cyl, roofMat, i * W * 0.055, 18 + wallH + 72, 0, 13, 15, 13, g, false)
        .rotation.z = Math.PI / 2;
    if (b.type === 'house') {
      box(wallMat, 0, 18 + wallH + 34, D * 0.24, 54, 48, 48, g);
      const dormer = hipRoof(76, 66, 34, roofMat);
      dormer.position.set(0, 18 + wallH + 58, D * 0.24); g.add(dormer);
      box(anim.windowMat, 0, 18 + wallH + 36, D * 0.24 + 26, 28, 32, 4, g, false);
    }
    // roof: eave slab + hip roof + ridge + upturned corners (+ upper tier for shops)
    box(darkWood, 0, 18 + wallH + 3, 0, W + 34, 8, D + 34, g);
    const roof = hipRoof(W + 40, D + 40, 58, roofMat);
    roof.position.y = 18 + wallH + 6; g.add(roof);
    box(mat(new THREE.Color(king.roofDark).getHex(), { rough: 0.8 }),
      0, 18 + wallH + 66, 0, W * 0.5, 9, 14, g);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const tip = mesh(GEO.cone6, roofMat, sx * (W / 2 + 18), 18 + wallH + 14, sz * (D / 2 + 18), 17, 30, 17, g);
      tip.rotation.z = -sx * 0.5; tip.rotation.x = sz * 0.5;
    }
    if (b.type !== 'house') {
      box(wallMat, 0, 18 + wallH + 52, 0, W * 0.42, 30, D * 0.42, g);
      const roof2 = hipRoof(W * 0.58, D * 0.58, 40, roofMat);
      roof2.position.y = 18 + wallH + 66; g.add(roof2);
      const finial = mesh(GEO.octa, mat(0xf2c14e, { metal: 0.75, rough: 0.3, emissive: 0x664d00, ei: 0.5 }),
        0, 18 + wallH + 116, 0, 15, 24, 15, g);
      finial.rotation.y = Math.PI / 4;
    }
    // door (arched top) + steps + lanterns
    const doorW = b.type === 'stable' || b.type === 'warehouse' ? 62 : 40;
    box(woodMat, 0, 18 + 34, D / 2 + 3, doorW, 68, 7, g);
    const arch = mesh(GEO.cyl, woodMat, 0, 18 + 68, D / 2 + 3, doorW, 7, doorW, g);
    arch.rotation.x = Math.PI / 2; arch.scale.set(doorW, 7, doorW);
    box(stoneMat, 0, 5, D / 2 + 20, doorW + 26, 10, 34, g);
    box(stoneMat, 0, 14, D / 2 + 12, doorW + 12, 9, 20, g);
    mesh(GEO.sphere, mat(0xf2c14e, { metal: 0.8, rough: 0.3 }), doorW * 0.32, 52, D / 2 + 9, 6, 6, 6, g);
    for (const sx of [-1, 1]) {
      box(darkWood, sx * (doorW / 2 + 17), 88, D / 2 + 10, 5, 5, 22, g);
      const lamp = box(anim.lanternMat, sx * (doorW / 2 + 17), 74, D / 2 + 20, 13, 17, 13, g, false);
      lamp.castShadow = false;
      const gl = glowSprite(0xffc46b, 62, 0.5); gl.position.copy(lamp.position); g.add(gl);
    }
    // windows with frames, shutters, flower boxes (front + sides)
    const winAt = (x, y, z, ry) => {
      const wg = new THREE.Group(); wg.position.set(x, y, z); wg.rotation.y = ry; g.add(wg);
      box(darkWood, 0, 0, 0, 30, 38, 5, wg);
      box(anim.windowMat, 0, 0, 3, 23, 31, 3, wg, false);
      box(darkWood, 0, 0, 5, 3.4, 31, 2, wg, false);
      box(darkWood, 0, 0, 5, 23, 3.4, 2, wg, false);
      box(woodMat, -21, 0, 2, 11, 36, 4, wg);
      box(woodMat, 21, 0, 2, 11, 36, 4, wg);
      box(darkWood, 0, -23, 6, 36, 8, 12, wg);
      for (let i = 0; i < 4; i++)
        mesh(GEO.ico, mat([0xff6b9a, 0xffd76a, 0xffffff, 0xff8a6b][i], { rough: 0.7 }),
          -13 + i * 9, -17, 8, 8, 8, 8, wg, false);
    };
    winAt(-W * 0.32, 74, D / 2 + 2, 0); winAt(W * 0.32, 74, D / 2 + 2, 0);
    winAt(-W / 2 - 2, 74, 0, -Math.PI / 2); winAt(W / 2 + 2, 74, 0, Math.PI / 2);
    winAt(-W * 0.28, 74, -D / 2 - 2, Math.PI); winAt(W * 0.28, 74, -D / 2 - 2, Math.PI);
    // hanging sign with shop name
    const shopName = b.type === 'house' ? 'بيت' : (WORLD.SHOPS[b.type] || {}).ar || b.type;
    const sign = textSprite((SHOP_ICON[b.type] || '') + ' ' + shopName, { board: 'rgba(58,38,20,.94)', w: 176, size: 46 });
    sign.position.set(0, 18 + wallH + 26, D / 2 + 34); g.add(sign);
    box(darkWood, 0, 18 + wallH + 48, D / 2 + 16, 6, 6, 40, g);
    // kingdom banner beside the door
    const pole = mesh(GEO.cyl, darkWood, W / 2 - 12, 92, D / 2 + 16, 5, 150, 5, g);
    pole.castShadow = true;
    const flag = makeFlag(king, 46, 78);
    flag.position.set(W / 2 - 12, 128, D / 2 + 18); g.add(flag);
    // per-shop dressing
    if (b.type === 'blacksmith') {
      box(stoneMat, -W * 0.34, 18 + wallH + 34, -D * 0.2, 26, 84, 26, g);
      anim.smokes.push({ x: b.x, y: b.y, local: new THREE.Vector3(-W * 0.34, 18 + wallH + 82, -D * 0.2), group: g });
      const forge = box(mat(0xff7a2a, { emissive: 0xff5a00, ei: 2.2, rough: 0.6 }),
        W * 0.36, 30, D / 2 + 26, 34, 26, 26, g, false);
      forge.castShadow = false;
      box(stoneMat, W * 0.36, 12, D / 2 + 26, 46, 24, 38, g);
      box(mat(0x3c3f46, { metal: 0.85, rough: 0.35 }), -W * 0.36, 26, D / 2 + 30, 34, 16, 15, g);
      box(mat(0x3c3f46, { metal: 0.85, rough: 0.35 }), -W * 0.36, 12, D / 2 + 30, 18, 14, 18, g);
    } else if (b.type === 'stable') {
      for (const sx of [-1, 1]) box(darkWood, sx * (W / 2 + 26), 42, D / 2 + 46, 7, 84, 7, g);
      box(darkWood, 0, 82, D / 2 + 46, W + 60, 7, 7, g);
      for (let i = 0; i < 3; i++) {
        const hay = mesh(GEO.cyl, mat(0xd9b95c, { rough: 1 }), -W * 0.34 + i * 40, 17, D / 2 + 58, 34, 30, 34, g);
        hay.rotation.z = Math.PI / 2;
      }
      fenceRun(g, -W / 2 - 70, D / 2 + 96, W / 2 + 70, D / 2 + 96);
    } else if (b.type === 'general' || b.type === 'warehouse') {
      for (let i = 0; i < 4; i++)
        box(woodMat, -W * 0.42 + (i % 2) * 34, 17 + Math.floor(i / 2) * 33, D / 2 + 34, 32, 32, 32, g)
          .rotation.y = hash(i * 7 + b.x) * 0.5;
      for (let i = 0; i < 3; i++) {
        const barrel = mesh(GEO.cyl, woodMat, W * 0.4 - i * 30, 21, D / 2 + 34, 27, 42, 27, g);
        mesh(GEO.torus, darkWood, barrel.position.x, 34, D / 2 + 34, 28, 28, 28, g, false).rotation.x = Math.PI / 2;
      }
      if (b.type === 'general') { // striped awning
        const awnTex = makeTex('awning:' + king.color, 128, (gg, s) => {
          for (let x = 0; x < s; x += 32) { gg.fillStyle = (x / 32) % 2 ? '#f2e8d2' : king.color; gg.fillRect(x, 0, 32, s); }
        }, 3, 1);
        const awn = box(new THREE.MeshStandardMaterial({ map: awnTex, roughness: 0.9 }),
          0, 104, D / 2 + 34, W * 0.86, 5, 72, g);
        awn.rotation.x = 0.42;
      }
    } else if (b.type === 'armor') {
      for (const sx of [-1, 1]) {
        const shield = mesh(GEO.cyl, mat(0x9aa4b2, { metal: 0.85, rough: 0.3 }),
          sx * W * 0.38, 66, D / 2 + 8, 40, 6, 40, g);
        shield.rotation.x = Math.PI / 2;
        mesh(GEO.sphere, mat(new THREE.Color(king.color).getHex(), { metal: 0.4, rough: 0.4 }),
          sx * W * 0.38, 66, D / 2 + 13, 13, 13, 8, g);
      }
    } else if (b.type === 'potions') {
      const cols = [0xff5a6b, 0x4aa3ff, 0x57d977, 0xb45cff];
      for (let i = 0; i < 4; i++) {
        mesh(GEO.sphere, mat(cols[i], { emissive: cols[i], ei: 0.55, rough: 0.25 }),
          -42 + i * 28, 34, D / 2 + 30, 19, 23, 19, g, false);
        mesh(GEO.cyl, darkWood, -42 + i * 28, 50, D / 2 + 30, 7, 13, 7, g, false);
      }
      box(darkWood, 0, 20, D / 2 + 30, 128, 7, 26, g);
    } else if (b.type === 'house') {
      box(stoneMat, W * 0.3, 18 + wallH + 30, -D * 0.18, 22, 72, 22, g);
      anim.smokes.push({ x: b.x, y: b.y, local: new THREE.Vector3(W * 0.3, 18 + wallH + 70, -D * 0.18), group: g });
    }
    return g;
  }
  function fenceRun(parent, x1, z1, x2, z2) {
    const len = Math.hypot(x2 - x1, z2 - z1), n = Math.max(2, Math.round(len / 52));
    const wood = mat(0x6b4a2c, { rough: 0.95 });
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      box(wood, lerp(x1, x2, t), 24, lerp(z1, z2, t), 7, 48, 7, parent);
    }
    for (const h of [20, 38]) {
      const rail = box(wood, (x1 + x2) / 2, h, (z1 + z2) / 2, len, 6, 5, parent);
      rail.rotation.y = -Math.atan2(z2 - z1, x2 - x1);
    }
  }
  function makeFlag(king, w, h) {
    const tex = makeTex('banner:' + king.id, 128, (g, s) => {
      g.fillStyle = king.banner; g.fillRect(0, 0, s, s);
      g.strokeStyle = '#f2c14e'; g.lineWidth = 7; g.strokeRect(7, 7, s - 14, s - 14);
      g.fillStyle = '#f2c14e';
      g.beginPath(); g.moveTo(s / 2, 26); g.lineTo(s - 30, s / 2); g.lineTo(s / 2, s - 26); g.lineTo(30, s / 2);
      g.closePath(); g.fill();
      g.fillStyle = king.banner;
      g.beginPath(); g.arc(s / 2, s / 2, 15, 0, 7); g.fill();
    });
    const geo = new THREE.PlaneGeometry(w, h, 8, 6);
    geo.translate(w / 2, -h / 2, 0);
    const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
      map: tex, side: THREE.DoubleSide, roughness: 0.9 }));
    m.castShadow = true;
    m.userData.base = geo.attributes.position.array.slice();
    m.userData.phase = Math.random() * TAU;
    anim.flags.push(m);
    return m;
  }
  function lanternPost(x, y, king, h) {
    const g = new THREE.Group(); g.position.set(x, 0, y);
    const darkWood = mat(0x3d2a18, { rough: 0.9 });
    mesh(GEO.cyl, darkWood, 0, (h || 118) / 2, 0, 9, h || 118, 9, g);
    box(mat(0x8b8b90, { rough: 0.95 }), 0, 7, 0, 26, 14, 26, g);
    box(darkWood, 0, (h || 118) + 4, 0, 30, 6, 30, g);
    const lamp = box(anim.lanternMat, 0, (h || 118) - 14, 0, 19, 25, 19, g, false);
    lamp.castShadow = false;
    const gl = glowSprite(0xffc46b, 96, 0.55); gl.position.set(0, (h || 118) - 14, 0); g.add(gl);
    const cap = mesh(GEO.cone6, mat(new THREE.Color(king.roof).getHex(), { rough: 0.85 }),
      0, (h || 118) + 18, 0, 44, 24, 44, g);
    cap.rotation.y = Math.PI / 6;
    return g;
  }

  function riverRibbon(pts, width, material) {
    const pos = [], uv = [], idx = [];
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i], q = pts[Math.min(i + 1, pts.length - 1)], o = pts[Math.max(i - 1, 0)];
      let dx = q[0] - o[0], dy = q[1] - o[1];
      const l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l;
      const nx = -dy * width / 2, ny = dx * width / 2;
      pos.push(p[0] - nx, 2.2, p[1] - ny, p[0] + nx, 2.2, p[1] + ny);
      uv.push(0, i * 1.6, 1, i * 1.6);
      if (i) { const a = (i - 1) * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx); geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, material);
    m.receiveShadow = true;
    return m;
  }
  function distToSeg(px, py, a, b) {
    const vx = b[0] - a[0], vy = b[1] - a[1];
    const t = clamp(((px - a[0]) * vx + (py - a[1]) * vy) / (vx * vx + vy * vy || 1), 0, 1);
    return Math.hypot(px - (a[0] + vx * t), py - (a[1] + vy * t));
  }
  function inWater(map, x, y, pad) {
    for (const w of map.waters || []) {
      if (w.type === 'river') { for (let i = 1; i < w.pts.length; i++)
        if (distToSeg(x, y, w.pts[i - 1], w.pts[i]) < w.width / 2 + (pad || 0)) return true; }
      else if (w.x != null && w.rx) {
        const dx = (x - w.x) / (w.rx + (pad || 0)), dy = (y - w.y) / (w.ry + (pad || 0));
        if (dx * dx + dy * dy < 1) return true;
      }
    }
    return false;
  }
  // Full-scale maps come from world3d.js; this adds the live pieces they share with
  // the compact maps (campfires, portals, people) at the right ground height.
  const gy = (x, y) => window.WORLD3D ? WORLD3D.groundY(WORLD.MAPS[currentMapId], x, y) : 0;
  function buildScaledMap(map, g, king, pal) {
    WORLD3D.build(map, { g, king, anim, tier: quality() === 'ultra' ? 'high' : quality(), waterTex, textSprite, makeFlag,
      buildBuilding: (b, m) => buildBuilding(b, m, king, pal) });
    const lift = o => { o.position.y = gy(o.position.x, o.position.z); g.add(o); return o; };
    for (const f of map.campfires) lift(buildCampfire(f));
    lift(buildPortal(map.portal, 0x7ab8ff, 1.7));
    for (const t of map.travel) lift(buildPortal(t, t.to === 'war' ? 0xffb52e : 0xb45cff, 1.3));
    for (const w of map.waters) if (w.type === 'waterfall') lift(buildWaterfall(w, map, pal)).scale.setScalar(1.9);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(map.safe.r, 3, 6, 160),
      new THREE.MeshStandardMaterial({ color: 0xf2c14e, emissive: 0xa87a00, transparent: true, opacity: 0.45 }));
    ring.rotation.x = Math.PI / 2; ring.position.set(map.safe.x, 3, map.safe.y); g.add(ring);
    anim.safeRing = ring;
    if (window.DETAILS) for (const n of DETAILS.npcsForMap(map)) {
      const model = makeNpc(n, king);
      model.rotation.y = n.face != null ? n.face : Math.atan2(map.spawn.x - n.x, map.spawn.y - n.y);
      model.position.set(n.x, 0, n.y); lift(model);
      anim.npcRefs.push({ data: n, group: model, baseY: 0 });
    }
    applyQuality();
  }
  // longer view, wider shadows and soft sky light on full-scale maps
  let farK = 1, skyLight = null;
  function setWorldScale(big) {
    farK = big ? 3.1 : 1;
    camera.far = big ? 15000 : 9000;
    for (const o of [sky, stars]) o.scale.setScalar(farK);
    cloudGroup.scale.setScalar(farK); sunSprite.scale.setScalar(620 * farK); moonSprite.scale.setScalar(300 * farK);
    const c = sun.shadow.camera, half = big ? 1900 : 840;
    c.left = c.bottom = -half; c.right = c.top = half; c.far = big ? 6000 : 4200; c.updateProjectionMatrix();
    if (big && !skyLight && THREE.RoomEnvironment) {
      const pm = new THREE.PMREMGenerator(renderer);
      skyLight = pm.fromScene(new THREE.RoomEnvironment(), 0.04).texture; pm.dispose(); }
    sun.shadow.bias = big ? -0.0006 : -0.00028; sun.shadow.normalBias = big ? 2.2 : 1.15;
    scene.environment = big ? skyLight : null;
  }
  function buildMap(mapId) {
    const map = WORLD.MAPS[mapId]; if (!map) return;
    if (mapGroup) { scene.remove(mapGroup); disposeGroup(mapGroup); }
    anim = freshAnim();
    anim.lanternMat = new THREE.MeshStandardMaterial({
      color: 0xffd9a0, emissive: 0xffa63d, emissiveIntensity: 0.85, roughness: 0.4 });
    anim.windowMat = new THREE.MeshStandardMaterial({
      color: 0xffe2ae, emissive: 0xffb85c, emissiveIntensity: 0.55, roughness: 0.35 });
    const king = WORLD.KINGDOMS[map.kingdom || 'red'];
    const pal = PAL[map.terrain] || PAL.green;
    const cave = !!map.caveInterior;
    const g = mapGroup = new THREE.Group();
    scene.add(g);
    currentMapId = mapId;
    const decoHigh = anim.decoHigh = new THREE.Group(); g.add(decoHigh);
    setWorldScale(!!map.scaled);
    if (map.scaled && window.WORLD3D) return buildScaledMap(map, g, king, pal);

    // ground + outer apron + distant mountains / border forest
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(map.w, map.h),
      texturedMat(groundTex(map.terrain), 1, 0.7));
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(map.w / 2, 0, map.h / 2);
    ground.receiveShadow = true; g.add(ground);
    const apron = new THREE.Mesh(new THREE.CircleGeometry(4600, 40),
      mat(new THREE.Color(pal.ground).multiplyScalar(0.82).getHex(), { rough: 1 }));
    apron.rotation.x = -Math.PI / 2; apron.position.set(map.w / 2, -3, map.h / 2);
    apron.receiveShadow = true; g.add(apron);
    if (!cave) {
      const rndM = rng(map.treeSeed * 3 + 5);
      const mMat = mat(map.terrain === 'desert' ? 0xb08a58 : map.terrain === 'snow' ? 0x9db4c6 : 0x5d7263,
        { rough: 1, flat: true });
      const snowMat = mat(0xf4f9fc, { rough: 0.9, flat: true });
      for (let i = 0; i < 44; i++) {
        const a = i / 44 * TAU + rndM() * 0.14;
        const r = 2550 + rndM() * 950, h = 520 + rndM() * 620, w = 780 + rndM() * 720;
        const x = map.w / 2 + Math.cos(a) * r, z = map.h / 2 + Math.sin(a) * r;
        const mtn = mesh(GEO.cone6, mMat, x, h / 2 - 30, z, w, h, w, g, false);
        mtn.rotation.y = rndM() * TAU;
        if (map.terrain !== 'desert')
          mesh(GEO.cone6, snowMat, x, h - 30 - h * 0.16, z, w * 0.34, h * 0.34, w * 0.34, g, false)
            .rotation.y = mtn.rotation.y;
      }
    } else {
      // cave shell: rock ring, stalactites, glowing crystals
      const rndC = rng(map.treeSeed);
      const rockM = mat(pal.rock, { rough: 1, flat: true });
      const rocks = new THREE.InstancedMesh(GEO.ico, rockM, 130);
      const dummy = new THREE.Object3D();
      for (let i = 0; i < 130; i++) {
        const a = i / 130 * TAU + rndC() * 0.05;
        const r = 1180 + rndC() * 260;
        dummy.position.set(map.w / 2 + Math.cos(a) * r, 120 + rndC() * 260, map.h / 2 + Math.sin(a) * r);
        const s = 340 + rndC() * 420;
        dummy.scale.set(s, s * (1.1 + rndC()), s);
        dummy.rotation.set(rndC(), rndC() * TAU, rndC());
        dummy.updateMatrix(); rocks.setMatrixAt(i, dummy.matrix);
      }
      rocks.castShadow = false; rocks.receiveShadow = true; g.add(rocks);
      const stal = new THREE.InstancedMesh(GEO.cone6, rockM, 90);
      for (let i = 0; i < 90; i++) {
        dummy.position.set(120 + rndC() * (map.w - 240), 560 + rndC() * 160, 120 + rndC() * (map.h - 240));
        const s = 60 + rndC() * 130;
        dummy.scale.set(s, 240 + rndC() * 320, s);
        dummy.rotation.set(Math.PI, rndC() * TAU, 0);
        dummy.updateMatrix(); stal.setMatrixAt(i, dummy.matrix);
      }
      g.add(stal);
      const cryCols = [0xb45cff, 0x4aa3ff, 0x57ffd9];
      for (let i = 0; i < 26; i++) {
        const col = cryCols[i % 3];
        const x = 160 + rndC() * (map.w - 320), y = 160 + rndC() * (map.h - 320);
        if (Math.hypot(x - map.safe.x, y - map.safe.y) < 300) continue;
        const cl = new THREE.Group(); cl.position.set(x, 0, y); g.add(cl);
        for (let j = 0; j < 4; j++) {
          const cr = mesh(GEO.octa, mat(col, { emissive: col, ei: 1.5, rough: 0.2, flat: true }),
            (rndC() - 0.5) * 46, 26 + rndC() * 30, (rndC() - 0.5) * 46,
            22 + rndC() * 26, 62 + rndC() * 80, 22 + rndC() * 26, cl, false);
          cr.rotation.set((rndC() - 0.5) * 0.6, rndC() * TAU, (rndC() - 0.5) * 0.6);
        }
        const gl = glowSprite(col, 190, 0.4); gl.position.y = 60; cl.add(gl);
        anim.crystals.push(cl);
      }
    }

    // village ground, plaza, roads, safe circle
    const v = map.village;
    if (map.buildings.length) {
      const vDisc = new THREE.Mesh(GEO.circle, texturedMat(cobbleTex(map.terrain), 1, 0.65,
        { transparent: true, opacity: 0.5 }));
      vDisc.rotation.x = -Math.PI / 2;
      vDisc.position.set(v.x, 1.2, v.y); vDisc.scale.set(v.r * 2.08, v.r * 2.08, 1);
      vDisc.receiveShadow = true; g.add(vDisc);
      const plaza = new THREE.Mesh(GEO.circle, texturedMat(cobbleTex(map.terrain), 0.94, 0.85));
      plaza.rotation.x = -Math.PI / 2;
      plaza.position.set(map.safe.x, 2.4, map.safe.y);
      plaza.scale.set(map.safe.r * 2.42, map.safe.r * 2.42, 1);
      plaza.receiveShadow = true; g.add(plaza);
      const roadMat = texturedMat(cobbleTex(map.terrain), 0.98, 0.75);
      const roadNS = new THREE.Mesh(new THREE.PlaneGeometry(224, map.h), roadMat);
      roadNS.rotation.x = -Math.PI / 2; roadNS.position.set(v.x, 1.7, map.h / 2);
      roadNS.receiveShadow = true; g.add(roadNS);
      const roadEW = new THREE.Mesh(new THREE.PlaneGeometry(v.r * 2.25, 204), roadMat);
      roadEW.rotation.x = -Math.PI / 2; roadEW.position.set(v.x, 1.6, v.y);
      roadEW.receiveShadow = true; g.add(roadEW);
      // v3.2 expanded-village avenues: a broad ring road around the service
      // districts plus four diagonal streets to the residential quarters.
      const ringRoad = new THREE.Mesh(new THREE.RingGeometry(v.r * 0.62, v.r * 0.76, 96), roadMat);
      ringRoad.rotation.x = -Math.PI / 2; ringRoad.position.set(v.x, 1.85, v.y);
      ringRoad.receiveShadow = true; g.add(ringRoad);
      for (const a of [Math.PI / 4, 3 * Math.PI / 4, 5 * Math.PI / 4, 7 * Math.PI / 4]) {
        const diag = new THREE.Mesh(new THREE.PlaneGeometry(v.r * 0.92, 126), roadMat);
        diag.rotation.x = -Math.PI / 2; diag.rotation.z = -a;
        diag.position.set(v.x + Math.cos(a) * v.r * 0.58, 1.75, v.y + Math.sin(a) * v.r * 0.58);
        diag.receiveShadow = true; g.add(diag);
      }
      // district ground patches: market east/west, gardens south, homes north
      const patch = (x, y, rx, ry, col, op) => {
        const m = new THREE.Mesh(GEO.circle, new THREE.MeshStandardMaterial({
          color: col, roughness: 1, transparent: true, opacity: op }));
        m.rotation.x = -Math.PI / 2; m.position.set(x, 2.05, y);
        m.scale.set(rx * 2, ry * 2, 1); m.receiveShadow = true; g.add(m);
      };
      patch(v.x - v.r * 0.62, v.y, 300, 330, 0x9a7d55, 0.34);
      patch(v.x + v.r * 0.62, v.y, 300, 330, 0x9a7d55, 0.34);
      patch(v.x, v.y + v.r * 0.68, 520, 230, 0x4d7a3c, 0.3);
      patch(v.x, v.y - v.r * 0.68, 560, 220, 0x8a7a5c, 0.26);
      // plaza medallion rings
      for (const [r, col] of [[map.safe.r * 0.62, king.color], [map.safe.r * 0.4, '#f2c14e']]) {
        const ring = new THREE.Mesh(GEO.ring, mat(new THREE.Color(col).getHex(), { rough: 0.7 }));
        ring.rotation.x = -Math.PI / 2;
        ring.position.set(map.safe.x, 3.1, map.safe.y);
        ring.scale.set(r * 2.16, r * 2.16, 1); ring.receiveShadow = true; g.add(ring);
      }
    }
    // safe circle: golden ring + translucent disc + lanterns
    const safeDisc = new THREE.Mesh(GEO.circle, new THREE.MeshBasicMaterial({
      color: 0xf2c14e, transparent: true, opacity: 0.07, depthWrite: false }));
    safeDisc.rotation.x = -Math.PI / 2;
    safeDisc.position.set(map.safe.x, 4, map.safe.y);
    safeDisc.scale.set(map.safe.r * 2, map.safe.r * 2, 1); g.add(safeDisc);
    const safeRing = new THREE.Mesh(new THREE.TorusGeometry(map.safe.r, 4.5, 8, 72),
      mat(0xf2c14e, { emissive: 0xa87a00, ei: 0.9, metal: 0.6, rough: 0.35 }));
    safeRing.rotation.x = Math.PI / 2;
    safeRing.position.set(map.safe.x, 5, map.safe.y); g.add(safeRing);
    anim.safeRing = safeRing;
    const nLamp = map.buildings.length ? 14 : 6;
    for (let i = 0; i < nLamp; i++) {
      const a = i / nLamp * TAU;
      g.add(lanternPost(map.safe.x + Math.cos(a) * (map.safe.r + 26),
        map.safe.y + Math.sin(a) * (map.safe.r + 26), king, 124));
    }
    if (map.buildings.length) {
      for (let i = -4; i <= 4; i++) { if (!i) continue;
        g.add(lanternPost(v.x - 132, v.y + i * 196, king, 118));
        g.add(lanternPost(v.x + 132, v.y + i * 196, king, 118));
        g.add(lanternPost(v.x + i * 196, v.y - 122, king, 112));
        g.add(lanternPost(v.x + i * 196, v.y + 122, king, 112));
        if (Math.abs(i) <= 3) for (const sz of [-1, 1]) {
          const pole = mesh(GEO.cyl, mat(0x3d2a18, { rough: 0.9 }),
            v.x + i * 238, 92, v.y + sz * 128, 7, 184, 7, g);
          pole.castShadow = true;
          const flag = makeFlag(king, 66, 102);
          flag.position.set(v.x + i * 238, 178, v.y + sz * 128);
          flag.rotation.y = sz > 0 ? Math.PI / 2 : -Math.PI / 2;
          g.add(flag);
        }
      }
      buildVillageDistricts(map, king, pal, g, decoHigh);
      buildFountain(map, king, g);
      buildStalls(map, king, g);
    }

    // buildings + gates
    for (const b of map.buildings) g.add(buildBuilding(b, map, king, pal));
    for (const gate of map.gates || []) g.add(buildGate(gate, map, king));
    if (map.cave) g.add(buildCaveMouth(map.cave, king, pal));

    // waters, bridges, docks, waterfall
    const wMat = new THREE.MeshPhysicalMaterial({
      map: waterTex(), bumpMap: waterTex(), bumpScale: 0.9, color: pal.water,
      transparent: true, opacity: 0.84, roughness: 0.1, metalness: 0.02,
      clearcoat: 0.65, clearcoatRoughness: 0.18, envMapIntensity: 1.25 });
    anim.waters.push(wMat);
    for (const w of map.waters || []) {
      if (w.type === 'river') { g.add(riverRibbon(w.pts, w.width + 26,
        mat(new THREE.Color(pal.sand).getHex(), { rough: 1 }))); 
        const river = riverRibbon(w.pts, w.width, wMat); river.position.y = 1.4; g.add(river); }
      else if (w.type === 'waterfall') g.add(buildWaterfall(w, map, pal));
      else if (w.x != null) {
        const shore = new THREE.Mesh(GEO.circle, mat(new THREE.Color(pal.sand).getHex(), { rough: 1 }));
        shore.rotation.x = -Math.PI / 2; shore.position.set(w.x, 1.5, w.y);
        shore.scale.set((w.rx + 34) * 2, (w.ry + 34) * 2, 1); shore.receiveShadow = true; g.add(shore);
        const frozen = w.type === 'frozenlake';
        const lake = new THREE.Mesh(GEO.circle, frozen
          ? new THREE.MeshStandardMaterial({ color: 0xbfe0f2, roughness: 0.22, metalness: 0.08,
              transparent: true, opacity: 0.94 })
          : wMat);
        lake.rotation.x = -Math.PI / 2; lake.position.set(w.x, 3, w.y);
        lake.scale.set(w.rx * 2, w.ry * 2, 1); lake.receiveShadow = true; g.add(lake);
        if (!frozen && quality() !== 'low') { // lily pads
          const rndL = rng(w.x + w.y);
          for (let i = 0; i < 9; i++) {
            const a = rndL() * TAU, r = 0.35 + rndL() * 0.55;
            const pad = new THREE.Mesh(GEO.circle, mat(0x2e7a3e, { rough: 0.8 }));
            pad.rotation.x = -Math.PI / 2;
            pad.position.set(w.x + Math.cos(a) * w.rx * r, 4.4, w.y + Math.sin(a) * w.ry * r);
            const s = 26 + rndL() * 30; pad.scale.set(s, s, 1); decoHigh.add(pad);
            if (rndL() > 0.55) mesh(GEO.ico, mat(0xff9ad5, { rough: 0.6 }),
              pad.position.x, 10, pad.position.z, 11, 11, 11, decoHigh, false);
          }
        }
      }
    }
    for (const br of map.bridges || []) g.add(buildBridge(br, pal));
    for (const d of map.docks || []) g.add(buildDock(d, map, king));

    // campfires + portals + control points
    for (const f of map.campfires || []) g.add(buildCampfire(f));
    if (map.portal) g.add(buildPortal(map.portal, 0x7ab8ff, 1));
    for (const t of map.travel || []) g.add(buildPortal(t, t.to === 'war' ? 0xffb52e : 0xb45cff, 0.8));
    for (const cp of map.controlPoints || []) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(cp.r, 5, 8, 56),
        mat(0xf2c14e, { emissive: 0xa87a00, ei: 0.8, metal: 0.5, rough: 0.4 }));
      ring.rotation.x = Math.PI / 2; ring.position.set(cp.x, 6, cp.y); g.add(ring);
      const pole = mesh(GEO.cyl, mat(0x3d2a18, { rough: 0.9 }), cp.x, 130, cp.y, 9, 260, 9, g);
      pole.castShadow = true;
      const flag = makeFlag(king, 96, 130); flag.position.set(cp.x, 252, cp.y); g.add(flag);
      const sign = textSprite('⚔️ ' + cp.ar, { w: 230, size: 46 });
      sign.position.set(cp.x, 310, cp.y); g.add(sign);
    }

    // signposts for named places
    if (window.DETAILS) for (const p of DETAILS.PLACES[mapId] || []) {
      if (Math.hypot(p.x - map.safe.x, p.y - map.safe.y) < 60) continue;
      const post = mesh(GEO.cyl, mat(0x5a3f24, { rough: 0.95 }), p.x, 52, p.y, 8, 104, 8, g);
      post.castShadow = true;
      const sign = textSprite('🪧 ' + p.ar, { board: 'rgba(74,50,28,.92)', w: 240, size: 44 });
      sign.position.set(p.x, 128, p.y); g.add(sign);
    }

    scatterDecor(map, king, pal, g, decoHigh);
    // NPCs (static positions from details data; animated in the loop)
    if (window.DETAILS) for (const n of DETAILS.npcsForMap(map)) {
      const model = makeNpc(n, king);
      model.position.set(n.x, 0, n.y);
      model.rotation.y = Math.atan2(map.safe.x - n.x, map.safe.y - n.y);
      g.add(model);
      anim.npcRefs.push({ data: n, group: model, baseY: 0 });
    }
    applyQuality();
  }
  function buildFountain(map, king, g) {
    const x = map.safe.x, y = map.safe.y;
    const stoneMat = new THREE.MeshStandardMaterial({ map: stoneTex(), roughness: 0.9 });
    const basin = mesh(GEO.cyl, stoneMat, x, 28, y, 258, 56, 258, g);
    basin.castShadow = true;
    const rim = mesh(GEO.torus, stoneMat, x, 58, y, 260, 260, 30, g);
    rim.rotation.x = Math.PI / 2; rim.scale.set(260, 260, 34);
    const water = new THREE.Mesh(GEO.circle, new THREE.MeshStandardMaterial({
      map: waterTex(), color: 0x2a8fd4, transparent: true, opacity: 0.88, roughness: 0.15 }));
    water.rotation.x = -Math.PI / 2; water.position.set(x, 50, y);
    water.scale.set(242, 242, 1); g.add(water);
    anim.waters.push(water.material);
    mesh(GEO.cyl, stoneMat, x, 92, y, 34, 92, 34, g);
    const bowl = mesh(GEO.cyl, stoneMat, x, 142, y, 104, 20, 104, g);
    bowl.castShadow = true;
    mesh(GEO.cyl, stoneMat, x, 168, y, 18, 44, 18, g);
    const orb = mesh(GEO.octa, mat(new THREE.Color(king.color).getHex(),
      { emissive: new THREE.Color(king.color).getHex(), ei: 0.9, rough: 0.25, flat: true }),
      x, 206, y, 34, 48, 34, g, false);
    orb.rotation.y = Math.PI / 4;
    const gl = glowSprite(new THREE.Color(king.color).getHex(), 190, 0.5);
    gl.position.set(x, 206, y); g.add(gl);
    // animated jets: points cycling from the orb down into the basin
    const N = 260, pos = new Float32Array(N * 3), seed = [];
    const rnd = rng(99);
    for (let i = 0; i < N; i++) seed.push({ a: rnd() * TAU, r: 30 + rnd() * 62, t: rnd() });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const jets = new THREE.Points(geo, new THREE.PointsMaterial({
      color: 0xbfe6ff, map: glowTex(), alphaTest: 0.02, size: 6, transparent: true, opacity: 0.85, depthWrite: false }));
    jets.position.set(x, 0, y); g.add(jets);
    anim.fountainJets = { points: jets, seed };
    const light = new THREE.PointLight(0xffc46b, 0, 760, 0);
    light.position.set(x, 190, y); g.add(light);
    anim.fires.push({ light, base: 0.85, plaza: true, x, y });
    // benches around the fountain
    for (let i = 0; i < 8; i++) {
      const a = i / 8 * TAU + 0.3;
      const bx = x + Math.cos(a) * 218, by = y + Math.sin(a) * 218;
      const bench = new THREE.Group(); bench.position.set(bx, 0, by);
      bench.rotation.y = -a + Math.PI / 2; g.add(bench);
      const wood = texturedMat(woodTex(), 0.86, 0.55);
      box(wood, 0, 26, 0, 92, 8, 30, bench);
      box(wood, 0, 52, -14, 92, 30, 6, bench);
      box(mat(0x3d2a18, { rough: 0.9 }), -38, 12, 0, 8, 24, 26, bench);
      box(mat(0x3d2a18, { rough: 0.9 }), 38, 12, 0, 8, 24, 26, bench);
    }
  }
  // v3.2 district dressing for the expanded village: instanced avenue trees,
  // garden fences/flower beds, market carts, notice board, training yard and
  // wells. Positions are relative to the village centre and scaled by its
  // radius, so starter and second-map villages share the same districts.
  function buildVillageDistricts(map, king, pal, g, decoHigh) {
    const v = map.village, k = v.r / 860;
    const P = (x, y) => [v.x + x * k, v.y + y * k];
    const wood = texturedMat(woodTex(), 0.88, 0.55);
    const darkWood = mat(0x4a3420, { rough: 0.92 });
    const stoneMat = texturedMat(stoneTex(), 0.94, 0.8);
    // avenue / district trees (instanced trunks + layered canopies)
    const treeSpots = [[-655,-365],[655,-365],[-685,435],[685,435],[-335,-655],[335,-655],
      [-445,700],[445,700],[-845,-20],[845,-20],[-205,-765],[205,-765],[-845,520],[845,520]];
    const dummy = new THREE.Object3D();
    const trunks = new THREE.InstancedMesh(GEO.cyl, mat(pal.trunk, { rough: 1 }), treeSpots.length);
    treeSpots.forEach(([ox, oy], i) => { const [x, y] = P(ox, oy);
      dummy.position.set(x, 62, y); dummy.scale.set(22, 124, 22);
      dummy.rotation.set(0, hash(i * 7 + v.x) * TAU, 0); dummy.updateMatrix();
      trunks.setMatrixAt(i, dummy.matrix); });
    trunks.castShadow = true; trunks.receiveShadow = true; g.add(trunks);
    const canopyM = new THREE.MeshStandardMaterial({ roughness: 0.95, flatShading: true });
    const blobs = [];
    treeSpots.forEach(([ox, oy], ti) => { for (let i = 0; i < 5; i++) blobs.push({ ox, oy, ti, i }); });
    const canopy = new THREE.InstancedMesh(GEO.ico2, canopyM, blobs.length);
    const leafCols = [pal.leaf, pal.leaf2, pal.leaf3].map(c => new THREE.Color(c));
    blobs.forEach((b, idx) => { const a = b.i / 5 * TAU + b.ti;
      const [x, y] = P(b.ox + (b.i ? Math.cos(a) * 52 : 0), b.oy + (b.i ? Math.sin(a) * 52 : 0));
      dummy.position.set(x, b.i ? 168 : 218, y);
      const w = b.i ? 128 : 168; dummy.scale.set(w, w * 0.84, w);
      dummy.rotation.set(hash(idx) * 0.6, a, 0); dummy.updateMatrix();
      canopy.setMatrixAt(idx, dummy.matrix);
      canopy.setColorAt(idx, leafCols[(b.i + b.ti) % 3]); });
    canopy.instanceColor.needsUpdate = true;
    canopy.castShadow = true; canopy.receiveShadow = true; g.add(canopy);
    // flower beds + stone planters around the enlarged plaza
    const flowerCols = [0xffd76a, 0xff9ad5, 0xffffff, 0xff8a6b, 0xb45cff];
    for (let i = 0; i < 8; i++) {
      const a = i / 8 * TAU + Math.PI / 8;
      const [x, y] = P(Math.cos(a) * 318, Math.sin(a) * 318);
      const bed = new THREE.Group(); bed.position.set(x, 0, y); bed.rotation.y = -a; g.add(bed);
      box(stoneMat, 0, 12, 0, 118, 24, 44, bed);
      box(mat(0x3d5a2c, { rough: 1 }), 0, 27, 0, 108, 10, 36, bed);
      for (let j = 0; j < 9; j++)
        mesh(GEO.ico2, mat(flowerCols[(i + j) % flowerCols.length], { rough: 0.65 }),
          -44 + j * 11, 40, (j % 3 - 1) * 11, 13, 13, 13, bed, false);
    }
    // garden fences (south quarter) + residential front fences (north)
    const fenceAt = (x1, y1, x2, y2) => { const [ax, ay] = P(x1, y1), [bx, by] = P(x2, y2);
      fenceRun(g, ax, ay, bx, by); };
    fenceAt(-560, 545, -300, 545); fenceAt(300, 545, 560, 545);
    fenceAt(-560, 545, -560, 700); fenceAt(560, 545, 560, 700);
    fenceAt(-690, -425, -430, -425); fenceAt(430, -425, 690, -425);
    fenceAt(-880, 330, -880, 610); fenceAt(880, 330, 880, 610);
    // market carts with goods
    for (const sx of [-1, 1]) {
      const [x, y] = P(sx * 565, 335);
      const cart = new THREE.Group(); cart.position.set(x, 0, y);
      cart.rotation.y = sx * 0.5; g.add(cart);
      box(wood, 0, 52, 0, 150, 14, 86, cart);
      box(wood, 0, 76, -40, 150, 42, 7, cart); box(wood, 0, 76, 40, 150, 42, 7, cart);
      for (const wx of [-52, 52]) for (const wz of [-48, 48]) {
        const wheel = mesh(GEO.cyl, darkWood, wx, 30, wz, 58, 10, 58, cart);
        wheel.rotation.x = Math.PI / 2;
      }
      for (let j = 0; j < 7; j++)
        mesh(GEO.ico2, mat(flowerCols[j % flowerCols.length], { rough: 0.7 }),
          -54 + j * 18, 76, (j % 3 - 1) * 20, 22, 20, 22, cart, false);
      box(darkWood, sx * 96, 42, -24, 58, 7, 7, cart).rotation.z = sx * 0.35;
      box(darkWood, sx * 96, 42, 24, 58, 7, 7, cart).rotation.z = sx * 0.35;
    }
    // notice board by the spawn avenue + training dummies + two wells
    { const [x, y] = P(205, 315);
      const board = new THREE.Group(); board.position.set(x, 0, y); board.rotation.y = -0.35; g.add(board);
      for (const sx of [-1, 1]) box(darkWood, sx * 58, 62, 0, 10, 124, 10, board);
      box(wood, 0, 104, 0, 150, 92, 9, board);
      box(mat(0xf2e8d2, { rough: 0.95 }), 0, 104, 6, 132, 74, 3, board, false);
      const roof = hipRoof(176, 54, 38, new THREE.MeshStandardMaterial({
        map: roofTex(king.roof, king.roofDark), roughness: 0.82 }));
      roof.position.y = 152; board.add(roof);
      const sign = textSprite('📜 لوحة القرية', { board: 'rgba(58,38,20,.94)', w: 190, size: 44 });
      sign.position.set(0, 205, 12); board.add(sign); }
    for (let i = 0; i < 3; i++) { const [x, y] = P(330 + i * 92, 700);
      const d = new THREE.Group(); d.position.set(x, 0, y); d.rotation.y = -0.7; g.add(d);
      mesh(GEO.cyl, darkWood, 0, 62, 0, 11, 124, 11, d);
      box(wood, 0, 108, 0, 96, 10, 10, d);
      const body = mesh(GEO.cyl, mat(0xd9b95c, { rough: 1 }), 0, 76, 0, 46, 82, 46, d);
      body.castShadow = true;
      mesh(GEO.sphere, mat(0xe9dcc2, { rough: 0.95 }), 0, 132, 0, 30, 32, 30, d); }
    for (const sx of [-1, 1]) { const [x, y] = P(sx * 625, -345);
      const well = new THREE.Group(); well.position.set(x, 0, y); g.add(well);
      const ring = mesh(GEO.cyl, stoneMat, 0, 30, 0, 104, 60, 104, well); ring.castShadow = true;
      const water = new THREE.Mesh(GEO.circle, new THREE.MeshStandardMaterial({
        map: waterTex(), color: 0x2a8fd4, transparent: true, opacity: 0.9, roughness: 0.15 }));
      water.rotation.x = -Math.PI / 2; water.position.y = 54; water.scale.set(88, 88, 1); well.add(water);
      anim.waters.push(water.material);
      for (const px of [-52, 52]) box(darkWood, px, 92, 0, 10, 150, 10, well);
      const roof = hipRoof(150, 96, 44, new THREE.MeshStandardMaterial({
        map: roofTex(king.roof, king.roofDark), roughness: 0.82 }));
      roof.position.y = 168; well.add(roof);
      mesh(GEO.cyl, darkWood, 0, 150, 0, 8, 112, 8, well).rotation.z = Math.PI / 2;
      box(wood, 0, 104, 0, 30, 34, 30, well); }
  }

  function buildStalls(map, king, g) {
    const spots = [[-470, -150], [470, -150], [-470, 205], [470, 205], [-255, -520], [255, -520], [-430, 610], [430, 610]];
    const k = map.village.r / 860;
    const cols = [king.color, '#2e6ea8', '#d9a51f', '#2f7a4a', '#8a4aa8', '#c25a2a', '#2a8a7a', '#a83a5a'];
    spots.forEach(([ox, oy], i) => {
      const x = map.safe.x + ox * k, y = map.safe.y + oy * k;
      const stall = new THREE.Group(); stall.position.set(x, 0, y);
      stall.rotation.y = Math.atan2(map.safe.x - x, map.safe.y - y);
      g.add(stall);
      const wood = texturedMat(woodTex(), 0.86, 0.55);
      box(wood, 0, 42, 0, 120, 12, 62, stall);
      box(wood, 0, 20, 24, 120, 34, 8, stall);
      for (const sx of [-1, 1]) for (const sz of [-1, 1])
        box(mat(0x4a3420, { rough: 0.9 }), sx * 56, 62, sz * 28, 7, 124, 7, stall);
      const awnTex = makeTex('stall:' + cols[i], 256, (gg, s) => {
        for (let xx = 0; xx < s; xx += 32) { gg.fillStyle = (xx / 32) % 2 ? '#f2e8d2' : cols[i]; gg.fillRect(xx, 0, 32, s); }
      }, 3, 1);
      const awn = box(new THREE.MeshStandardMaterial({ map: awnTex, roughness: 0.9 }),
        0, 132, 4, 138, 6, 92, stall);
      awn.rotation.x = 0.34;
      const goods = [0xff8a3d, 0x57d977, 0xff5a6b, 0xffd76a];
      for (let j = 0; j < 6; j++)
        mesh(GEO.sphere, mat(goods[(i + j) % 4], { rough: 0.65 }),
          -44 + j * 18, 58, 8 + (j % 2) * 18, 16, 16, 16, stall, false);
      box(wood, -74, 18, 20, 34, 34, 34, stall);
      mesh(GEO.cyl, wood, 76, 22, 16, 30, 44, 30, stall);
    });
  }
  function buildGate(gate, map, king) {
    const g = new THREE.Group(); g.position.set(gate.x, 0, gate.y);
    const stoneMat = texturedMat(stoneTex(), 0.94, 0.8);
    const roofMat = new THREE.MeshStandardMaterial({ map: roofTex(king.roof, king.roofDark), roughness: 0.82 });
    for (const sx of [-1, 1]) {
      const tower = mesh(GEO.cyl, stoneMat, sx * 104, 105, 0, 74, 210, 74, g);
      tower.castShadow = true;
      mesh(GEO.torus, stoneMat, sx * 104, 196, 0, 80, 80, 18, g).rotation.x = Math.PI / 2;
      const cap = mesh(GEO.cone, roofMat, sx * 104, 248, 0, 104, 92, 104, g);
      cap.castShadow = true;
      mesh(GEO.octa, mat(0xf2c14e, { metal: 0.75, rough: 0.3 }), sx * 104, 302, 0, 14, 22, 14, g, false);
      const lamp = box(anim.lanternMat, sx * 104, 150, 42, 17, 23, 17, g, false);
      lamp.castShadow = false;
      const gl = glowSprite(0xffc46b, 110, 0.55); gl.position.set(sx * 104, 150, 46); g.add(gl);
      const flag = makeFlag(king, 54, 84);
      flag.position.set(sx * 104, 286, 0); g.add(flag);
    }
    box(stoneMat, 0, 196, 0, 286, 34, 52, g);
    const roof = hipRoof(330, 96, 52, roofMat); roof.position.y = 212; g.add(roof);
    const sign = textSprite('⛩️ ' + gate.ar, { board: 'rgba(58,38,20,.94)', w: 250, size: 44 });
    sign.position.set(0, 196, 44); g.add(sign);
    return g;
  }
  function buildCaveMouth(cave, king, pal) {
    const g = new THREE.Group(); g.position.set(cave.x, 0, cave.y);
    const rockM = mat(pal.rock, { rough: 1, flat: true });
    const rnd = rng(55);
    for (let i = 0; i < 9; i++) {
      const a = (i / 8 - 0.5) * Math.PI * 1.15;
      const r = 150;
      const rock = mesh(GEO.ico, rockM, Math.sin(a) * r, 40 + Math.cos(a) * 130, -30 - rnd() * 40,
        150 + rnd() * 90, 190 + rnd() * 130, 150, g);
      rock.rotation.set(rnd(), rnd() * TAU, rnd());
    }
    const mouth = new THREE.Mesh(GEO.circle, new THREE.MeshBasicMaterial({ color: 0x07060c }));
    mouth.position.set(0, 96, 26); mouth.scale.set(190, 210, 1); g.add(mouth);
    const gl = glowSprite(0xb45cff, 300, 0.4); gl.position.set(0, 100, 40); g.add(gl);
    for (const sx of [-1, 1]) {
      mesh(GEO.cyl, mat(0x3d2a18, { rough: 0.9 }), sx * 128, 62, 44, 8, 124, 8, g);
      const flame = mesh(GEO.cone, mat(0xffa63d, { emissive: 0xff7a00, ei: 2.4, alpha: 0.9 }),
        sx * 128, 142, 44, 26, 48, 26, g, false);
      flame.castShadow = false;
      anim.fires.push({ flames: [flame], x: cave.x + sx * 128, y: cave.y + 44 });
    }
    const sign = textSprite('🕳️ ' + cave.ar, { board: 'rgba(30,24,44,.94)', w: 240, size: 46 });
    sign.position.set(0, 268, 40); g.add(sign);
    return g;
  }
  function buildWaterfall(w, map, pal) {
    const g = new THREE.Group(); g.position.set(w.x, 0, w.y);
    const rockM = mat(pal.rock, { rough: 1, flat: true });
    const rnd = rng(w.x);
    for (let i = 0; i < 7; i++) {
      const rock = mesh(GEO.ico, rockM, -190 + i * 62 + rnd() * 26, 90 + rnd() * 130, -70 - rnd() * 60,
        150 + rnd() * 110, 260 + rnd() * 220, 150, g);
      rock.rotation.set(rnd(), rnd() * TAU, rnd());
    }
    const fallsMat = new THREE.MeshBasicMaterial({
      map: fallsTex(), transparent: true, opacity: 0.82, depthWrite: false, side: THREE.DoubleSide });
    const falls = new THREE.Mesh(new THREE.PlaneGeometry(150, 330), fallsMat);
    falls.position.set(0, 168, 6); g.add(falls);
    anim.falls.push(fallsMat);
    const foam = new THREE.Mesh(GEO.circle, new THREE.MeshBasicMaterial({
      color: 0xeaf7ff, transparent: true, opacity: 0.55, depthWrite: false }));
    foam.rotation.x = -Math.PI / 2; foam.position.set(0, 6, 70);
    foam.scale.set(280, 170, 1); g.add(foam);
    const mist = glowSprite(0xdff2ff, 330, 0.35); mist.position.set(0, 60, 60); g.add(mist);
    return g;
  }
  function buildBridge(br, pal) {
    const g = new THREE.Group(); g.position.set(br.x, 0, br.y);
    const wood = texturedMat(woodTex(), 0.86, 0.55);
    const n = 9;
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1), z = (t - 0.5) * br.h;
      const y = 12 + Math.sin(t * Math.PI) * 26;
      const plank = box(wood, 0, y, z, br.w, 8, br.h / n + 4, g);
      plank.rotation.x = Math.cos(t * Math.PI) * 0.42;
    }
    for (const sx of [-1, 1]) {
      for (let i = 0; i <= 4; i++) {
        const t = i / 4, z = (t - 0.5) * br.h;
        box(mat(0x4a3420, { rough: 0.9 }), sx * (br.w / 2 - 5), 34 + Math.sin(t * Math.PI) * 26, z, 7, 52, 7, g);
      }
      const rail = box(wood, sx * (br.w / 2 - 5), 62, 0, 6, 7, br.h, g);
      rail.rotation.x = 0;
    }
    return g;
  }
  function buildDock(d, map, king) {
    const g = new THREE.Group(); g.position.set(d.x, 0, d.y);
    const wood = texturedMat(woodTex(), 0.88, 0.55);
    box(wood, 0, 16, 0, 150, 10, 96, g);
    for (const sx of [-1, 1]) for (const sz of [-1, 1])
      mesh(GEO.cyl, mat(0x4a3420, { rough: 0.95 }), sx * 66, 2, sz * 40, 11, 44, 11, g);
    // little fishing boat bobbing beside the dock
    const boat = new THREE.Group(); boat.position.set(118, 6, 30); boat.rotation.y = 0.5; g.add(boat);
    const hull = box(wood, 0, 12, 0, 104, 24, 42, boat);
    hull.rotation.z = 0.02;
    const bow = mesh(GEO.cone6, wood, 66, 14, 0, 42, 58, 42, boat);
    bow.rotation.z = -Math.PI / 2; bow.rotation.y = Math.PI / 6;
    mesh(GEO.cyl, mat(0x4a3420, { rough: 0.9 }), -6, 62, 0, 6, 104, 6, boat);
    const sailShape = new THREE.Shape();
    sailShape.moveTo(0, 0); sailShape.lineTo(0, 84); sailShape.lineTo(52, 8); sailShape.closePath();
    const sail = new THREE.Mesh(new THREE.ShapeGeometry(sailShape),
      new THREE.MeshStandardMaterial({ color: 0xf2e8d2, side: THREE.DoubleSide, roughness: 0.9 }));
    sail.position.set(-2, 26, 2); sail.castShadow = true; boat.add(sail);
    anim.boats.push({ group: boat, baseY: 6, phase: hash(d.x) * TAU });
    const sign = textSprite('🎣 رصيف الصيد', { w: 190, size: 46 });
    sign.position.set(0, 96, 0); g.add(sign);
    return g;
  }
  function buildCampfire(f) {
    const g = new THREE.Group(); g.position.set(f.x, 0, f.y);
    const stoneM = mat(0x7d7d84, { rough: 1, flat: true });
    for (let i = 0; i < 9; i++) {
      const a = i / 9 * TAU;
      const s = mesh(GEO.ico, stoneM, Math.cos(a) * 44, 12, Math.sin(a) * 44, 30, 24, 30, g);
      s.rotation.y = a;
    }
    for (let i = 0; i < 5; i++) {
      const log = mesh(GEO.cyl, mat(0x4a3018, { rough: 1 }), 0, 12, 0, 13, 78, 13, g);
      log.rotation.z = Math.PI / 2.4; log.rotation.y = i / 5 * TAU;
    }
    const flames = [];
    const cols = [[0xff7a2a, 46, 92], [0xffa63d, 34, 72], [0xffd76a, 22, 52]];
    for (const [col, w, h] of cols) {
      const fl = mesh(GEO.cone, mat(col, { emissive: col, ei: 2.3, alpha: 0.88, rough: 0.5 }),
        0, h / 2 + 14, 0, w, h, w, g, false);
      fl.castShadow = false; flames.push(fl);
    }
    const gl = glowSprite(0xffa63d, 240, 0.55); gl.position.y = 62; g.add(gl);
    const light = new THREE.PointLight(0xff9a3d, 0.9, 620, 0);
    light.position.set(0, 84, 0); g.add(light);
    // cooking pot on a tripod
    for (let i = 0; i < 3; i++) {
      const a = i / 3 * TAU;
      const leg = mesh(GEO.cyl, mat(0x3c3f46, { metal: 0.7, rough: 0.4 }),
        Math.cos(a) * 34, 58, Math.sin(a) * 34, 6, 124, 6, g);
      leg.rotation.z = Math.cos(a) * 0.42; leg.rotation.x = -Math.sin(a) * 0.42;
    }
    mesh(GEO.sphere, mat(0x2e2e34, { metal: 0.75, rough: 0.35 }), 0, 86, 0, 46, 36, 46, g);
    anim.fires.push({ flames, light, base: 0.9, x: f.x, y: f.y });
    return g;
  }
  function buildPortal(p, color, scale) {
    const g = new THREE.Group(); g.position.set(p.x, 0, p.y);
    g.scale.setScalar(scale || 1);
    const stoneMat = new THREE.MeshStandardMaterial({ map: stoneTex(), roughness: 0.92 });
    for (const sx of [-1, 1]) {
      box(stoneMat, sx * 74, 92, 0, 34, 184, 40, g);
      box(stoneMat, sx * 74, 196, 0, 48, 24, 54, g);
      const orb = mesh(GEO.octa, mat(color, { emissive: color, ei: 1.6, rough: 0.2, flat: true }),
        sx * 74, 232, 0, 24, 36, 24, g, false);
      orb.rotation.y = Math.PI / 4;
    }
    box(stoneMat, 0, 196, 0, 196, 30, 46, g);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(72, 7, 10, 44),
      mat(color, { emissive: color, ei: 1.5, metal: 0.4, rough: 0.3 }));
    ring.position.y = 104; g.add(ring);
    const disc = new THREE.Mesh(GEO.circle, new THREE.MeshBasicMaterial({
      map: fallsTex(), color, transparent: true, opacity: 0.5,
      depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }));
    disc.position.y = 104; disc.scale.set(138, 138, 1); g.add(disc);
    const gl = glowSprite(color, 330, 0.5); gl.position.y = 104; g.add(gl);
    const sign = textSprite(p.ar || 'بوابة', { w: 280, size: 42 });
    sign.position.set(0, 282, 0); g.add(sign);
    anim.portals.push({ ring, disc, gl, phase: hash(p.x + p.y) * TAU });
    return g;
  }

  function scatterDecor(map, king, pal, g, decoHigh) {
    const rnd = rng(map.treeSeed * 7 + 99);
    const cave = !!map.caveInterior;
    const dummy = new THREE.Object3D();
    const clear = (x, y, pad) => {
      if (x < 50 || y < 50 || x > map.w - 50 || y > map.h - 50) return false;
      if (map.buildings.length && Math.hypot(x - map.village.x, y - map.village.y) < map.village.r * 0.98) return false;
      if (Math.hypot(x - map.safe.x, y - map.safe.y) < map.safe.r + 90) return false;
      if (inWater(map, x, y, pad || 26)) return false;
      if (Math.abs(x - map.village.x) < 132 || Math.abs(y - map.village.y) < 122) return false; // avenues
      for (const b of map.buildings)
        if (Math.abs(x - b.x) < b.w / 2 + 46 && Math.abs(y - b.y) < b.h / 2 + 46) return false;
      for (const s of map.stones || []) if (Math.hypot(x - s.x, y - s.y) < 120) return false;
      for (const f of map.campfires || []) if (Math.hypot(x - f.x, y - f.y) < 110) return false;
      if (map.portal && Math.hypot(x - map.portal.x, y - map.portal.y) < 150) return false;
      return true;
    };
    const spots = [];
    const want = Math.round((map.treeCount || 160) * 1.65 * Q().deco);
    let guard = want * 14;
    while (spots.length < want && guard-- > 0) {
      const x = 60 + rnd() * (map.w - 120), y = 60 + rnd() * (map.h - 120);
      if (!clear(x, y)) continue;
      const r = rnd();
      spots.push({ x, y, s: 0.75 + rnd() * 0.95, v: rnd(),
        kind: cave ? (r < 0.55 ? 'rock' : 'crystal')
          : r < 0.42 ? 'tree' : r < 0.58 ? 'rock' : r < 0.74 ? 'bush' : r < 0.9 ? 'flowers' : 'stump' });
    }
    const byKind = k => spots.filter(s => s.kind === k);
    const inst = (geo, material, list, place, parent, shadow) => {
      if (!list.length) return null;
      const im = new THREE.InstancedMesh(geo, material, list.length);
      list.forEach((s, i) => { place(s, i); dummy.updateMatrix(); im.setMatrixAt(i, dummy.matrix); });
      im.castShadow = shadow !== false; im.receiveShadow = true;
      (parent || g).add(im); return im;
    };
    // trees: trunks + foliage blobs / pine cones / palm crowns (instanced)
    const trees = byKind('tree');
    const trunkM = mat(pal.trunk, { rough: 1 });
    inst(GEO.cyl, trunkM, trees, s => {
      dummy.position.set(s.x, 52 * s.s, s.y);
      dummy.scale.set(17 * s.s, 104 * s.s, 17 * s.s);
      dummy.rotation.set(map.terrain === 'desert' ? 0.16 : 0, s.v * TAU, map.terrain === 'desert' ? 0.1 : 0);
    });
    if (map.terrain === 'snow') {
      const layers = [];
      for (const s of trees) for (let i = 0; i < 3; i++) layers.push({ s, i });
      inst(GEO.cone, mat(pal.leaf, { rough: 0.95, flat: true }), layers, ({ s, i }) => {
        dummy.position.set(s.x, (104 + i * 62) * s.s, s.y);
        const w = (150 - i * 38) * s.s;
        dummy.scale.set(w, 128 * s.s, w); dummy.rotation.set(0, s.v * TAU + i, 0);
      });
      inst(GEO.cone, mat(0xf4f9fc, { rough: 0.9, flat: true }), trees, s => {
        dummy.position.set(s.x, 268 * s.s, s.y);
        dummy.scale.set(44 * s.s, 62 * s.s, 44 * s.s); dummy.rotation.set(0, s.v * TAU, 0);
      });
    } else if (map.terrain === 'desert') {
      const fronds = [];
      for (const s of trees) for (let i = 0; i < 7; i++) fronds.push({ s, i });
      inst(GEO.cone, mat(pal.leaf2, { rough: 0.95, flat: true }), fronds, ({ s, i }) => {
        const a = i / 7 * TAU + s.v * TAU;
        dummy.position.set(s.x + Math.cos(a) * 52 * s.s + 18, 128 * s.s, s.y + Math.sin(a) * 52 * s.s);
        dummy.scale.set(30 * s.s, 138 * s.s, 13 * s.s);
        dummy.rotation.set(Math.sin(a) * 1.15, -a, Math.cos(a) * 1.15);
      });
      const dates = [];
      for (const s of trees) for (let i = 0; i < 3; i++) dates.push({ s, i });
      inst(GEO.ico, mat(0xd98a2b, { rough: 0.8 }), dates, ({ s, i }) => {
        dummy.position.set(s.x + 14 + (i - 1) * 17, 104 * s.s, s.y + (i % 2) * 15 - 7);
        dummy.scale.set(17, 24, 17); dummy.rotation.set(0, i, 0);
      }, decoHigh, false);
    } else {
      const blobs = [];
      for (const s of trees) for (let i = 0; i < 4; i++) blobs.push({ s, i });
      const leafM = new THREE.MeshStandardMaterial({ roughness: 0.95, flatShading: true });
      const im = inst(GEO.ico, leafM, blobs, ({ s, i }) => {
        const a = i / 4 * TAU + s.v * TAU;
        dummy.position.set(s.x + (i ? Math.cos(a) * 44 * s.s : 0),
          (138 + (i ? 6 : 52)) * s.s, s.y + (i ? Math.sin(a) * 44 * s.s : 0));
        const w = (i ? 104 : 138) * s.s;
        dummy.scale.set(w, w * 0.86, w); dummy.rotation.set(s.v, a, 0);
      });
      if (im) { const cols = [pal.leaf, pal.leaf2, pal.leaf3].map(c => new THREE.Color(c));
        blobs.forEach((b, i) => im.setColorAt(i, cols[(b.i + Math.floor(b.s.v * 3)) % 3]));
        im.instanceColor.needsUpdate = true; }
      const fruit = [];
      for (const s of trees) if (s.v > 0.45) for (let i = 0; i < 5; i++) fruit.push({ s, i });
      inst(GEO.ico, mat(0xff8a3d, { rough: 0.65 }), fruit, ({ s, i }) => {
        const a = hash(s.x + i * 13) * TAU;
        dummy.position.set(s.x + Math.cos(a) * 62 * s.s, (128 + hash(i + s.y) * 66) * s.s,
          s.y + Math.sin(a) * 62 * s.s);
        dummy.scale.set(11, 11, 11); dummy.rotation.set(0, a, 0);
      }, decoHigh, false);
    }
    // rocks, bushes, stumps, flowers, cave crystals
    inst(GEO.ico, mat(pal.rock, { rough: 1, flat: true }), byKind('rock'), s => {
      dummy.position.set(s.x, 20 * s.s, s.y);
      dummy.scale.set(74 * s.s, 56 * s.s, 66 * s.s);
      dummy.rotation.set(s.v, s.v * TAU, s.v * 0.6);
    });
    const bushM = new THREE.MeshStandardMaterial({ roughness: 0.95, flatShading: true });
    const bushes = byKind('bush');
    const bim = inst(GEO.ico, bushM, bushes, s => {
      dummy.position.set(s.x, 26 * s.s, s.y);
      dummy.scale.set(72 * s.s, 52 * s.s, 72 * s.s);
      dummy.rotation.set(0, s.v * TAU, 0);
    });
    if (bim) { const cols = [pal.leaf, pal.leaf2, pal.leaf3].map(c => new THREE.Color(c));
      bushes.forEach((s, i) => bim.setColorAt(i, cols[Math.floor(s.v * 3) % 3]));
      bim.instanceColor.needsUpdate = true; }
    inst(GEO.cyl, trunkM, byKind('stump'), s => {
      dummy.position.set(s.x, 17 * s.s, s.y);
      dummy.scale.set(44 * s.s, 34 * s.s, 44 * s.s); dummy.rotation.set(0, s.v * TAU, 0);
    });
    const flowers = [];
    for (const s of byKind('flowers')) for (let i = 0; i < 7; i++)
      flowers.push({ x: s.x + (hash(s.x + i * 7) - 0.5) * 130, y: s.y + (hash(s.y + i * 11) - 0.5) * 130, v: hash(i * 3 + s.x) });
    const fim = inst(GEO.ico, new THREE.MeshStandardMaterial({ roughness: 0.7 }), flowers, s => {
      dummy.position.set(s.x, 15, s.y); dummy.scale.set(13, 13, 13); dummy.rotation.set(0, s.v * TAU, 0);
    }, decoHigh, false);
    if (fim) { const cols = [0xffd76a, 0xff9ad5, 0xffffff, 0xff8a6b].map(c => new THREE.Color(c));
      flowers.forEach((s, i) => fim.setColorAt(i, cols[Math.floor(s.v * 4) % 4]));
      fim.instanceColor.needsUpdate = true; }
    inst(GEO.octa, mat(0xb45cff, { emissive: 0xb45cff, ei: 1.3, rough: 0.25, flat: true }),
      byKind('crystal'), s => {
        dummy.position.set(s.x, 34 * s.s, s.y);
        dummy.scale.set(30 * s.s, 84 * s.s, 30 * s.s);
        dummy.rotation.set(0.2, s.v * TAU, 0.15);
      }, g, false);
    // grass tufts (crossed alpha planes), high/medium quality only
    const grassN = cave ? 0 : Q().grass;
    if (grassN) {
      const gTex = makeTex('grassTuft:' + map.terrain, 256, (gg, s) => {
        gg.clearRect(0, 0, s, s);
        const rnd2 = rng(61);
        gg.strokeStyle = map.terrain === 'snow' ? '#dbeaf6' : map.terrain === 'desert' ? '#d8ba72' : '#67a653';
        gg.lineWidth = 3;
        for (let i = 0; i < 58; i++) { const x = 18 + rnd2() * (s - 36);
          gg.beginPath(); gg.moveTo(x, s);
          gg.quadraticCurveTo(x + (rnd2() * 16 - 8), s * 0.55, x + (rnd2() * 34 - 17), rnd2() * s * 0.4);
          gg.stroke(); }
      });
      const blade = new THREE.PlaneGeometry(46, 36); blade.translate(0, 16, 0);
      const gMat = new THREE.MeshStandardMaterial({ map: gTex, alphaTest: 0.3,
        side: THREE.DoubleSide, roughness: 1, emissive: 0x1d3d18, emissiveIntensity: 0.22 });
      const tufts = [];
      let gGuard = grassN * 8;
      while (tufts.length < grassN && gGuard-- > 0) {
        const x = 50 + rnd() * (map.w - 100), y = 50 + rnd() * (map.h - 100);
        if (inWater(map, x, y, 6)) continue;
        if (map.buildings.length && Math.hypot(x - map.safe.x, y - map.safe.y) < map.safe.r + 24) continue;
        if (map.buildings.length && (Math.abs(x - map.village.x) < 118 || Math.abs(y - map.village.y) < 108)) continue;
        tufts.push({ x, y, v: rnd() });
      }
      for (const rot of [0, Math.PI / 2])
        inst(blade, gMat, tufts, s => {
          dummy.position.set(s.x, 0, s.y);
          const sc = 0.8 + s.v * 0.9;
          dummy.scale.set(sc, sc, sc); dummy.rotation.set(0, s.v * TAU + rot, 0);
        }, decoHigh, false);
    }
    // plaza tree + field fences / hay bales outside the village
    if (map.buildings.length && !cave) {
      const tx = map.village.x - map.village.r * 0.42, ty = map.village.y - map.village.r * 0.46;
      const trunk = mesh(GEO.cyl, trunkM, tx, 86, ty, 30, 172, 30, g);
      trunk.castShadow = true;
      const leafCols = [pal.leaf, pal.leaf2, pal.leaf3];
      for (let i = 0; i < 5; i++) {
        const a = i / 5 * TAU;
        mesh(GEO.ico, mat(leafCols[i % 3], { rough: 0.95, flat: true }),
          tx + (i ? Math.cos(a) * 74 : 0), 218 + (i ? 0 : 62), ty + (i ? Math.sin(a) * 74 : 0),
          i ? 150 : 196, i ? 128 : 164, i ? 150 : 196, g);
      }
      const rndF = rng(map.treeSeed + 17);
      for (let i = 0; i < 5; i++) {
        const x = 260 + rndF() * (map.w - 520), y = 260 + rndF() * (map.h - 520);
        if (!clear(x, y, 60)) continue;
        const fg = new THREE.Group(); fg.position.set(x, 0, y); fg.rotation.y = rndF() * TAU; g.add(fg);
        fenceRun(fg, -170, -110, 170, -110); fenceRun(fg, -170, 110, 170, 110);
        fenceRun(fg, -170, -110, -170, 110); fenceRun(fg, 170, -110, 170, 110);
        for (let j = 0; j < 3; j++) {
          const hay = mesh(GEO.cyl, mat(0xd9b95c, { rough: 1 }),
            -100 + j * 96, 30, (j % 2) * 80 - 40, 60, 54, 60, fg);
          hay.rotation.z = Math.PI / 2;
        }
      }
    }
  }

  // ---------- entity model builders (procedural, original) ----------
  const SKIN = [0xe8b98f, 0xd9a06f, 0xc98a5a, 0xf0c8a0];
  function limb(parent, x, y, z, w, len, material, endMat, endSize) {
    const pivot = new THREE.Group(); pivot.position.set(x, y, z); parent.add(pivot);
    box(material, 0, -len / 2, 0, w, len, w, pivot);
    if (endMat) mesh(GEO.sphere, endMat, 0, -len, 0, endSize || w * 1.05, endSize || w * 1.05, endSize || w * 1.05, pivot);
    return pivot;
  }
  function makeWeapon(cls, rarity, unarmed) {
    const g = new THREE.Group();
    const rCol = rarity ? (WORLD.RARITIES.find(r => r.id === rarity) || {}).color : null;
    const bladeM = mat(rCol ? new THREE.Color(rCol).getHex() : 0xc9d2dc,
      { metal: 0.88, rough: 0.26, emissive: rCol ? new THREE.Color(rCol).getHex() : 0x000000,
        ei: rarity && rarity !== 'common' ? 0.55 : 0 });
    const gripM = mat(0x4a3018, { rough: 0.9 });
    if (unarmed) return g;
    if (cls === 'warrior' || cls === 'assassin') {
      const len = cls === 'warrior' ? 62 : 40;
      box(bladeM, 0, len / 2 + 8, 0, cls === 'warrior' ? 8.5 : 6.5, len, 2.6, g);
      const tip = mesh(GEO.cone6, bladeM, 0, len + 16, 0, cls === 'warrior' ? 9 : 7, 17, 3.4, g);
      tip.rotation.y = Math.PI / 4;
      box(mat(0xf2c14e, { metal: 0.8, rough: 0.3 }), 0, 7, 0, 24, 5, 7, g);
      mesh(GEO.cyl, gripM, 0, -4, 0, 6.5, 17, 6.5, g);
      mesh(GEO.sphere, mat(0xf2c14e, { metal: 0.8, rough: 0.3 }), 0, -14, 0, 8, 8, 8, g);
    } else if (cls === 'mage' || cls === 'shaman') {
      mesh(GEO.cyl, mat(0x5a3d22, { rough: 0.85 }), 0, 26, 0, 6, 104, 6, g);
      const orbCol = cls === 'mage' ? 0x4aa3ff : 0xff9ad5;
      mesh(GEO.octa, mat(orbCol, { emissive: orbCol, ei: 1.7, rough: 0.2, flat: true }),
        0, 88, 0, 21, 30, 21, g, false);
      const gl = glowSprite(orbCol, 74, 0.65); gl.position.y = 88; g.add(gl);
      mesh(GEO.torus, mat(0xf2c14e, { metal: 0.8, rough: 0.3 }), 0, 72, 0, 22, 22, 22, g, false)
        .rotation.x = Math.PI / 2;
      if (cls === 'shaman') for (let i = 0; i < 5; i++) {
        const feather = box(mat([0xff9ad5, 0xf2c14e, 0x57d977, 0x4aa3ff, 0xb45cff][i], { rough: 0.8 }),
          (i - 2) * 7, 62, 0, 6, 34, 2.4, g, false);
        feather.rotation.z = (i - 2) * 0.34;
      }
    } else if (cls === 'archer') {
      const bow = new THREE.Mesh(new THREE.TorusGeometry(40, 3.4, 8, 24, Math.PI * 1.18),
        mat(0x6b4a2c, { rough: 0.85 }));
      bow.rotation.z = Math.PI * 0.91; bow.castShadow = true; g.add(bow);
      const string = box(mat(0xf2e8d2, { rough: 0.7 }), -13, 0, 0, 1.6, 76, 1.6, g, false);
      string.castShadow = false;
      const arrow = mesh(GEO.cyl, mat(0xd9c8a8, { rough: 0.8 }), 8, 0, 0, 2.6, 62, 2.6, g, false);
      arrow.rotation.x = Math.PI / 2;
      mesh(GEO.cone6, bladeM, 8, 0, 36, 7, 14, 7, g, false).rotation.x = Math.PI / 2;
    }
    if (rCol && rarity !== 'common') {
      const gl = glowSprite(new THREE.Color(rCol).getHex(), 88, 0.5);
      gl.position.y = 34; g.add(gl);
    }
    return g;
  }
  function makeHumanoid(o) {
    // o: {cls, gender, kingdom, weaponRarity, armorRarity, unarmed, robe, npc}
    const g = new THREE.Group();
    const cls = WORLD.CLASSES[o.cls] || WORLD.CLASSES.warrior;
    const king = WORLD.KINGDOMS[o.kingdom || 'red'];
    const mainCol = o.robe != null ? o.robe : new THREE.Color(cls.color).getHex();
    const trimCol = new THREE.Color(king.color).getHex();
    const skin = mat(SKIN[Math.floor(hash((o.seed || 1) * 7) * SKIN.length)], { rough: 0.72 });
    const cloth = mat(mainCol, { rough: 0.88 });
    const trim = mat(trimCol, { rough: 0.8 });
    const dark = mat(0x2e2a26, { rough: 0.9 });
    const female = o.gender === 'female';
    const body = new THREE.Group(); g.add(body);
    // legs / skirt
    const legL = limb(body, -11, 48, 0, female ? 12 : 14, 44, dark, dark, 15);
    const legR = limb(body, 11, 48, 0, female ? 12 : 14, 44, dark, dark, 15);
    if (female || o.cls === 'mage' || o.cls === 'shaman' || o.npc) {
      const skirt = mesh(GEO.cone, cloth, 0, 40, 0, female ? 56 : 62, 74, female ? 56 : 62, body);
      skirt.castShadow = true;
      box(trim, 0, 8, 0, female ? 57 : 63, 7, female ? 57 : 63, body, false).visible = false;
    }
    // torso: chest, belt, sash
    const chestM = o.armorRarity && o.armorRarity !== 'common'
      ? mat(new THREE.Color((WORLD.RARITIES.find(r => r.id === o.armorRarity) || {}).color || '#888').getHex(),
          { metal: 0.72, rough: 0.34 })
      : (o.cls === 'warrior' && !o.npc ? mat(0x8a94a2, { metal: 0.78, rough: 0.36 }) : cloth);
    box(chestM, 0, 66, 0, female ? 36 : 42, 40, 25, body);
    box(trim, 0, 50, 0, female ? 38 : 44, 9, 27, body);
    const sash = box(trim, 0, 68, 13.5, 13, 42, 3, body, false);
    sash.rotation.z = 0.6;
    if (o.cls === 'warrior' && !o.npc) for (const sx of [-1, 1]) {
      const pad = mesh(GEO.sphere, mat(0x9aa4b2, { metal: 0.82, rough: 0.32 }),
        sx * 27, 84, 0, 27, 21, 27, body);
      pad.castShadow = true;
      mesh(GEO.cone6, mat(0xf2c14e, { metal: 0.8, rough: 0.3 }), sx * 30, 96, 0, 9, 17, 9, body, false);
    }
    // extra detail: belt buckle, bracers and boot cuffs
    mesh(GEO.ico2, mat(0xf2c14e, { metal: 0.8, rough: 0.3 }), 0, 52, 18, 12, 12, 6, body, false);
    for (const sx of [-1, 1]) {
      const bracer = mesh(GEO.cyl, trim, sx * 26, 48, 0, 17, 20, 17, body, false);
      bracer.rotation.z = sx * 0.08;
    }
    // cape
    if (!o.npc) {
      const cape = box(trim, 0, 58, -16, 38, 72, 4, body);
      cape.rotation.x = 0.1;
    }
    // arms + hands / fists
    const fistSize = o.unarmed ? (o.cls === 'warrior' ? 19 : 15) : 13;
    const armL = limb(body, -26, 82, 0, 12.5, 40, cloth, skin, fistSize);
    const armR = limb(body, 26, 82, 0, 12.5, 40, cloth, skin, fistSize);
    if (o.unarmed && o.cls === 'warrior') for (const arm of [armL, armR]) {
      const wrap = mesh(GEO.torus, mat(0xf2c14e, { metal: 0.65, rough: 0.4 }), 0, -40, 0, 19, 19, 19, arm, false);
      wrap.rotation.x = Math.PI / 2;
    }
    const weapon = makeWeapon(o.cls, o.weaponRarity, o.unarmed);
    weapon.position.set(0, -42, 2);
    weapon.rotation.x = o.cls === 'archer' ? 0 : 0.25;
    armR.add(weapon);
    if (o.cls === 'assassin' && !o.unarmed) {
      const dagger = makeWeapon('assassin', o.weaponRarity, false);
      dagger.position.set(0, -42, 2); dagger.rotation.x = 0.25; armL.add(dagger);
    }
    // head, face, hair / class headgear
    const head = new THREE.Group(); head.position.set(0, 96, 0); body.add(head);
    mesh(GEO.sphere, skin, 0, 4, 0, 27, 30, 27, head);
    for (const sx of [-1, 1])
      mesh(GEO.sphere, mat(0x1c1611, { rough: 0.5 }), sx * 5.6, 6, 12.6, 3.6, 4.4, 2.4, head, false);
    mesh(GEO.sphere, mat(0xd98a7a, { rough: 0.8 }), 0, -1.5, 13, 4.6, 3.4, 2.4, head, false);
    const hairCol = [0x2b1d12, 0x14100c, 0x4a2f1a, 0x6b4a2c][Math.floor(hash((o.seed || 2) * 11) * 4)];
    if (female) {
      box(mat(hairCol, { rough: 0.92 }), 0, -6, -11, 27, 52, 11, head);
      mesh(GEO.sphere, mat(hairCol, { rough: 0.92 }), 0, 13, -3, 29, 19, 29, head);
    } else if (!o.npc && o.cls !== 'warrior' && o.cls !== 'mage' && o.cls !== 'assassin') {
      mesh(GEO.sphere, mat(hairCol, { rough: 0.92 }), 0, 13, -3, 29, 18, 29, head);
    }
    if (o.npc) {
      mesh(GEO.cyl, trim, 0, 17, 0, 34, 9, 34, head);
      mesh(GEO.cone, cloth, 0, 30, 0, 30, 24, 30, head);
    } else if (o.cls === 'warrior') {
      const helm = mesh(GEO.sphere, mat(0x9aa4b2, { metal: 0.85, rough: 0.3 }), 0, 11, -1, 31, 24, 31, head);
      helm.castShadow = true;
      box(mat(trimCol, { rough: 0.85 }), 0, 27, -2, 7, 17, 34, head, false); // crest
      box(mat(0x9aa4b2, { metal: 0.85, rough: 0.3 }), 0, 2, 13.4, 5, 15, 3, head, false);
    } else if (o.cls === 'mage' || o.cls === 'shaman') {
      mesh(GEO.cyl, cloth, 0, 15, 0, 46, 5, 46, head);
      const hat = mesh(GEO.cone, cloth, 0, 42, 0, 31, 56, 31, head);
      hat.rotation.z = 0.14; hat.castShadow = true;
      mesh(GEO.sphere, mat(0xf2c14e, { emissive: 0xa87a00, ei: 0.7, metal: 0.7, rough: 0.3 }),
        8, 66, 0, 9, 9, 9, head, false);
      box(trim, 0, 19, 0, 33, 7, 33, head, false);
    } else if (o.cls === 'assassin') {
      const hood = mesh(GEO.cone, mat(0x23232e, { rough: 0.92 }), 0, 24, -3, 37, 48, 37, head);
      hood.castShadow = true;
      box(mat(0x23232e, { rough: 0.92 }), 0, -3, 11, 24, 13, 7, head, false); // mask
    } else if (o.cls === 'archer') {
      mesh(GEO.cyl, mat(0x2f6b33, { rough: 0.9 }), 0, 16, 0, 36, 8, 36, head);
      const feather = box(mat(0x57d977, { rough: 0.8 }), 13, 30, -4, 5, 30, 2.4, head, false);
      feather.rotation.z = -0.4;
      // quiver on the back
      const quiver = mesh(GEO.cyl, mat(0x6b4a2c, { rough: 0.9 }), -12, 70, -18, 15, 46, 15, body);
      quiver.rotation.z = 0.35;
      for (let i = 0; i < 3; i++)
        mesh(GEO.cyl, mat(0xd9c8a8, { rough: 0.8 }), -18 + i * 6, 96, -18, 2.4, 26, 2.4, body, false);
    }
    g.userData.parts = { body, head, armL, armR, legL, legR, weapon };
    return g;
  }
  function makeNpc(n, king) {
    const robeCols = { guide: 0x4a5a7a, blacksmith: 0x5a3a26, warehouse: 0x6b5a34,
      general: 0x2f6b4a, armor: 0x4a4a5e, potions: 0x6b3a6e, stable: 0x7a5a2c, fisher: 0x2a5a7a };
    const g = makeHumanoid({ cls: 'warrior', gender: 'male', kingdom: king.id,
      robe: robeCols[n.id] || 0x4a5a7a, npc: true, unarmed: true, seed: n.x });
    const mark = textSprite('!', { color: '#f2c14e', w: 52, size: 84 });
    mark.position.set(0, 152, 0); mark.visible = false; g.add(mark);
    g.userData.mark = mark;
    return g;
  }
  function makeHorse(horseId, kingdom) {
    const h = WORLD.HORSES.find(x => x.id === horseId) || WORLD.HORSES[0];
    const king = WORLD.KINGDOMS[kingdom || 'red'];
    const g = new THREE.Group();
    const coat = mat(new THREE.Color(h.color).getHex(), { rough: 0.82 });
    const dark = mat(0x2b2118, { rough: 0.95 });
    const body = mesh(GEO.sphere, coat, 0, 96, 0, 54, 58, 128, g);
    body.castShadow = true;
    mesh(GEO.sphere, coat, 0, 98, 52, 50, 54, 54, g);
    const neck = box(coat, 0, 128, 74, 30, 66, 36, g); neck.rotation.x = -0.62;
    const head = box(coat, 0, 152, 104, 26, 30, 58, g); head.rotation.x = 0.5;
    box(mat(0x3a2c1e, { rough: 0.9 }), 0, 140, 128, 20, 20, 22, g);
    for (const sx of [-1, 1]) {
      mesh(GEO.cone6, coat, sx * 10, 176, 84, 10, 24, 10, g, false);
      mesh(GEO.sphere, mat(0x14100c, { rough: 0.4 }), sx * 13.5, 158, 106, 5, 6, 4, g, false);
    }
    const mane = box(dark, 0, 140, 58, 10, 84, 30, g, false); mane.rotation.x = -0.62;
    const tail = mesh(GEO.cone, dark, 0, 92, -72, 22, 84, 22, g);
    tail.rotation.x = Math.PI - 0.35;
    const legs = [];
    for (const [lx, lz] of [[-19, 46], [19, 46], [-19, -46], [19, -46]]) {
      const leg = limb(g, lx, 82, lz, 15, 78, coat, dark, 16);
      legs.push(leg);
    }
    box(mat(new THREE.Color(king.color).getHex(), { rough: 0.85 }), 0, 122, -4, 58, 10, 66, g);
    box(mat(0x5a3d22, { rough: 0.85 }), 0, 132, -4, 42, 12, 48, g);
    if (horseId === 'war') {
      box(mat(0x555c68, { metal: 0.82, rough: 0.36 }), 0, 104, 56, 56, 48, 30, g);
      box(mat(0x555c68, { metal: 0.82, rough: 0.36 }), 0, 158, 100, 30, 26, 44, g);
    }
    if (horseId === 'golden') {
      const gl = glowSprite(0xffd76a, 240, 0.4); gl.position.y = 110; g.add(gl);
    }
    g.userData.parts = { legs, tail, head };
    return g;
  }
  function makeFlyingMount(id, kingdom) {
    const f = WORLD.FLYING_MOUNTS.find(x => x.id === id) || WORLD.FLYING_MOUNTS[0];
    const g = new THREE.Group();
    const col = new THREE.Color(f.color).getHex();
    const feather = mat(col, { rough: 0.85, flat: true });
    const accent = mat(id === 'phoenix' ? 0xffb52e : 0x2b2b3a, { rough: 0.8, flat: true });
    mesh(GEO.sphere, feather, 0, 0, 0, 46, 44, 104, g);
    const neck = mesh(GEO.cyl, feather, 0, 26, 56, 17, 62, 17, g); neck.rotation.x = -0.7;
    mesh(GEO.sphere, feather, 0, 52, 82, 25, 25, 25, g);
    const beak = mesh(GEO.cone6, mat(0xf2a63d, { rough: 0.6 }), 0, 50, 106, 11, 36, 11, g, false);
    beak.rotation.x = Math.PI / 2;
    if (id === 'phoenix') for (let i = 0; i < 3; i++) {
      const crest = box(accent, (i - 1) * 7, 74, 74, 5, 30, 3, g, false);
      crest.rotation.z = (i - 1) * 0.35; crest.rotation.x = -0.4;
    }
    const wings = [];
    for (const sx of [-1, 1]) {
      const wing = new THREE.Group(); wing.position.set(sx * 20, 16, 6); g.add(wing);
      for (let i = 0; i < 5; i++) {
        const seg = box(i > 2 ? accent : feather, sx * (34 + i * 34), 0, -i * 9,
          72, 5, 44 - i * 5, wing);
        seg.rotation.y = sx * i * 0.13;
      }
      wings.push(wing);
    }
    for (let i = 0; i < 5; i++) {
      const tail = box(accent, (i - 2) * 11, -2, -74, 13, 4, 66, g, false);
      tail.rotation.y = (i - 2) * 0.22;
    }
    box(mat(0x5a3d22, { rough: 0.85 }), 0, 26, -4, 40, 11, 46, g);
    g.userData.parts = { wings };
    return g;
  }
  function makePet(id) {
    const p = WORLD.PETS.find(x => x.id === id) || WORLD.PETS[0];
    const g = new THREE.Group();
    const col = new THREE.Color(p.color).getHex();
    const bodyM = mat(col, { rough: 0.8, flat: true });
    mesh(GEO.sphere, bodyM, 0, 0, 0, 24, 22, 34, g, false);
    mesh(GEO.sphere, bodyM, 0, 12, 20, 19, 18, 19, g, false);
    for (const sx of [-1, 1])
      mesh(GEO.sphere, mat(0x14100c, { rough: 0.4 }), sx * 5.5, 15, 28, 3.4, 4, 2.6, g, false);
    const wings = [];
    if (id === 'foxkit') {
      for (const sx of [-1, 1]) mesh(GEO.cone6, bodyM, sx * 8, 27, 16, 9, 18, 9, g, false);
      const tail = mesh(GEO.cone, mat(0xf2e8d2, { rough: 0.9, flat: true }), 0, 4, -30, 17, 44, 17, g, false);
      tail.rotation.x = Math.PI / 2.3;
      box(mat(0xf2e8d2, { rough: 0.9 }), 0, 6, 29, 12, 10, 10, g, false);
    } else {
      for (const sx of [-1, 1]) {
        const wing = new THREE.Group(); wing.position.set(sx * 11, 10, 0); g.add(wing);
        const w = box(bodyM, sx * 24, 0, -4, 48, 3.4, 26, wing, false);
        w.rotation.y = sx * 0.25;
        wings.push(wing);
      }
      if (id === 'tinydragon') {
        for (const sx of [-1, 1]) {
          const horn = mesh(GEO.cone6, mat(0xf2e8d2, { rough: 0.7 }), sx * 7, 27, 14, 6, 17, 6, g, false);
          horn.rotation.x = -0.5;
        }
        const tail = mesh(GEO.cone, bodyM, 0, -2, -34, 13, 46, 13, g, false);
        tail.rotation.x = Math.PI / 2.2;
      } else {
        const beak = mesh(GEO.cone6, mat(0xf2a63d, { rough: 0.6 }), 0, 11, 34, 8, 17, 8, g, false);
        beak.rotation.x = Math.PI / 2;
      }
    }
    const gl = glowSprite(col, 76, 0.45); g.add(gl);
    g.userData.parts = { wings };
    return g;
  }

  const MON_KIND = {
    dog: 'quad', wolf: 'quad', boar: 'boar', bear: 'bear', bandit: 'bandit', blackwolf: 'quad',
    eagle: 'bird', tiger: 'tiger', darkbandit: 'bandit', cavebat: 'bat', golem: 'golem',
    snowdog: 'quad', snowwolf: 'quad', icetusk: 'boar', polarbear: 'bear', frostbandit: 'bandit',
    whitewolf: 'quad', snowowl: 'bird', whitetiger: 'tiger', frostlord: 'bandit', icebat: 'bat', icegolem: 'golem',
    jackal: 'quad', scorpion: 'scorpion', warthog: 'boar', hyena: 'quad', desertbandit: 'bandit',
    blackscorpion: 'scorpion', falcon: 'bird', lion: 'lion', dunelord: 'bandit', vulture: 'bird', sandgolem: 'golem',
    cave_spider: 'spider', cave_wraith: 'wraith',
    red_cave_boss: 'boss', ice_cave_boss: 'boss', dune_cave_boss: 'boss',
  };
  function makeMonster(type) {
    const def = WORLD.MONSTERS[type] || WORLD.MONSTERS.dog;
    const kind = MON_KIND[type] || 'quad';
    const col = new THREE.Color(def.color).getHex();
    const bodyM = mat(col, { rough: 0.92, flat: true });
    const darkM = mat(new THREE.Color(def.color).multiplyScalar(0.62).getHex(), { rough: 0.95, flat: true });
    const g = new THREE.Group();
    const s = def.size / 18;
    g.scale.setScalar(s);
    const parts = { legs: [], wings: [] };
    const eyeM = mat(def.boss ? 0xff3b30 : 0xffd76a, { emissive: def.boss ? 0xff2010 : 0xa87a00, ei: 1.6, rough: 0.4 });
    if (kind === 'bandit') {
      const human = makeHumanoid({ cls: 'assassin', gender: 'male', kingdom: 'red',
        robe: col, unarmed: false, seed: type.length });
      human.scale.setScalar(1.04);
      g.add(human);
      parts.human = human.userData.parts;
      if (/lord|darkbandit/.test(type)) for (let i = 0; i < 5; i++) {
        const a = i / 5 * TAU;
        mesh(GEO.cone6, mat(0xf2c14e, { metal: 0.8, rough: 0.3 }),
          Math.cos(a) * 13, 128, Math.sin(a) * 13, 8, 20, 8, g, false);
      }
    } else if (kind === 'quad' || kind === 'boar' || kind === 'bear' || kind === 'tiger' || kind === 'lion') {
      const bulk = kind === 'bear' ? 1.32 : kind === 'boar' ? 1.16 : 1;
      const body = mesh(GEO.sphere, bodyM, 0, 52, 0, 50 * bulk, 48 * bulk, 96, g);
      body.castShadow = true;
      if (kind === 'bear') mesh(GEO.sphere, bodyM, 0, 74, 26, 44, 36, 44, g);
      if (kind === 'lion') {
        const mane = mesh(GEO.ico, mat(0x8a5a24, { rough: 1, flat: true }), 0, 66, 44, 74, 78, 54, g);
        mane.castShadow = true;
      }
      const head = new THREE.Group(); head.position.set(0, 64, 56); g.add(head); parts.head = head;
      mesh(GEO.sphere, bodyM, 0, 0, 0, 38 * bulk, 36 * bulk, 40, head);
      const snoutLen = kind === 'boar' ? 24 : 34;
      box(darkM, 0, -7, 24 + snoutLen / 4, 22, 19, snoutLen, head);
      mesh(GEO.sphere, mat(0x1c1611, { rough: 0.5 }), 0, -3, 26 + snoutLen / 2, 10, 9, 8, head, false);
      for (const sx of [-1, 1]) {
        mesh(GEO.sphere, eyeM, sx * 12, 7, 17, 5.4, 6.4, 4, head, false);
        if (kind === 'bear') mesh(GEO.sphere, darkM, sx * 15, 20, -4, 15, 15, 8, head, false);
        else {
          const ear = mesh(GEO.cone6, darkM, sx * 13, 24, -6, 13, 26, 9, head, false);
          ear.rotation.z = -sx * 0.24;
        }
        if (kind === 'boar') {
          const tusk = mesh(GEO.cone6, mat(0xf2e8d2, { rough: 0.6 }), sx * 14, -13, 34, 7, 30, 7, head, false);
          tusk.rotation.x = -0.7; tusk.rotation.z = sx * 0.35;
        }
        if (kind === 'tiger') for (let i = 0; i < 3; i++)
          box(darkM, sx * 24, 58 - i * 4, 22 - i * 30, 5, 34, 9, g, false).rotation.x = 0.2;
      }
      if (kind === 'boar') box(darkM, 0, 82, 8, 12, 22, 72, g, false);
      // extra upscale creature detail: layered fur ridge, chest, teeth, claws
      for (let i = 0; i < 7; i++) {
        const spike = mesh(GEO.cone6, darkM, 0, 76 + Math.sin(i / 6 * Math.PI) * 10, 34 - i * 13,
          13, 30, 13, g, false);
        spike.rotation.x = -0.35;
      }
      mesh(GEO.ico2, darkM, 0, 42, 42, 38 * bulk, 40 * bulk, 34, g, false);
      for (const sx of [-1, 1]) {
        const fang = mesh(GEO.cone6, mat(0xf2e8d2, { rough: 0.55 }), sx * 8, -20, 40, 5.5, 18, 5.5, head, false);
        fang.rotation.x = Math.PI;
        for (const lz of [34, -34]) for (let c = -1; c <= 1; c++) {
          const claw = mesh(GEO.cone6, mat(0xe9dcc2, { rough: 0.6 }),
            sx * 18 * bulk + c * 7, 4, lz + 12, 4.5, 15, 4.5, g, false);
          claw.rotation.x = Math.PI / 2.25;
        }
      }
      const tail = mesh(GEO.cone, darkM, 0, 62, -56, 15, 58, 15, g, false);
      tail.rotation.x = Math.PI - 0.55; parts.tail = tail;
      for (const [lx, lz] of [[-18, 34], [18, 34], [-18, -34], [18, -34]])
        parts.legs.push(limb(g, lx * bulk, 44, lz, 14 * bulk, 42, darkM, darkM, 15));
    } else if (kind === 'bird' || kind === 'bat' || kind === 'wraith') {
      const body = mesh(kind === 'wraith' ? GEO.cone : GEO.sphere, bodyM, 0, 0, 0,
        kind === 'wraith' ? 62 : 42, kind === 'wraith' ? 118 : 42, kind === 'wraith' ? 62 : 82, g);
      body.castShadow = true;
      if (kind === 'wraith') body.rotation.x = Math.PI;
      mesh(GEO.sphere, kind === 'wraith' ? mat(0xdfe8ee, { rough: 0.7 }) : bodyM,
        0, kind === 'wraith' ? 58 : 18, kind === 'wraith' ? 6 : 44, 30, 30, 30, g);
      for (const sx of [-1, 1])
        mesh(GEO.sphere, eyeM, sx * 8, kind === 'wraith' ? 62 : 24, kind === 'wraith' ? 20 : 58,
          5.4, 6.4, 4, g, false);
      if (kind === 'bird') {
        const beak = mesh(GEO.cone6, mat(0xf2a63d, { rough: 0.6 }), 0, 14, 68, 13, 34, 13, g, false);
        beak.rotation.x = Math.PI / 2;
        for (let i = 0; i < 4; i++) {
          const tail = box(darkM, (i - 1.5) * 11, -2, -56, 13, 4, 52, g, false);
          tail.rotation.y = (i - 1.5) * 0.2;
        }
      }
      for (const sx of [-1, 1]) {
        const wing = new THREE.Group(); wing.position.set(sx * 18, 14, 0); g.add(wing);
        const segs = kind === 'bird' ? 4 : 3;
        for (let i = 0; i < segs; i++) {
          const seg = box(i % 2 ? darkM : bodyM, sx * (36 + i * 40), 0, -i * 12,
            82, 4.5, kind === 'bird' ? 46 - i * 6 : 62 - i * 12, wing);
          seg.rotation.y = sx * i * 0.16;
        }
        if (kind === 'bird') for (let i = 0; i < 6; i++) {
          const feather = box(i % 2 ? darkM : bodyM, sx * (58 + i * 27), -3, -18 - i * 7,
            58, 3, 17, wing, false);
          feather.rotation.y = sx * (0.22 + i * 0.07);
        }
        parts.wings.push(wing);
      }
      if (kind === 'wraith') {
        const gl = glowSprite(0x9fe8ff, 190, 0.4); gl.position.y = 20; g.add(gl);
      }
    } else if (kind === 'scorpion') {
      mesh(GEO.sphere, bodyM, 0, 30, 0, 56, 34, 92, g);
      mesh(GEO.sphere, darkM, 0, 34, 48, 40, 28, 36, g);
      for (const sx of [-1, 1]) {
        mesh(GEO.sphere, eyeM, sx * 9, 44, 62, 5, 6, 4, g, false);
        const claw = mesh(GEO.sphere, bodyM, sx * 52, 30, 66, 34, 26, 44, g);
        claw.rotation.y = sx * 0.5;
        const pin = mesh(GEO.cone6, darkM, sx * 62, 32, 94, 15, 38, 15, g, false);
        pin.rotation.x = Math.PI / 2.2;
        for (let i = 0; i < 4; i++) {
          const leg = mesh(GEO.cyl, darkM, sx * 48, 18, 30 - i * 24, 7, 62, 7, g, false);
          leg.rotation.z = sx * 1.05; leg.rotation.y = (i - 1.5) * 0.3;
          parts.legs.push(leg);
        }
      }
      let px = 0, py = 40, pz = -46;
      for (let i = 0; i < 5; i++) {
        const a = i / 4 * Math.PI * 0.85;
        px = 0; py = 40 + Math.sin(a) * 66; pz = -46 - Math.cos(a) * 34 + i * 9;
        mesh(GEO.sphere, bodyM, px, py, pz, 25 - i * 2.4, 23 - i * 2.4, 25 - i * 2.4, g, false);
      }
      const sting = mesh(GEO.cone6, mat(0x2b2118, { rough: 0.6 }), 0, py + 22, pz + 16, 13, 40, 13, g, false);
      sting.rotation.x = 0.8;
    } else if (kind === 'spider') {
      mesh(GEO.sphere, bodyM, 0, 42, -26, 66, 56, 76, g);
      mesh(GEO.sphere, darkM, 0, 40, 30, 44, 38, 44, g);
      for (let i = 0; i < 4; i++)
        mesh(GEO.sphere, eyeM, (i - 1.5) * 11, 50, 50, 6, 7, 4.4, g, false);
      for (const sx of [-1, 1]) {
        const fang = mesh(GEO.cone6, mat(0xf2e8d2, { rough: 0.6 }), sx * 13, 26, 52, 8, 28, 8, g, false);
        fang.rotation.x = Math.PI - 0.4;
        for (let i = 0; i < 4; i++) {
          const leg = new THREE.Group(); leg.position.set(sx * 24, 46, 26 - i * 24); g.add(leg);
          const upper = mesh(GEO.cyl, darkM, sx * 34, 16, 0, 8, 76, 8, leg, false);
          upper.rotation.z = sx * 1.15;
          const lower = mesh(GEO.cyl, darkM, sx * 70, -16, 0, 6.4, 82, 6.4, leg, false);
          lower.rotation.z = sx * 0.32;
          leg.rotation.y = (i - 1.5) * 0.42;
          parts.legs.push(leg);
        }
      }
      mesh(GEO.ico, mat(0xb45cff, { emissive: 0xb45cff, ei: 0.9, rough: 0.4, flat: true }),
        0, 66, -34, 26, 20, 26, g, false);
    } else if (kind === 'golem' || kind === 'boss') {
      const rockM = mat(col, { rough: 1, flat: true });
      const torso = mesh(GEO.ico, rockM, 0, 108, 0, 118, 128, 92, g);
      torso.castShadow = true;
      mesh(GEO.ico, darkM, 0, 52, 0, 88, 66, 74, g);
      const head = mesh(GEO.ico, rockM, 0, 196, 6, 62, 56, 58, g);
      head.castShadow = true; parts.head = head;
      for (const sx of [-1, 1]) {
        mesh(GEO.sphere, eyeM, sx * 15, 202, 34, 9, 11, 6, g, false);
        const horn = mesh(GEO.cone6, darkM, sx * 36, 226, 0, 17, 58, 17, g, false);
        horn.rotation.z = -sx * 0.55;
        const arm = new THREE.Group(); arm.position.set(sx * 66, 152, 0); g.add(arm);
        mesh(GEO.ico, rockM, sx * 16, -44, 0, 52, 96, 52, arm);
        mesh(GEO.ico, darkM, sx * 24, -104, 0, 58, 52, 58, arm);
        parts.legs.push(arm); // arms swing like limbs
        mesh(GEO.ico, rockM, sx * 34, 26, 0, 52, 54, 60, g);
      }
      const coreCol = def.boss ? 0xff5a3d : 0x7ab8ff;
      const core = mesh(GEO.octa, mat(coreCol, { emissive: coreCol, ei: 2, rough: 0.2, flat: true }),
        0, 116, 50, 34, 48, 20, g, false);
      core.rotation.y = Math.PI / 4; parts.core = core;
      const gl = glowSprite(coreCol, 210, 0.55); gl.position.set(0, 116, 56); g.add(gl);
      if (def.boss) for (let i = 0; i < 5; i++) {
        const a = i / 5 * TAU;
        mesh(GEO.cone6, mat(0xf2c14e, { metal: 0.8, rough: 0.3 }),
          Math.cos(a) * 26, 240, 6 + Math.sin(a) * 26, 13, 36, 13, g, false);
      }
    }
    g.userData.parts = parts;
    g.userData.kind = kind;
    g.userData.baseScale = s;
    return g;
  }
  function makeStone() {
    const g = new THREE.Group();
    const rockM = mat(0x4a4460, { rough: 1, flat: true });
    for (let i = 0; i < 6; i++) {
      const a = i / 6 * TAU;
      const r = mesh(GEO.ico, rockM, Math.cos(a) * 44, 14, Math.sin(a) * 44, 44, 34, 44, g);
      r.rotation.y = a;
    }
    const cryM = mat(0x8a3dff, { emissive: 0x7a2be0, ei: 1.45, rough: 0.18, flat: true });
    const main = mesh(GEO.octa, cryM, 0, 88, 0, 62, 138, 62, g, false);
    main.rotation.y = Math.PI / 4;
    const shards = new THREE.Group(); shards.position.y = 88; g.add(shards);
    for (let i = 0; i < 5; i++) {
      const a = i / 5 * TAU;
      const sh = mesh(GEO.octa, cryM, Math.cos(a) * 62, Math.sin(i * 2.4) * 26, Math.sin(a) * 62,
        22, 46, 22, shards, false);
      sh.rotation.set(0.4, a, 0.3);
    }
    for (let i = 0; i < 9; i++) {
      const a = i / 9 * TAU;
      const shard = mesh(GEO.octa, cryM, Math.cos(a) * 76, 34 + (i % 3) * 17, Math.sin(a) * 76,
        17, 52 + (i % 3) * 16, 17, g, false);
      shard.rotation.set(Math.sin(a) * 0.42, a, Math.cos(a) * 0.42);
      const rune = mesh(GEO.ico2, mat(0xe6ccff, { emissive: 0xb45cff, ei: 1.8, rough: 0.25 }),
        Math.cos(a) * 96, 18, Math.sin(a) * 96, 10, 14, 10, g, false);
      rune.rotation.y = a;
    }
    const gl = glowSprite(0xb45cff, 360, 0.55); gl.position.y = 92; g.add(gl);
    const ring = new THREE.Mesh(GEO.ring, new THREE.MeshBasicMaterial({
      color: 0xb45cff, transparent: true, opacity: 0.4, depthWrite: false, side: THREE.DoubleSide }));
    ring.rotation.x = -Math.PI / 2; ring.position.y = 5; ring.scale.set(210, 210, 1); g.add(ring);
    g.userData.parts = { main, shards, gl, ring };
    return g;
  }
  function makeDrop(rarity) {
    const g = new THREE.Group();
    const col = rarity ? new THREE.Color((WORLD.RARITIES.find(r => r.id === rarity) || {}).color || '#ddd').getHex()
      : 0xffd76a;
    const beam = new THREE.Mesh(GEO.cyl, new THREE.MeshBasicMaterial({
      color: col, transparent: true, opacity: 0.3, depthWrite: false,
      blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
    beam.scale.set(26, 190, 26); beam.position.y = 95; g.add(beam);
    const gem = mesh(GEO.octa, mat(col, { emissive: col, ei: 1.3, rough: 0.25, flat: true }),
      0, 46, 0, 30, 44, 30, g, false);
    gem.rotation.y = Math.PI / 4;
    const gl = glowSprite(col, 150, 0.65); gl.position.y = 46; g.add(gl);
    g.userData.parts = { gem, beam, gl };
    return g;
  }

  // ---------- labels + damage numbers (DOM, projected) ----------
  const labelBox = document.createElement('div'); labelBox.id = 'labels3d';
  document.body.appendChild(labelBox);
  const comboEl = document.createElement('div'); comboEl.id = 'combo3d';
  document.body.appendChild(comboEl);
  const camHint = document.createElement('div'); camHint.id = 'camHint3d';
  camHint.textContent = '🎥 اسحب لتدوير الكاميرا · عجلة الفأرة/قرص للزوم · عصا يمين باليد للكاميرا';
  document.body.appendChild(camHint);
  const labelPool = [];
  for (let i = 0; i < 90; i++) {
    const el = document.createElement('div'); el.className = 'label3d'; el.style.display = 'none';
    labelBox.appendChild(el); labelPool.push({ el, key: '' });
  }
  const projV = new THREE.Vector3();
  function project(x, y, h) {
    projV.set(x, (h || 0) + gy(x, y), y).project(camera);
    if (projV.z > 1 || projV.z < -1) return null;
    return { x: (projV.x * 0.5 + 0.5) * innerWidth, y: (-projV.y * 0.5 + 0.5) * innerHeight,
      behind: projV.z > 1 };
  }
  api.project = project;
  const escHtml = s => String(s == null ? '' : s).replace(/[&<>"]/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  function renderLabels(items) {
    // items: {x,y,h,html,cls,dist} already distance-filtered/sorted
    for (let i = 0; i < labelPool.length; i++) {
      const slot = labelPool[i], it = items[i];
      if (!it) { slot.el.style.display = 'none'; slot.key = ''; continue; }
      const p = project(it.x, it.y, it.h);
      if (!p || p.x < -160 || p.x > innerWidth + 160 || p.y < -80 || p.y > innerHeight + 40) {
        slot.el.style.display = 'none'; continue;
      }
      slot.el.style.display = 'block';
      slot.el.style.transform = 'translate(' + p.x.toFixed(1) + 'px,' + p.y.toFixed(1) + 'px) translate(-50%,-100%)';
      const key = it.cls + '|' + it.html;
      if (slot.key !== key) { slot.key = key; slot.el.className = 'label3d ' + it.cls; slot.el.innerHTML = it.html; }
    }
  }
  const seenDmg = new WeakSet();
  const dmgEls = [];
  function updateDmgNums(now) {
    if (typeof dmgNums !== 'undefined') for (const d of dmgNums) {
      if (seenDmg.has(d)) continue; seenDmg.add(d);
      const el = document.createElement('div');
      el.className = 'dmg3d' + (d.crit ? ' crit' : '') + (d.pvp ? ' pvp' : '');
      el.textContent = (d.crit ? '💥 ' : '') + d.dmg;
      labelBox.appendChild(el);
      dmgEls.push({ el, x: d.x + (Math.random() - 0.5) * 36, y: d.y, born: now });
    }
    for (let i = dmgEls.length - 1; i >= 0; i--) {
      const d = dmgEls[i], k = (now - d.born) / 1050;
      if (k >= 1) { d.el.remove(); dmgEls.splice(i, 1); continue; }
      const p = project(d.x, d.y, 118 + k * 74);
      if (!p) { d.el.style.display = 'none'; continue; }
      d.el.style.display = 'block';
      const pop = k < 0.16 ? 0.7 + k / 0.16 * 0.45 : 1.15 - (k - 0.16) * 0.18;
      d.el.style.transform = 'translate(' + p.x.toFixed(1) + 'px,' + p.y.toFixed(1) +
        'px) translate(-50%,-100%) scale(' + pop.toFixed(2) + ')';
      d.el.style.opacity = String(1 - Math.max(0, k - 0.55) / 0.45);
    }
    if (typeof comboShow !== 'undefined' && comboShow && now - comboShow.born < 1100) {
      comboEl.textContent = '🔥 كومبو ×' + comboShow.combo +
        (comboShow.combo >= 4 ? ' ضربة ختامية!' : '');
      comboEl.style.opacity = '1';
    } else comboEl.style.opacity = '0';
  }

  // ---------- particles + transient effects ----------
  const PMAX = 2600;
  const pPos = new Float32Array(PMAX * 3), pCol = new Float32Array(PMAX * 3);
  const particles3d = [];
  const pGeo = new THREE.BufferGeometry();
  pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
  pGeo.setAttribute('color', new THREE.BufferAttribute(pCol, 3));
  const pPoints = new THREE.Points(pGeo, new THREE.PointsMaterial({
    size: 9, map: glowTex(), alphaTest: 0.02, vertexColors: true, transparent: true, opacity: 0.95,
    depthWrite: false, blending: THREE.AdditiveBlending }));
  pPoints.frustumCulled = false; scene.add(pPoints);
  const tmpColor = new THREE.Color();
  function burst(x, y, z, color, n, speed, up, grav, life) {
    tmpColor.set(color);
    const floor = gy(x, y);
    const count = Math.round(n * (quality() === 'low' ? 0.45 : quality() === 'medium' ? 0.7 : 1));
    for (let i = 0; i < count; i++) {
      if (particles3d.length >= PMAX) particles3d.shift();
      const a = Math.random() * TAU, r = (0.25 + Math.random() * 0.95) * (speed || 150);
      particles3d.push({ x, y: z + floor, z: y, floor, // stored as world x, height, world y
        vx: Math.cos(a) * r, vy: (up == null ? 130 : up) * (0.35 + Math.random()),
        vz: Math.sin(a) * r, grav: grav == null ? 340 : grav,
        born: performance.now(), life: (life || 620) * (0.6 + Math.random() * 0.8),
        r: tmpColor.r, g: tmpColor.g, b: tmpColor.b });
    }
  }
  function updateParticles(now, dt) {
    let n = 0;
    for (let i = particles3d.length - 1; i >= 0; i--) {
      const p = particles3d[i], k = (now - p.born) / p.life;
      if (k >= 1) { particles3d.splice(i, 1); continue; }
      p.vy -= p.grav * dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      if (p.y < p.floor + 3) { p.y = p.floor + 3; p.vy *= -0.35; }
      const fade = 1 - k;
      pPos[n * 3] = p.x; pPos[n * 3 + 1] = p.y; pPos[n * 3 + 2] = p.z;
      pCol[n * 3] = p.r * fade; pCol[n * 3 + 1] = p.g * fade; pCol[n * 3 + 2] = p.b * fade;
      n++;
    }
    pGeo.setDrawRange(0, n);
    pGeo.attributes.position.needsUpdate = true;
    pGeo.attributes.color.needsUpdate = true;
  }
  const effects = [];
  function addEffect(obj, dur, update) {
    obj.userData.born = performance.now(); obj.userData.dur = dur;
    const holder = new THREE.Group(); // effects animate from y = 0, the holder puts that on the ground
    holder.position.y = gy(obj.position.x, obj.position.z);
    holder.add(obj); scene.add(holder); effects.push({ obj, update });
    return obj;
  }
  function ringFx(x, y, color, r0, r1, dur, opacity) {
    const m = new THREE.Mesh(GEO.ring, new THREE.MeshBasicMaterial({
      color, transparent: true, opacity: opacity || 0.85, depthWrite: false,
      side: THREE.DoubleSide, blending: THREE.AdditiveBlending }));
    m.rotation.x = -Math.PI / 2; m.position.set(x, 7, y);
    return addEffect(m, dur || 520, (o, k) => {
      const r = lerp(r0, r1, 1 - Math.pow(1 - k, 2.2)) * 2.38;
      o.scale.set(r, r, 1);
      o.material.opacity = (opacity || 0.85) * (1 - k);
    });
  }
  function pillarFx(x, y, color, r, h, dur) {
    const m = new THREE.Mesh(GEO.cyl, new THREE.MeshBasicMaterial({
      color, transparent: true, opacity: 0.4, depthWrite: false,
      blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
    m.position.set(x, h / 2, y); m.scale.set(r * 2, h, r * 2);
    return addEffect(m, dur || 750, (o, k) => {
      o.material.opacity = 0.42 * Math.sin(Math.min(1, k) * Math.PI);
      o.rotation.y += 0.06;
    });
  }
  function updateEffects(now) {
    for (let i = effects.length - 1; i >= 0; i--) {
      const e = effects[i], k = (now - e.obj.userData.born) / e.obj.userData.dur;
      if (k >= 1) {
        scene.remove(e.obj.parent); disposeGroup(e.obj); effects.splice(i, 1); continue;
      }
      e.update(e.obj, k);
    }
  }
  const seenFx = new WeakSet();
  function handleFx(m, now) {
    const x = m.x, y = m.y;
    if (m.kind === 'attack') {
      const rec = players3d.get(m.from);
      if (rec) { rec.attackAt = now; rec.combo = m.combo || 1; rec.unarmedFx = !!m.unarmed;
        rec.faceTo = { x, y }; }
      burst(x, y, 62, m.unarmed ? 0xffd76a : 0xfff3b0, m.combo >= 4 ? 20 : 9, 170, 90, 260, 420);
    } else if (m.kind === 'dmg') {
      const rec = monsters3d.get(m.id) || players3d.get(m.id) || stones3d.get(m.id);
      if (rec) rec.hitAt = now;
      burst(x, y + 40, 78, m.crit ? 0xffb52e : m.pvp ? 0xff8a8a : 0xffe9a8,
        m.crit ? 26 : 11, m.crit ? 240 : 155, 150, 380, 560);
      if (m.crit && typeof shakeMag !== 'undefined') shakeMag = Math.max(shakeMag, 4);
    } else if (m.kind === 'monsterhit') {
      const rec = monsters3d.get(m.id);
      if (rec) { rec.attackAt = now; rec.faceTo = { x, y }; }
    } else if (m.kind === 'skill') {
      const col = m.color || '#ffd76a', r = m.r || 130;
      if (m.skill === 'meteor') {
        const ball = new THREE.Mesh(GEO.sphere, mat(0xff7a2a,
          { emissive: 0xff5a00, ei: 2.6, rough: 0.4, flat: true }));
        ball.scale.set(58, 58, 58);
        const gl = glowSprite(0xff8a3d, 260, 0.85); ball.add(gl);
        ball.position.set(x - 260, 560, y - 200);
        addEffect(ball, 480, (o, k) => {
          o.position.set(lerp(x - 260, x, k), lerp(560, 36, k * k), lerp(y - 200, y, k));
          burst(o.position.x, o.position.z, o.position.y, 0xff8a3d, 3, 60, 20, 60, 480);
          if (k > 0.96 && !o.userData.boomed) { o.userData.boomed = true;
            burst(x, y, 50, 0xff7a2a, 64, 330, 260, 420, 820);
            ringFx(x, y, 0xff8a3d, 30, r * 1.25, 640, 0.9);
            if (typeof shakeMag !== 'undefined') shakeMag = Math.max(shakeMag, 9); }
        });
      } else if (m.skill === 'freeze') {
        ringFx(x, y, 0x9fe8ff, 24, r * 1.15, 700, 0.8);
        const spikes = new THREE.Group(); spikes.position.set(x, 0, y);
        for (let i = 0; i < 14; i++) {
          const a = i / 14 * TAU, rr2 = r * (0.35 + hash(i * 7) * 0.6);
          const sp = mesh(GEO.cone6, mat(0xbfeaff, { emissive: 0x5ab8e0, ei: 0.8, rough: 0.2, flat: true, alpha: 0.92 }),
            Math.cos(a) * rr2, 34, Math.sin(a) * rr2, 26, 92 + hash(i) * 70, 26, spikes, false);
          sp.rotation.set((hash(i * 3) - 0.5) * 0.5, a, (hash(i * 5) - 0.5) * 0.5);
        }
        addEffect(spikes, 900, (o, k) => { o.scale.y = k < 0.18 ? k / 0.18 : 1;
          o.position.y = k > 0.8 ? -(k - 0.8) / 0.2 * 60 : 0; });
        burst(x, y, 70, 0x9fe8ff, 36, 220, 190, 300, 700);
      } else if (m.skill === 'chain') {
        for (let b = 0; b < 4; b++) {
          const bx = x + (hash(b * 13) - 0.5) * r * 1.3, by = y + (hash(b * 17) - 0.5) * r * 1.3;
          const pts = []; let px = bx, pz = by;
          for (let i = 0; i <= 7; i++) {
            pts.push(new THREE.Vector3(px, 520 - i * 72, pz));
            px += (hash(b * 31 + i * 7) - 0.5) * 74; pz += (hash(b * 37 + i * 11) - 0.5) * 74;
          }
          const bolt = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts),
            new THREE.LineBasicMaterial({ color: 0xd9c2ff, transparent: true, opacity: 0.95,
              blending: THREE.AdditiveBlending }));
          addEffect(bolt, 340, (o, k) => { o.material.opacity = 0.95 * (1 - k); });
          burst(bx, by, 60, 0xc9a7ff, 16, 200, 170, 360, 520);
        }
        ringFx(x, y, 0xc9a7ff, 30, r * 1.1, 560, 0.75);
      } else if (m.skill === 'arrowrain') {
        const arrows = new THREE.Group(); arrows.position.set(x, 0, y);
        for (let i = 0; i < 42; i++) {
          const a = hash(i * 7) * TAU, rr2 = Math.sqrt(hash(i * 13)) * r;
          const ar = mesh(GEO.cyl, mat(0xd9c8a8, { rough: 0.8 }),
            Math.cos(a) * rr2, 380 + hash(i * 3) * 190, Math.sin(a) * rr2, 3.4, 66, 3.4, arrows, false);
          ar.rotation.z = 0.16;
        }
        addEffect(arrows, 620, (o, k) => { o.position.y = -430 * k * k; o.visible = k < 0.92; });
        ringFx(x, y, 0xb8e986, 30, r * 1.05, 620, 0.6);
      } else if (m.skill === 'poison') {
        ringFx(x, y, 0x7dd957, 26, r * 1.1, 900, 0.65);
        for (let i = 0; i < 7; i++)
          burst(x + (hash(i * 7) - 0.5) * r, y + (hash(i * 11) - 0.5) * r, 46,
            0x7dd957, 12, 80, 120, -40, 1100);
      } else if (m.skill === 'spin' || m.skill === 'slam') {
        ringFx(x, y, col, 26, (m.skill === 'slam' ? r * 1.3 : r * 1.1), 560, 0.9);
        burst(x, y, 56, col, m.skill === 'slam' ? 52 : 34, 300, 230, 430, 700);
        if (m.skill === 'slam') {
          const spikes = new THREE.Group(); spikes.position.set(x, 0, y);
          for (let i = 0; i < 10; i++) {
            const a = i / 10 * TAU;
            const sp = mesh(GEO.cone6, mat(0x8a7a5c, { rough: 1, flat: true }),
              Math.cos(a) * r * 0.72, 30, Math.sin(a) * r * 0.72, 34, 84, 34, spikes, false);
            sp.rotation.set(Math.sin(a) * 0.5, a, -Math.cos(a) * 0.5);
          }
          addEffect(spikes, 760, (o, k) => { o.scale.y = k < 0.16 ? k / 0.16 : 1;
            o.position.y = k > 0.78 ? -(k - 0.78) / 0.22 * 70 : 0; });
        }
      } else if (m.skill === 'firearrow' || m.skill === 'backstab' || m.skill === 'trap') {
        burst(x, y, 66, col, 34, 240, 180, 360, 640);
        ringFx(x, y, col, 18, Math.max(70, r * 0.8), 520, 0.8);
        if (m.skill === 'trap') {
          const spikes = new THREE.Group(); spikes.position.set(x, 0, y);
          for (let i = 0; i < 9; i++) {
            const a = i / 9 * TAU;
            mesh(GEO.cone6, mat(0x9aa4b2, { metal: 0.8, rough: 0.35 }),
              Math.cos(a) * 62, 30, Math.sin(a) * 62, 17, 72, 17, spikes, false);
          }
          addEffect(spikes, 900, (o, k) => { o.scale.y = k < 0.15 ? k / 0.15 : 1;
            o.position.y = k > 0.8 ? -(k - 0.8) / 0.2 * 62 : 0; });
        }
      } else {
        ringFx(x, y, col, 24, Math.max(90, r), 580, 0.8);
        burst(x, y, 66, col, 32, 230, 190, 340, 640);
      }
    } else if (m.kind === 'buff') {
      ringFx(x, y, m.color || 0x7dffb0, 20, m.r ? m.r * 0.8 : 110, 760, 0.7);
      burst(x, y, 30, m.color || 0x7dffb0, 30, 90, 230, -60, 900);
    } else if (m.kind === 'levelup') {
      pillarFx(x, y, 0xffd76a, 64, 330, 1100);
      burst(x, y, 60, 0xffd76a, 56, 190, 330, 240, 1050);
      ringFx(x, y, 0xffd76a, 24, 170, 800, 0.9);
    } else if (m.kind === 'blink' || m.kind === 'dash') {
      if (m.fromX != null) for (let i = 0; i <= 8; i++)
        burst(lerp(m.fromX, x, i / 8), lerp(m.fromY, y, i / 8), 52, 0xffd76a, 7, 70, 70, 120, 520);
      burst(x, y, 56, 0xcfe6ff, 30, 190, 160, 260, 620);
      ringFx(x, y, 0xcfe6ff, 16, 105, 520, 0.8);
    } else if (m.kind === 'bosswarn') {
      const disc = new THREE.Mesh(GEO.circle, new THREE.MeshBasicMaterial({
        color: 0xff3b30, transparent: true, opacity: 0.34, depthWrite: false,
        side: THREE.DoubleSide }));
      disc.rotation.x = -Math.PI / 2; disc.position.set(x, 6, y);
      disc.scale.set((m.r || 200) * 2, (m.r || 200) * 2, 1);
      addEffect(disc, 1300, (o, k) => {
        o.material.opacity = 0.24 + Math.abs(Math.sin(k * 16)) * 0.3;
        const s = (m.r || 200) * 2 * (0.92 + k * 0.08); o.scale.set(s, s, 1);
      });
      ringFx(x, y, 0xff3b30, (m.r || 200) * 0.9, m.r || 200, 1300, 0.95);
    } else if (m.kind === 'bossblast') {
      burst(x, y, 60, 0xff6a2a, 80, 400, 320, 460, 900);
      ringFx(x, y, 0xff6a2a, 40, (m.r || 200) * 1.3, 720, 0.95);
      pillarFx(x, y, 0xff8a3d, 90, 300, 620);
    } else if (m.kind === 'bossphase' || m.kind === 'stonewave' || m.kind === 'death') {
      burst(x, y, 80, m.kind === 'stonewave' ? 0xb45cff : 0xffb52e, 52, 300, 280, 400, 850);
      ringFx(x, y, m.kind === 'stonewave' ? 0xb45cff : 0xffb52e, 30, 230, 700, 0.9);
    } else if (m.kind === 'block') {
      burst(x, y, 76, 0x7ab8ff, 18, 170, 120, 300, 520);
      ringFx(x, y, 0x7ab8ff, 14, 74, 460, 0.85);
    }
  }

  // ---------- entity sync + animation ----------
  const players3d = new Map(), monsters3d = new Map(), stones3d = new Map(), drops3d = new Map();
  const entityGroup = new THREE.Group(); scene.add(entityGroup);
  const targetRing = new THREE.Mesh(new THREE.TorusGeometry(46, 3.6, 8, 40),
    mat(0xffd76a, { emissive: 0xa87a00, ei: 1.1, metal: 0.5, rough: 0.35 }));
  targetRing.rotation.x = Math.PI / 2; targetRing.visible = false; scene.add(targetRing);
  function newRec(group, x, y) {
    entityGroup.add(group);
    return { group, x, z: y, face: 0, phase: Math.random() * TAU, moving: 0,
      attackAt: 0, combo: 1, hitAt: 0, castAt: 0, faceTo: null, sig: '' };
  }
  function dropRec(map, id) {
    const rec = map.get(id); if (!rec) return;
    entityGroup.remove(rec.group); disposeGroup(rec.group); map.delete(id);
  }
  function clearEntities() {
    for (const map of [players3d, monsters3d, stones3d, drops3d])
      for (const id of [...map.keys()]) dropRec(map, id);
  }
  function playerSig(p) {
    return [p.class, p.gender, p.kingdom, p.unarmed ? 1 : 0, p.weaponRarity, p.armorRarity,
      p.mounted, p.flyingMount, p.pet].join('|');
  }
  function buildPlayer(p) {
    const g = new THREE.Group();
    let humanY = 0, mountParts = null;
    if (p.flyingMount) {
      const bird = makeFlyingMount(p.flyingMount, p.kingdom);
      bird.position.y = 128; g.add(bird); mountParts = bird.userData.parts;
      humanY = 158;
    } else if (p.mounted) {
      const horse = makeHorse(p.mounted, p.kingdom);
      g.add(horse); mountParts = horse.userData.parts;
      humanY = 124;
    }
    const human = makeHumanoid({ cls: p.class, gender: p.gender, kingdom: p.kingdom,
      weaponRarity: p.weaponRarity, armorRarity: p.armorRarity, unarmed: p.unarmed,
      seed: p.name ? p.name.length : 3 });
    human.position.y = humanY;
    if (p.mounted || p.flyingMount) {
      human.userData.parts.legL.rotation.z = 0.52;
      human.userData.parts.legR.rotation.z = -0.52;
      human.userData.parts.legL.rotation.x = -0.5;
      human.userData.parts.legR.rotation.x = -0.5;
    }
    g.add(human);
    let pet = null;
    if (p.pet) { pet = makePet(p.pet); g.add(pet); }
    const flash = glowSprite(0xffffff, 150, 0); flash.position.y = 70 + humanY; g.add(flash);
    g.userData = { human: human.userData.parts, humanGroup: human, humanY, mountParts, pet, flash };
    return g;
  }
  function animateHumanoid(parts, rec, now, dt, mounted) {
    const swing = Math.sin(rec.phase) * 0.72 * rec.moving;
    const bob = Math.abs(Math.sin(rec.phase)) * 5.5 * rec.moving;
    parts.body.position.y = bob;
    if (!mounted) {
      parts.legL.rotation.x = swing;
      parts.legR.rotation.x = -swing;
    }
    parts.armL.rotation.x = -swing * 0.85;
    parts.armR.rotation.x = swing * 0.85;
    parts.armL.rotation.z = 0.1; parts.armR.rotation.z = -0.1;
    parts.body.rotation.x = rec.moving * 0.09;
    parts.body.rotation.y = 0;
    // attack / boxing animation
    const atk = (now - rec.attackAt) / 400;
    if (rec.attackAt && atk < 1) {
      const k = Math.sin(Math.min(1, atk) * Math.PI);
      if (rec.unarmedFx && rec.combo >= 4) { // kick finisher
        parts.legR.rotation.x = -1.85 * k;
        parts.body.rotation.x = -0.24 * k;
        parts.armL.rotation.x = -0.9 * k; parts.armR.rotation.x = 0.7 * k;
      } else if (rec.unarmedFx) { // alternating punches
        const arm = rec.combo % 2 ? parts.armR : parts.armL;
        arm.rotation.x = -1.62 * k;
        parts.body.rotation.y = (rec.combo % 2 ? -0.42 : 0.42) * k;
      } else if (rec.combo >= 4) { // spinning finisher
        parts.body.rotation.y = atk * TAU;
        parts.armR.rotation.z = -1.5; parts.armL.rotation.z = 1.5;
      } else {
        parts.armR.rotation.x = -2.25 * k + 0.4 * (1 - k);
        parts.body.rotation.y = -0.38 * k;
      }
    }
    const cast = (now - rec.castAt) / 560;
    if (rec.castAt && cast < 1) {
      const k = Math.sin(Math.min(1, cast) * Math.PI);
      parts.armR.rotation.x = -2.7 * k;
      parts.armL.rotation.x = -2.2 * k;
      parts.body.position.y += k * 7;
    }
  }
  function syncEntities(now, dt) {
    const labelItems = [];
    const namesOn = settings().names !== false;
    const labelDist = Q().labels;
    const mePos = (typeof me !== 'undefined' && me) ? me : null;
    const distToMe = (x, y) => mePos ? Math.hypot(x - mePos.x, y - mePos.y) : 0;
    const hpHtml = (name, sub, hp, maxHp) => escHtml(name) +
      (sub ? '<span class="sub3d">' + escHtml(sub) + '</span>' : '') +
      (hp != null ? '<span class="hp3d"><i style="width:' +
        clamp(100 * hp / Math.max(1, maxHp), 0, 100).toFixed(0) + '%"></i></span>' : '');
    if (!state || !mePos) { renderLabels(labelItems); targetRing.visible = false; return; }
    const map = WORLD.MAPS[mePos.map];

    // players
    const seenP = new Set();
    for (const p of state.players) {
      seenP.add(p.id);
      let rec = players3d.get(p.id);
      const sig = playerSig(p);
      if (!rec || rec.sig !== sig) {
        const keep = rec ? { x: rec.x, z: rec.z, face: rec.face } : null;
        if (rec) dropRec(players3d, p.id);
        rec = newRec(buildPlayer(p), p.x, p.y);
        if (keep) { rec.x = keep.x; rec.z = keep.z; rec.face = keep.face; }
        rec.sig = sig; players3d.set(p.id, rec);
      }
      const isMe = p.id === mePos.id;
      const tx = isMe ? mePos.x : p.x, ty = isMe ? mePos.y : p.y;
      const dx = tx - rec.x, dy = ty - rec.z, dist = Math.hypot(dx, dy);
      if (dist > 520) { rec.x = tx; rec.z = ty; }
      else { const f = 1 - Math.exp(-dt * (isMe ? 16 : 10)); rec.x += dx * f; rec.z += dy * f; }
      const speed = dist / Math.max(dt, 0.001);
      rec.moving = lerp(rec.moving, clamp(speed / 230, 0, 1), 0.16);
      if (isMe && typeof lastDir !== 'undefined' && rec.moving > 0.08)
        rec.face = Math.atan2(lastDir.x, lastDir.y);
      else if (rec.faceTo && now - rec.attackAt < 500)
        rec.face = Math.atan2(rec.faceTo.x - rec.x, rec.faceTo.y - rec.z);
      else if (dist > 2.4) rec.face = Math.atan2(dx, dy);
      rec.phase += dt * (3 + rec.moving * 8.5);
      const u = rec.group.userData;
      rec.group.position.set(rec.x, gy(rec.x, rec.z), rec.z);
      rec.group.rotation.y = rec.face;
      rec.group.visible = distToMe(p.x, p.y) < (map.scaled ? 4600 : 2100);
      if (p.dead) { u.humanGroup.rotation.x = -Math.PI / 2.15; u.humanGroup.position.y = u.humanY + 16; }
      else { u.humanGroup.rotation.x = 0; u.humanGroup.position.y = u.humanY; }
      animateHumanoid(u.human, rec, now, dt, !!(p.mounted || p.flyingMount));
      if (u.mountParts && u.mountParts.legs)
        u.mountParts.legs.forEach((leg, i) => {
          leg.rotation.x = Math.sin(rec.phase * 1.35 + (i % 2) * Math.PI + (i > 1 ? 0.5 : 0)) *
            0.62 * Math.max(rec.moving, 0.06);
        });
      if (u.mountParts && u.mountParts.wings)
        u.mountParts.wings.forEach((w, i) => {
          w.rotation.z = (i ? -1 : 1) * (0.14 + Math.sin(now / 190) * 0.5);
        });
      if (u.pet) {
        const a = now / 1400 + rec.phase * 0.2;
        u.pet.position.set(Math.cos(a) * 52, 128 + u.humanY + Math.sin(now / 320) * 9, Math.sin(a) * 52);
        u.pet.rotation.y = -a;
        const pw = u.pet.userData.parts.wings || [];
        pw.forEach((w, i) => { w.rotation.z = (i ? -1 : 1) * Math.sin(now / 90) * 0.75; });
      }
      const hitK = rec.hitAt ? 1 - (now - rec.hitAt) / 260 : 0;
      u.flash.material.opacity = hitK > 0 ? hitK * 0.55 : 0;
      if (!!p.stealth !== !!rec.stealthApplied) {
        rec.stealthApplied = !!p.stealth;
        rec.group.traverse(o => { if (o.isMesh && o.material) {
          if (!o.userData.stealthClone) { o.material = o.material.clone(); o.userData.stealthClone = true; }
          o.material.transparent = true;
          o.material.opacity = p.stealth ? 0.34 : 1;
        } });
      }
      const d = distToMe(p.x, p.y);
      if ((namesOn || isMe) && d < labelDist)
        labelItems.push({ x: rec.x, y: rec.z, h: 138 + u.humanY, dist: d,
          cls: (isMe ? 'self3d' : 'player3d') + (target === p.id ? ' target3d' : ''),
          html: hpHtml((p.dead ? '💀 ' : '') + p.name + ' · ' + p.level,
            p.title || '', isMe ? null : p.hp, p.maxHp) });
    }
    for (const id of [...players3d.keys()]) if (!seenP.has(id)) dropRec(players3d, id);

    // monsters
    const seenM = new Set();
    for (const m of state.monsters) {
      seenM.add(m.id);
      let rec = monsters3d.get(m.id);
      if (!rec) { rec = newRec(makeMonster(m.type), m.x, m.y); monsters3d.set(m.id, rec); }
      const dx = m.x - rec.x, dy = m.y - rec.z, dist = Math.hypot(dx, dy);
      if (dist > 520) { rec.x = m.x; rec.z = m.y; }
      else { const f = 1 - Math.exp(-dt * 9); rec.x += dx * f; rec.z += dy * f; }
      rec.moving = lerp(rec.moving, clamp(dist / Math.max(dt, 0.001) / 190, 0, 1), 0.16);
      if (rec.faceTo && now - rec.attackAt < 520)
        rec.face = Math.atan2(rec.faceTo.x - rec.x, rec.faceTo.y - rec.z);
      else if (dist > 2.4) rec.face = Math.atan2(dx, dy);
      else if (m.aggro) rec.face = Math.atan2(mePos.x - rec.x, mePos.y - rec.z);
      rec.phase += dt * (3.4 + rec.moving * 8);
      const parts = rec.group.userData.parts || {};
      const flying = !!m.flying;
      const hover = flying ? 104 + Math.sin(now / 300 + rec.phase) * 13 : 0;
      let lunge = 0;
      const atk = (now - rec.attackAt) / 460;
      if (rec.attackAt && atk < 1) lunge = Math.sin(atk * Math.PI) * 30;
      rec.group.position.set(rec.x + Math.sin(rec.face) * lunge, hover + gy(rec.x, rec.z), rec.z + Math.cos(rec.face) * lunge);
      rec.group.rotation.y = rec.face;
      const d = distToMe(m.x, m.y);
      rec.group.visible = d < (map.scaled ? { low: 2200, medium: 3100 }[quality()] || 3900 : 1850);
      const swing = Math.sin(rec.phase) * 0.66 * Math.max(rec.moving, m.aggro ? 0.35 : 0.05);
      (parts.legs || []).forEach((leg, i) => {
        if (leg.isGroup) leg.rotation.x = (i % 2 ? swing : -swing) * (parts.human ? 1 : 0.9);
        else leg.rotation.x = Math.sin(rec.phase + i * 1.7) * 0.3 * rec.moving;
      });
      (parts.wings || []).forEach((w, i) => {
        w.rotation.z = (i ? -1 : 1) * (0.1 + Math.sin(now / (flying ? 130 : 300) + rec.phase) * (flying ? 0.62 : 0.2));
      });
      if (parts.human) animateHumanoid(parts.human, rec, now, dt, false);
      if (parts.tail) parts.tail.rotation.y = Math.sin(now / 260 + rec.phase) * 0.4;
      if (parts.core) { parts.core.rotation.y += dt * 2.4;
        const pulse = 1 + Math.sin(now / 240) * 0.16; parts.core.scale.set(34 * pulse, 48 * pulse, 20); }
      const hitK = rec.hitAt ? 1 - (now - rec.hitAt) / 240 : 0;
      const base = rec.group.userData.baseScale || 1;
      rec.group.scale.setScalar(base * (hitK > 0 ? 1 + hitK * 0.07 : 1));
      if (namesOn && d < labelDist) {
        const def = WORLD.MONSTERS[m.type];
        labelItems.push({ x: rec.x, y: rec.z,
          h: (def.boss ? 300 : flying ? 210 : 128) * (def.size / 18) + hover, dist: d,
          cls: target === m.id ? 'target3d' : '',
          html: hpHtml((m.aggro ? '❗' : '') + (m.boss ? '👑 ' : '') + def.ar + ' · ' + m.lvl +
            (m.phase ? ' مرحلة ' + (m.phase + 1) : ''), '', m.hp, m.maxHp) });
      }
    }
    for (const id of [...monsters3d.keys()]) if (!seenM.has(id)) dropRec(monsters3d, id);

    // glowing stones
    const seenS = new Set();
    for (const s of state.stones) {
      seenS.add(s.id);
      let rec = stones3d.get(s.id);
      if (!rec) { rec = newRec(makeStone(), s.x, s.y); stones3d.set(s.id, rec); }
      rec.group.position.set(s.x, gy(s.x, s.y) + Math.sin(now / 620 + s.x) * 3, s.y);
      const parts = rec.group.userData.parts;
      parts.main.rotation.y += dt * 0.7;
      parts.shards.rotation.y -= dt * 1.5;
      parts.shards.position.y = 88 + Math.sin(now / 480 + s.y) * 9;
      parts.gl.material.opacity = 0.5 + Math.sin(now / 330 + s.x) * 0.18;
      const hitK = rec.hitAt ? 1 - (now - rec.hitAt) / 240 : 0;
      rec.group.scale.setScalar(hitK > 0 ? 1 + hitK * 0.08 : 1);
      const d = distToMe(s.x, s.y);
      rec.group.visible = d < (map.scaled ? 5200 : 1900);
      if (namesOn && d < labelDist)
        labelItems.push({ x: s.x, y: s.y, h: 196, dist: d,
          cls: target === s.id ? 'target3d' : '',
          html: hpHtml('💎 حجر متوهج · ' + s.lvl, '', s.hp, s.maxHp) });
    }
    for (const id of [...stones3d.keys()]) if (!seenS.has(id)) {
      const rec = stones3d.get(id);
      burst(rec.x, rec.z, 90, 0xb45cff, 46, 280, 300, 420, 900);
      dropRec(stones3d, id);
    }

    // drops
    const seenD = new Set();
    for (const dr of state.drops) {
      seenD.add(dr.id);
      let rec = drops3d.get(dr.id);
      if (!rec) { rec = newRec(makeDrop(dr.rarity), dr.x, dr.y); drops3d.set(dr.id, rec); }
      rec.group.position.set(dr.x, gy(dr.x, dr.y) + Math.sin(now / 420 + dr.x) * 6, dr.y);
      rec.group.userData.parts.gem.rotation.y += dt * 2.6;
      const d = distToMe(dr.x, dr.y);
      rec.group.visible = d < 1500;
      if (namesOn && d < labelDist * 0.8) {
        const col = dr.rarity ? (WORLD.RARITIES.find(r => r.id === dr.rarity) || {}).color : '#ffd76a';
        labelItems.push({ x: dr.x, y: dr.y, h: 118, dist: d, cls: 'drop3d',
          html: '<span style="color:' + col + '">✦ ' + escHtml(dr.ar) + '</span>' });
      }
    }
    for (const id of [...drops3d.keys()]) if (!seenD.has(id)) dropRec(drops3d, id);

    // NPC labels + quest marks
    if (anim) for (const ref of anim.npcRefs) {
      const n = ref.data, d = distToMe(n.x, n.y);
      const q = mePos.quest && mePos.quest.current;
      const questNpc = q && ((q.id === 'talk_guide' && n.id === 'guide') ||
        (q.id === 'talk_shops' && ['blacksmith', 'stable', 'potions'].includes(n.id)));
      ref.group.userData.mark.visible = !!questNpc;
      if (questNpc) ref.group.userData.mark.position.y = 152 + Math.sin(now / 260) * 9;
      const parts = ref.group.userData.parts;
      if (parts) {
        parts.armL.rotation.x = Math.sin(now / 900 + n.x) * 0.16;
        parts.armR.rotation.x = -Math.sin(now / 900 + n.x) * 0.16;
        parts.body.position.y = Math.abs(Math.sin(now / 700 + n.y)) * 2.4;
      }
      if (namesOn && d < labelDist * 0.85)
        labelItems.push({ x: n.x, y: n.y, h: 146, dist: d, cls: 'npc3d',
          html: hpHtml(n.icon + ' ' + n.name, n.role + (d < 300 ? ' (E)' : ''), null, 1) });
    }

    // target ring
    const tent = (typeof target !== 'undefined' && target && typeof findEnt === 'function')
      ? findEnt(target) : null;
    if (tent) {
      targetRing.visible = true;
      const rec = monsters3d.get(target) || players3d.get(target) || stones3d.get(target);
      const tx = rec ? rec.x : tent.x, ty = rec ? rec.z : tent.y;
      targetRing.position.set(tx, gy(tx, ty) + 7, ty);
      const rr2 = tent.type && WORLD.MONSTERS[tent.type] && WORLD.MONSTERS[tent.type].boss ? 2.3
        : stones3d.has(target) ? 1.7 : 1;
      targetRing.scale.setScalar(rr2 * (1 + Math.sin(now / 220) * 0.07));
      targetRing.rotation.z += dt * 1.8;
    } else targetRing.visible = false;

    labelItems.sort((a, b) => a.dist - b.dist);
    renderLabels(labelItems.slice(0, labelPool.length));
  }

  // ---------- camera + input ----------
  let camYaw = 0, camPitch = 0.6, camDist = 580, lastManualCam = 0;
  const camTarget = new THREE.Vector3(WORLD.MAPS.map1.village.x, 60, WORLD.MAPS.map1.village.y);
  let camLift = 0, camClear = 1; // extra height over walls, and how much of camDist is free of walls
  const camMax = () => farK > 1 ? 1700 : 1150;
  api.cameraBasis = () => api.active ? {
    fx: -Math.sin(camYaw), fy: -Math.cos(camYaw),
    rx: Math.cos(camYaw), ry: -Math.sin(camYaw),
  } : null;
  api.onCast = () => {
    if (typeof me !== 'undefined' && me) {
      const rec = players3d.get(me.id);
      if (rec) rec.castAt = performance.now();
    }
  };
  const pointers = new Map();
  let dragMoved = 0, pinchDist = 0;
  renderer.domElement.addEventListener('pointerdown', e => {
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    dragMoved = 0;
    renderer.domElement.setPointerCapture(e.pointerId);
  });
  renderer.domElement.addEventListener('pointermove', e => {
    const prev = pointers.get(e.pointerId);
    if (!prev) return;
    const dx = e.clientX - prev.x, dy = e.clientY - prev.y;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinchDist) camDist = clamp(camDist * pinchDist / Math.max(20, d), farK > 1 ? 230 : 300, camMax());
      pinchDist = d; dragMoved += 10; lastManualCam = performance.now();
      return;
    }
    dragMoved += Math.abs(dx) + Math.abs(dy);
    if (dragMoved > 7) {
      camYaw -= dx * 0.0054;
      camPitch = clamp(camPitch + dy * 0.0038, farK > 1 ? 0.06 : 0.17, 1.28);
      lastManualCam = performance.now();
      camHint.style.opacity = '0';
    }
  });
  function pickAt(clientX, clientY) {
    if (typeof me === 'undefined' || !me || !state) return;
    let best = null, bd = innerWidth >= 1600 ? 86 : 62;
    const consider = (id, x, y, h, isDrop) => {
      const p = project(x, y, h); if (!p) return;
      const d = Math.hypot(p.x - clientX, p.y - clientY);
      if (d < bd) { bd = d; best = { id, isDrop }; }
    };
    for (const m of state.monsters) consider(m.id, m.x, m.y, 62, false);
    for (const s of state.stones) consider(s.id, s.x, s.y, 92, false);
    for (const p of state.players) if (p.id !== me.id) consider(p.id, p.x, p.y, 66, false);
    for (const d of state.drops) consider(d.id, d.x, d.y, 46, true);
    if (best && best.isDrop) { send({ t: 'pickup', id: best.id }); return; }
    if (best) { target = best.id; attackTarget(); return; }
    // click-to-move: ray to ground plane
    const ndc = new THREE.Vector2(clientX / innerWidth * 2 - 1, -(clientY / innerHeight) * 2 + 1);
    const ray = new THREE.Raycaster(); ray.setFromCamera(ndc, camera);
    const big = window.WORLD3D && WORLD.MAPS[me.map].scaled && WORLD3D.rayGround(WORLD.MAPS[me.map], ray.ray.origin, ray.ray.direction);
    if (big) { mouseTarget = big; return; }
    const t = ray.ray.direction.y < -0.02 ? -ray.ray.origin.y / ray.ray.direction.y : 0;
    if (t > 0) {
      const map = WORLD.MAPS[me.map];
      mouseTarget = {
        x: clamp(ray.ray.origin.x + ray.ray.direction.x * t, 30, map.w - 30),
        y: clamp(ray.ray.origin.z + ray.ray.direction.z * t, 30, map.h - 30),
      };
    }
  }
  const endPointer = e => {
    const wasDrag = dragMoved > 9;
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinchDist = 0;
    if (!wasDrag && api.active) pickAt(e.clientX, e.clientY);
  };
  renderer.domElement.addEventListener('pointerup', endPointer);
  renderer.domElement.addEventListener('pointercancel', e => {
    pointers.delete(e.pointerId); pinchDist = 0;
  });
  renderer.domElement.addEventListener('wheel', e => {
    e.preventDefault();
    camDist = clamp(camDist * (e.deltaY > 0 ? 1.11 : 0.9), farK > 1 ? 230 : 300, camMax());
    lastManualCam = performance.now();
  }, { passive: false });
  function pollCameraPad(dt) {
    const gp = navigator.getGamepads && [...navigator.getGamepads()].find(g => g && g.connected);
    if (!gp) return;
    const rx = gp.axes[2] || 0, ry = gp.axes[3] || 0;
    if (Math.hypot(rx, ry) > 0.22) {
      camYaw -= rx * dt * 2.5;
      camPitch = clamp(camPitch + ry * dt * 1.7, farK > 1 ? 0.06 : 0.17, 1.28);
      lastManualCam = performance.now();
      camHint.style.opacity = '0';
    }
  }
  function updateCamera(now, dt) {
    let focus;
    if (typeof me !== 'undefined' && me) {
      const rec = players3d.get(me.id);
      focus = new THREE.Vector3(rec ? rec.x : me.x, (farK > 1 ? 92 : 74) + (me.flyingMount ? 150 : me.mounted ? 70 : 0),
        rec ? rec.z : me.y);
      focus.y += gy(focus.x, focus.z);
      // gentle follow-behind while moving, only if the player has not
      // touched the camera recently and the setting allows it
      if (settings().camFollow !== false && rec && rec.moving > 0.35 &&
          now - lastManualCam > 4200) {
        const want = Math.atan2(-lastDir.x, -lastDir.y);
        let diff = want - camYaw;
        while (diff > Math.PI) diff -= TAU;
        while (diff < -Math.PI) diff += TAU;
        camYaw += diff * Math.min(1, dt * 0.85);
      }
    } else {
      // title backdrop: slow orbit over the Red Kingdom village
      const a = now / 26000;
      const v = WORLD.MAPS[currentMapId].village;
      focus = new THREE.Vector3(v.x, farK > 1 ? 260 : 60, v.y);
      camYaw = a; camPitch = farK > 1 ? 0.34 : 0.52; camDist = farK > 1 ? 2900 : 880;
    }
    camTarget.lerp(focus, 1 - Math.exp(-dt * 7));
    const spot = pitch => { const cp = Math.cos(pitch); return new THREE.Vector3(
      camTarget.x + Math.sin(camYaw) * cp * camDist, camTarget.y + Math.sin(pitch) * camDist,
      camTarget.z + Math.cos(camYaw) * cp * camDist); };
    if (farK > 1 && window.WORLD3D && typeof me !== 'undefined' && me) {
      // a wall behind the player: look over it from higher up, and only then move closer
      const free = pitch => WORLD3D.clearView(WORLD.MAPS[currentMapId], camTarget, spot(pitch));
      let lift = 0, open = free(camPitch);
      for (const up of [0.3, 0.6, 0.9, 1.1]) { if (open > 0.6) break;
        const f = free(Math.min(1.36, camPitch + up)); if (f > open + 0.1) { open = f; lift = up; } }
      camLift = lerp(camLift, lift, 1 - Math.exp(-dt * 5));
      const now2 = free(Math.min(1.36, camPitch + camLift));
      camClear = now2 < camClear ? now2 : lerp(camClear, now2, 1 - Math.exp(-dt * 3));
      camera.position.lerpVectors(camTarget, spot(Math.min(1.36, camPitch + camLift)), camClear);
    } else camera.position.copy(spot(camPitch));
    if (typeof shakeMag !== 'undefined' && shakeMag > 0.05) {
      camera.position.x += (Math.random() - 0.5) * shakeMag * 1.7;
      camera.position.y += (Math.random() - 0.5) * shakeMag * 1.3;
      shakeMag *= Math.pow(0.0018, dt); // fast decay
      if (shakeMag < 0.05) shakeMag = 0;
    }
    camera.lookAt(camTarget.x, camTarget.y + 16, camTarget.z);
    camera.fov = innerWidth >= 1600 ? 52 : innerWidth < 700 ? 64 : 56;
    camera.aspect = innerWidth / Math.max(1, innerHeight);
    camera.updateProjectionMatrix();
  }

  // ---------- day/night, weather, ambience ----------
  const skyTopDay = new THREE.Color(0x3f8fd2), skyTopNight = new THREE.Color(0x060b1e);
  const skyTopDusk = new THREE.Color(0x35507e);
  const skyBotDay = new THREE.Color(0xcfe8f5), skyBotNight = new THREE.Color(0x101a30);
  const skyBotDusk = new THREE.Color(0xffb37a);
  const fogDay = new THREE.Color(0xbcd9e8), fogNight = new THREE.Color(0x0a1224);
  function lerpColor3(out, night, dusk, day, sunH) {
    if (sunH < 0) out.copy(night).lerp(dusk, clamp(1 + sunH * 3.2, 0, 1));
    else out.copy(dusk).lerp(day, clamp(sunH * 2.6, 0, 1));
    return out;
  }
  let weatherPoints = null, weatherKind = '';
  function buildWeather(kind) {
    if (weatherPoints) { scene.remove(weatherPoints); disposeGroup(weatherPoints); weatherPoints = null; }
    weatherKind = kind;
    const n = Q().weather;
    if (!kind || !n) return;
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      pos[i * 3] = (Math.random() - 0.5) * 1500;
      pos[i * 3 + 1] = Math.random() * 620;
      pos[i * 3 + 2] = (Math.random() - 0.5) * 1500;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    weatherPoints = new THREE.Points(geo, new THREE.PointsMaterial({
      color: kind === 'sand' || kind === 'sandstorm' ? 0xe8c98a : 0xdff2ff,
      size: kind === 'rain' ? 5.2 : 7.2, map: glowTex(), alphaTest: 0.02, transparent: true,
      opacity: kind === 'fog' ? 0.16 : 0.75, depthWrite: false }));
    weatherPoints.frustumCulled = false;
    scene.add(weatherPoints);
  }
  function updateAmbience(now, dt) {
    const mapId = (typeof me !== 'undefined' && me) ? me.map : 'map1';
    const map = WORLD.MAPS[mapId];
    const cave = !!map.cave;
    const clock = (typeof DETAILS !== 'undefined' && DETAILS.gameClock)
      ? DETAILS.gameClock(Date.now()) : { t: 0.4, darkness: 0 };
    // t: 0 dawn -> .5 noon -> 1 midnight-ish; derive sun height
    const sunA = (clock.t - 0.25) * TAU;
    const sunH = cave ? -0.4 : Math.sin(sunA);
    const dayK = clamp(sunH * 1.6 + 0.32, 0.06, 1);
    lerpColor3(skyUniforms.topColor.value, skyTopNight, skyTopDusk, skyTopDay, sunH);
    lerpColor3(skyUniforms.botColor.value, skyBotNight, skyBotDusk, skyBotDay, sunH);
    if (cave) { skyUniforms.topColor.value.set(0x07060f); skyUniforms.botColor.value.set(0x14101f); }
    lerpColor3(scene.fog.color, fogNight, new THREE.Color(0xe8c4a0), fogDay, sunH);
    if (cave) scene.fog.color.set(0x0d0a18);
    const weather = (!cave && typeof DETAILS !== 'undefined' && DETAILS.weatherFor)
      ? DETAILS.weatherFor(map.terrain, Date.now()) : null;
    const wKind = settings().weather === false || !weather || weather.id === 'clear' ? '' : weather.id;
    if (wKind !== weatherKind) buildWeather(wKind);
    if (map.scaled && window.WORLD3D) WORLD3D.update(map, camTarget, scene.fog.color, now, clamp(clock.darkness * 1.5, 0, 1));
    scene.environmentIntensity = 0.06 + dayK * 0.46;
    scene.fog.near = wKind === 'fog' || wKind === 'sandstorm' || wKind === 'blizzard' ? 460 : cave ? 560 : 1750;
    scene.fog.far = wKind === 'fog' ? 1900 : wKind === 'sandstorm' || wKind === 'blizzard' ? 2300 : cave ? 2500 : 5600;
    if (map.scaled) { scene.fog.near *= 1.46; scene.fog.far *= 1.93; }
    hemi.intensity = cave ? 0.34 : 0.34 + dayK * 0.78;
    hemi.color.copy(skyUniforms.topColor.value).lerp(new THREE.Color(0xffffff), 0.45);
    hemi.groundColor.set(map.terrain === 'snow' ? 0xcfdcea : map.terrain === 'desert' ? 0xd9b878 : 0x5d7a44);
    const focus = camTarget;
    sun.position.set(focus.x + Math.cos(sunA) * 1500, Math.max(160, sunH * 1900), focus.z + 720);
    sun.target.position.copy(focus);
    sun.intensity = cave ? 0 : clamp(sunH, 0, 1) * 3.05 + (sunH > -0.12 ? 0.38 : 0);
    fill.intensity = cave ? 0.08 : 0.14 + dayK * 0.3;
    fill.position.set(focus.x - 900, 720, focus.z - 620); fill.target.position.copy(focus);
    skyUniforms.sunDir.value.set(Math.cos(sunA), Math.max(sunH, -0.08), 0.48).normalize();
    skyUniforms.sunGlow.value = cave ? 0 : clamp(sunH * 1.7 + 0.35, 0.04, 1);
    sun.color.setHSL(0.1, clamp(0.85 - sunH, 0.12, 0.8), 0.72);
    moonLight.position.set(focus.x - Math.cos(sunA) * 1300, Math.max(300, -sunH * 1600), focus.z - 600);
    moonLight.target.position.copy(focus);
    moonLight.intensity = cave ? 0.22 : clamp(-sunH, 0, 1) * 0.55;
    stars.material.opacity = cave ? 0 : clamp(-sunH * 2.2, 0, 0.95);
    sunSprite.position.set(focus.x + Math.cos(sunA) * 3900 * farK, (sunH * 3300 + 240) * farK, focus.z + 1700 * farK);
    sunSprite.material.opacity = cave ? 0 : clamp(sunH * 3 + 0.55, 0, 0.95);
    moonSprite.position.set(focus.x - Math.cos(sunA) * 3700 * farK, (-sunH * 3000 + 420) * farK, focus.z - 1500 * farK);
    moonSprite.material.opacity = cave ? 0 : clamp(-sunH * 2.6, 0, 0.9);
    cloudGroup.visible = !cave;
    cloudGroup.position.set(focus.x + ((now / 260) % 900) - 450, 0, focus.z);
    cloudMat.opacity = 0.18 + dayK * 0.62;
    sky.position.copy(focus); stars.position.copy(focus);
    const nightK = cave ? 1 : clamp(clock.darkness * 1.5, 0, 1);
    if (anim) {
      if (anim.lanternMat) anim.lanternMat.emissiveIntensity = 0.42 + nightK * 1.25;
      if (anim.windowMat) anim.windowMat.emissiveIntensity = 0.18 + nightK * 1.05;
      if (anim.safeRing) anim.safeRing.material.emissiveIntensity = 1.15 + Math.sin(now / 420) * 0.4;
      for (const f of anim.flags) {
        const pos = f.geometry.attributes.position, base = f.userData.base;
        for (let i = 0; i < pos.count; i++) {
          const bx = base[i * 3];
          pos.setZ(i, Math.sin(now / 260 + bx * 0.055 + f.userData.phase) * (bx / 74) * 8.5);
        }
        pos.needsUpdate = true;
      }
      for (const w of anim.waters) if (w.map) { w.map.offset.x = (now / 24000) % 1; w.map.offset.y = (now / 36000) % 1; }
      for (const f of anim.falls) if (f.map) f.map.offset.y = -(now / 900) % 1;
      for (const fire of anim.fires) {
        const phase = (fire.x || 0) * 0.01 + (fire.y || 0) * 0.013;
        const fl = 0.86 + Math.sin(now / 90 + phase) * 0.14 + Math.sin(now / 47 + phase * 2) * 0.07;
        (fire.flames || []).forEach((flame, i) => {
          if (!flame.userData.baseY) flame.userData.baseY = flame.scale.y;
          flame.scale.y = flame.userData.baseY * fl;
          flame.rotation.y += dt * (1.6 + i);
        });
        if (fire.light) fire.light.intensity = (fire.base || 0.9) * (0.4 + nightK * 1.6) * fl;
        if (fire.flames && Math.random() < dt * 7)
          burst(fire.x, fire.y, 66, 0xffa63d, 2, 34, 130, -30, 900);
      }
      for (const p of anim.portals) {
        p.ring.rotation.z += dt * 1.15;
        p.disc.rotation.z -= dt * 0.7;
        if (p.gl) p.gl.material.opacity = 0.42 + Math.sin(now / 380 + p.phase) * 0.16;
        if (Math.random() < dt * 5) {
          const wp = new THREE.Vector3(); p.ring.getWorldPosition(wp);
          burst(wp.x + (Math.random() - 0.5) * 90, wp.z, 40 + Math.random() * 130,
            0x9fe8ff, 2, 26, 90, -20, 1000);
        }
      }
      for (const b of anim.boats) {
        b.group.position.y = (b.baseY || 0) + Math.sin(now / 820 + b.phase) * 4.5;
        b.group.rotation.z = Math.sin(now / 1050 + b.phase) * 0.045;
      }
      if (anim.fountainJets) {
        const pos = anim.fountainJets.points.geometry.attributes.position;
        const seed = anim.fountainJets.seed;
        for (let i = 0; i < pos.count; i++) {
          const d = seed[i];
          const k = ((now / 1150) + d.t) % 1;
          pos.setXYZ(i, Math.cos(d.a) * d.r * k, 196 + Math.sin(k * Math.PI) * 72 - k * k * 140,
            Math.sin(d.a) * d.r * k);
        }
        pos.needsUpdate = true;
      }
      for (const s of anim.smokes) {
        if (Math.random() < dt * 2.4 && s.group) {
          const wp = s.group.localToWorld(s.local.clone());
          burst(wp.x, wp.z, wp.y, 0xcfd6dd, 2, 18, 66, -26, 2100);
        }
      }
      for (const c of anim.crystals) c.rotation.y += dt * 0.5;
    }
    if (weatherPoints) {
      const pos = weatherPoints.geometry.attributes.position;
      const fall = weatherKind === 'rain' ? 980 : weatherKind === 'fog' ? 26 : 210;
      const drift = weatherKind === 'sandstorm' || weatherKind === 'blizzard' ? 520 : weatherKind === 'sand' ? 220 : 90;
      for (let i = 0; i < pos.count; i++) {
        let yy = pos.getY(i) - fall * dt;
        let xx = pos.getX(i) + drift * dt;
        if (yy < 0) yy += 620;
        if (xx > 780) xx -= 1560;
        pos.setY(i, yy); pos.setX(i, xx);
      }
      pos.needsUpdate = true;
      weatherPoints.position.set(focus.x, 0, focus.z);
    }
  }

  // ---------- quality / resize / settings UI ----------
  function renderScale(q) {
    const base = Math.min(devicePixelRatio || 1, q.pr);
    const budget = Math.sqrt(q.maxPixels / Math.max(1, innerWidth * innerHeight));
    return Math.max(0.65, Math.min(base * q.ss, Math.max(base, budget)));
  }
  function applyQuality() {
    const q = Q();
    const scale = renderScale(q);
    renderer.setPixelRatio(scale);
    renderer.setSize(innerWidth, innerHeight);
    if (composer) {
      if (composer.setPixelRatio) composer.setPixelRatio(scale);
      composer.setSize(innerWidth, innerHeight);
    }
    if (bloomPass) {
      bloomPass.strength = quality() === 'ultra' ? 0.52 : 0.42;
      bloomPass.radius = quality() === 'ultra' ? 0.58 : 0.48;
      bloomPass.threshold = farK > 1 ? 0.94 : 0.78; // sunlit plaster walls must not glow
    }
    if (gradePass) {
      gradePass.uniforms.strength.value = q.grade;
      gradePass.uniforms.resolution.value.set(innerWidth * scale, innerHeight * scale);
    }
    const shadows = q.shadow > 0 && settings().batterySaver !== true;
    const shadowToggled = renderer.shadowMap.enabled !== shadows;
    renderer.shadowMap.enabled = shadows;
    sun.castShadow = shadows;
    if (shadows && sun.shadow.mapSize.x !== q.shadow) {
      sun.shadow.mapSize.set(q.shadow, q.shadow);
      if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
    }
    if (anim && anim.decoHigh) anim.decoHigh.visible = quality() !== 'low';
    if (weatherKind && (!weatherPoints ||
        weatherPoints.geometry.attributes.position.count !== Q().weather))
      buildWeather(weatherKind);
    if (shadowToggled) scene.traverse(o => { if (o.material) o.material.needsUpdate = true; });
  }
  addEventListener('resize', () => { if (api.active) applyQuality(); });
  api.stats = () => ({ active: api.active, map: currentMapId,
    players: players3d.size, monsters: monsters3d.size,
    drawCalls: renderer.info.render.calls, triangles: renderer.info.render.triangles,
    quality: quality(), renderScale: renderScale(Q()),
    internalWidth: Math.round(innerWidth * renderScale(Q())),
    internalHeight: Math.round(innerHeight * renderScale(Q())) });
  function injectSettings() {
    const grid = document.getElementById('settingsBox') ||
      document.querySelector('#mainMenu .panel');
    if (!grid || document.getElementById('render3dSel')) return;
    const wrap = document.createElement('div');
    wrap.className = 'settings3d';
    wrap.innerHTML = '<label class="switchRow">🎮 الرسوم ثلاثية الأبعاد ' +
      '<select id="render3dSel" aria-label="الرسوم ثلاثية الأبعاد">' +
      '<option value="on">تشغيل (ثلاثي)</option><option value="off">إيقاف (ثنائي)</option></select></label>' +
      '<label>🎥 كاميرا تتبع الحركة ' +
      '<select id="camFollowSel" aria-label="كاميرا تتبع الحركة">' +
      '<option value="on">تشغيل</option><option value="off">إيقاف</option></select></label>';
    const closeBtn = document.getElementById('menuClose');
    if (grid.id !== 'settingsBox' && closeBtn) grid.insertBefore(wrap, closeBtn);
    else grid.appendChild(wrap);
    const sel = wrap.querySelector('#render3dSel');
    sel.value = settings().render3d === 'off' ? 'off' : 'on';
    sel.onchange = () => {
      const s = settings(); s.render3d = sel.value;
      try { localStorage.setItem('rk_settings', JSON.stringify(s)); } catch (e) {}
      setEnabled(sel.value === 'on');
    };
    const camSel = wrap.querySelector('#camFollowSel');
    camSel.value = settings().camFollow === false ? 'off' : 'on';
    camSel.onchange = () => {
      const s = settings(); s.camFollow = camSel.value === 'on';
      try { localStorage.setItem('rk_settings', JSON.stringify(s)); } catch (e) {}
    };
  }
  function setEnabled(on) {
    api.active = !!on;
    document.body.classList.toggle('mode-3d', api.active);
    renderer.domElement.style.display = api.active ? 'block' : 'none';
    labelBox.style.display = api.active ? 'block' : 'none';
    comboEl.style.display = api.active ? 'block' : 'none';
    camHint.style.display = api.active ? 'block' : 'none';
    if (api.active) {
      camHint.style.opacity = '1';
      setTimeout(() => { camHint.style.opacity = '0'; }, 9000);
      applyQuality();
      const mapId = (typeof me !== 'undefined' && me) ? me.map : 'map1';
      if (currentMapId !== mapId) { buildMap(mapId); clearEntities(); }
    } else {
      renderLabels([]);
      comboEl.style.opacity = '0';
    }
  }
  api.setEnabled = setEnabled;

  // ---------- main loop ----------
  let lastT = performance.now(), lastQuality = quality(), lastBattery = settings().batterySaver;
  let wasPlaying = false;
  function frame(now) {
    requestAnimationFrame(frame);
    if (!api.active) { lastT = now; return; }
    if (window.DECK_FRAME && !window.DECK_FRAME.should('three3d')) return;
    const dt = clamp((now - lastT) / 1000, 0.001, 0.06);
    lastT = now;
    if (quality() !== lastQuality || settings().batterySaver !== lastBattery) {
      lastQuality = quality(); lastBattery = settings().batterySaver;
      applyQuality();
    }
    const mapId = (typeof me !== 'undefined' && me) ? me.map : 'map1';
    const playing = typeof me !== 'undefined' && !!me;
    if (currentMapId !== mapId || playing !== wasPlaying) { // new map, or stepping in from the title view
      if (currentMapId !== mapId) { buildMap(mapId); clearEntities(); }
      wasPlaying = playing;
      const big = !!WORLD.MAPS[mapId].scaled;
      camYaw = 0; camPitch = big ? 0.3 : 0.6; camDist = big ? 620 : 580; camClear = 1;
      if (typeof me !== 'undefined' && me) camTarget.set(me.x, 74 + gy(me.x, me.y), me.y);
    }
    if (typeof fx !== 'undefined') for (const m of fx) {
      if (seenFx.has(m)) continue;
      seenFx.add(m);
      try { handleFx(m, now); } catch (e) { /* one bad fx must not kill rendering */ }
    }
    pollCameraPad(dt);
    syncEntities(now, dt);
    updateAmbience(now, dt);
    updateCamera(now, dt);
    updateParticles(now, dt);
    updateEffects(now);
    updateDmgNums(now);
    if (composer && Q().bloom && settings().batterySaver !== true) composer.render();
    else renderer.render(scene, camera);
  }
  buildMap('map1');
  if (window.WORLD3D) WORLD3D.load().then(() => { // the village appears as soon as its models arrive
    if (WORLD.MAPS[currentMapId].scaled) { buildMap(currentMapId); } });
  injectSettings();
  let injectTries = 0;
  const injectTimer = setInterval(() => {
    injectSettings();
    if (document.getElementById('render3dSel') || ++injectTries > 20) clearInterval(injectTimer);
  }, 700);
  setEnabled(wanted());
  api.ready = true;
  api.debug = { view: (yaw, pitch, dist, snap) => { camYaw = yaw; camPitch = pitch; camDist = dist; lastManualCam = performance.now();
      if (snap && me) camTarget.set(me.x, 92 + gy(me.x, me.y), me.y); },
    draw: () => composer && Q().bloom ? composer.render() : renderer.render(scene, camera), cam: () => camera.position.distanceTo(camTarget), scene,
    buildMap, makeHumanoid, makeMonster, makeStone, makeHorse, quality, renderScale, Q,
    renderer, camera, composer: () => composer };
  requestAnimationFrame(frame);
})();
