'use strict';
/* Graphics overhaul layer (client only, original procedural art).
   Replaces the flat top-down renderer with a closer isometric-depth view:
   textured ground, 3D-ish buildings, bigger detailed characters/monsters,
   animated water, lanterns/flags/flowers/rocks, stronger skill FX and
   pulsing crystal stones. No server/gameplay changes; reads the same state.
   Honest scope: improved 2D code-drawn art, not a 3D engine. */
(function () {
  if (typeof draw !== 'function' || typeof canvas === 'undefined') return;
  const G = window.GRAPHICS = { version: '2.17.0', zoom: 1.32, isoDepth: true };

  // ---------- helpers ----------
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  function hash(n) { let x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }
  function shade(hex, f) { // multiply rgb by f
    const n = parseInt(hex.slice(1), 16);
    const r = clamp(Math.round(((n >> 16) & 255) * f), 0, 255);
    const g = clamp(Math.round(((n >> 8) & 255) * f), 0, 255);
    const b = clamp(Math.round((n & 255) * f), 0, 255);
    return 'rgb(' + r + ',' + g + ',' + b + ')';
  }
  function rr(x, y, w, h, r) { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); }
  function poly(pts, fill, stroke, lw) {
    ctx.beginPath(); pts.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]));
    ctx.closePath(); if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw || 2; ctx.stroke(); }
  }
  function text(str, x, y, font, color, strokeW) {
    ctx.font = font; ctx.textAlign = 'center';
    if (strokeW) { ctx.strokeStyle = 'rgba(0,0,0,.78)'; ctx.lineWidth = strokeW; ctx.strokeText(str, x, y); }
    ctx.fillStyle = color; ctx.fillText(str, x, y);
  }
  function quality() {
    const s = window.GAME_SETTINGS || {};
    if (s.batterySaver) return 'low';
    return s.quality || 'high';
  }
  const detail = () => quality() === 'low' ? 0.35 : quality() === 'medium' ? 0.65 : 1;

  // ---------- palettes per terrain ----------
  const PAL = {
    green: { ground: '#3d6b2f', ground2: '#35602a', ground3: '#477a37', dirt: '#8a6f4d',
      plaza: '#b39b72', plazaLine: '#967d57', street: '#a68a62', water: '#1f6fb8', water2: '#3d9be0',
      foam: 'rgba(220,245,255,.85)', sand: '#d9c08a', rock: '#7d7d84', trunk: '#5a3d22',
      leaf: '#2e6b34', leaf2: '#3f8a42', leaf3: '#57a84e', flower: ['#ffd76a', '#ff9ad5', '#ffffff', '#ff8a6b'] },
    snow: { ground: '#e8f0f6', ground2: '#dce8f2', ground3: '#f4f9fc', dirt: '#b9c9d6',
      plaza: '#c3d2de', plazaLine: '#a9bccb', street: '#b7c9d7', water: '#8fc3e2', water2: '#c4e2f4',
      foam: 'rgba(255,255,255,.95)', sand: '#eef4f9', rock: '#8a99a8', trunk: '#4a3626',
      leaf: '#1f4a3a', leaf2: '#2a5f4a', leaf3: '#3a7a5c', flower: ['#ffffff', '#cfe6ff'] },
    desert: { ground: '#e3c37e', ground2: '#d9b56a', ground3: '#eed094', dirt: '#c39e57',
      plaza: '#d9ba7d', plazaLine: '#bd9c5c', street: '#cfae6d', water: '#1fa8a0', water2: '#3fd0c4',
      foam: 'rgba(220,255,250,.9)', sand: '#f0d79c', rock: '#a8845c', trunk: '#7a5a34',
      leaf: '#2f7a4a', leaf2: '#3f9a5a', leaf3: '#57b86e', flower: ['#ff9ad5', '#ffd76a'] },
    cave: { ground: '#322e40', ground2: '#2a2738', ground3: '#3d3850', dirt: '#453f57',
      plaza: '#4d4763', plazaLine: '#3a3550', street: '#423c56', water: '#1f6fb8', water2: '#3d9be0',
      foam: 'rgba(220,245,255,.8)', sand: '#4a4460', rock: '#5a5470', trunk: '#3a2f26',
      leaf: '#3a5a4a', leaf2: '#4a7a5c', leaf3: '#5c9a72', flower: ['#b45cff', '#7ab8ff'] },
    icecave: { ground: '#3d546e', ground2: '#33465c', ground3: '#4a6482', dirt: '#55738f',
      plaza: '#62829d', plazaLine: '#4a6884', street: '#55738f', water: '#8fc3e2', water2: '#c4e2f4',
      foam: 'rgba(255,255,255,.95)', sand: '#dfeaf4', rock: '#7a94ac', trunk: '#3a2f26',
      leaf: '#2a5f5a', leaf2: '#3a7a72', leaf3: '#4a9a8c', flower: ['#9fe8ff', '#ffffff'] },
    sandcave: { ground: '#59452c', ground2: '#4a3a26', ground3: '#6b5538', dirt: '#75603a',
      plaza: '#847044', plazaLine: '#665232', street: '#75603a', water: '#1fa8a0', water2: '#3fd0c4',
      foam: 'rgba(220,255,250,.85)', sand: '#8a744a', rock: '#7a623e', trunk: '#4a3626',
      leaf: '#3a6b42', leaf2: '#4a8a54', leaf3: '#5ca868', flower: ['#ffb52e', '#ff8a6b'] },
  };

  // ---------- procedural ground texture tiles (cached patterns) ----------
  const tileCache = {};
  function groundPattern(terrain, kind) {
    const key = terrain + ':' + kind;
    if (tileCache[key]) return tileCache[key];
    const p = PAL[terrain] || PAL.green;
    const c = document.createElement('canvas'); c.width = c.height = 256;
    const g = c.getContext('2d');
    const base = kind === 'plaza' ? p.plaza : kind === 'street' ? p.street : p.ground;
    g.fillStyle = base; g.fillRect(0, 0, 256, 256);
    let seed = terrain.length * 977 + kind.length * 131;
    const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    if (kind === 'plaza' || kind === 'street') {
      // cobblestones
      const cell = kind === 'plaza' ? 42 : 52;
      for (let y = 0; y < 256 / cell; y++) for (let x = 0; x < 256 / cell; x++) {
        const ox = (y % 2) * cell * 0.5;
        g.fillStyle = shade(base, 0.9 + rnd() * 0.22);
        g.beginPath(); g.roundRect(x * cell + ox - cell * 0.5 + 2, y * cell + 2, cell - 5, cell - 6, 9); g.fill();
        g.fillStyle = 'rgba(255,255,255,.10)';
        g.beginPath(); g.roundRect(x * cell + ox - cell * 0.5 + 5, y * cell + 4, cell - 12, (cell - 6) * 0.4, 7); g.fill();
      }
      g.strokeStyle = p.plazaLine; g.lineWidth = 2;
      for (let i = 0; i <= 256 / cell; i++) { g.beginPath(); g.moveTo(0, i * cell); g.lineTo(256, i * cell); g.stroke(); }
    } else {
      // grass / snow / sand / cave floor speckle + blades or sparkles
      for (let i = 0; i < 900; i++) {
        g.fillStyle = [p.ground2, p.ground3, p.dirt][i % 3];
        g.globalAlpha = 0.25 + rnd() * 0.4;
        g.beginPath(); g.ellipse(rnd() * 256, rnd() * 256, 3 + rnd() * 14, 2 + rnd() * 7, rnd() * 3, 0, 7); g.fill();
      }
      g.globalAlpha = 1;
      if (terrain === 'green') {
        g.strokeStyle = p.leaf3; g.lineWidth = 1.6;
        for (let i = 0; i < 260; i++) { const x = rnd() * 256, y = rnd() * 256;
          g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + 2, y - 6, x + (rnd() * 8 - 4), y - 10 - rnd() * 6); g.stroke(); }
      } else if (terrain === 'snow' || terrain === 'icecave') {
        g.fillStyle = '#ffffff';
        for (let i = 0; i < 160; i++) { g.globalAlpha = 0.35 + rnd() * 0.6;
          g.beginPath(); g.arc(rnd() * 256, rnd() * 256, 1 + rnd() * 1.8, 0, 7); g.fill(); }
        g.globalAlpha = 1;
      } else if (terrain === 'desert' || terrain === 'sandcave') {
        g.strokeStyle = 'rgba(160,120,55,.5)'; g.lineWidth = 2;
        for (let i = 0; i < 22; i++) { const y = rnd() * 256;
          g.beginPath(); g.moveTo(0, y);
          g.bezierCurveTo(70, y - 14 + rnd() * 28, 180, y - 14 + rnd() * 28, 256, y); g.stroke(); }
      } else { // caves: cracks + crystals speckle
        g.strokeStyle = 'rgba(0,0,0,.4)'; g.lineWidth = 1.6;
        for (let i = 0; i < 26; i++) { let x = rnd() * 256, y = rnd() * 256; g.beginPath(); g.moveTo(x, y);
          for (let j = 0; j < 4; j++) { x += rnd() * 44 - 22; y += rnd() * 30 - 15; g.lineTo(x, y); } g.stroke(); }
        g.fillStyle = '#b45cff';
        for (let i = 0; i < 40; i++) { g.globalAlpha = 0.25 + rnd() * 0.5;
          g.beginPath(); g.arc(rnd() * 256, rnd() * 256, 1 + rnd() * 2.2, 0, 7); g.fill(); }
        g.globalAlpha = 1;
      }
    }
    const pat = ctx.createPattern(c, 'repeat');
    tileCache[key] = pat; return pat;
  }

  // ---------- decoration scatter (deterministic per map) ----------
  const decoCache = {};
  function decorations(map) {
    if (decoCache[map.id]) return decoCache[map.id];
    let seed = (map.treeSeed || 12345) * 7 + 99;
    const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    const items = [];
    const n = Math.round((map.treeCount || 160) * 1.5);
    for (let i = 0; i < n; i++) {
      const x = 60 + rnd() * (map.w - 120), y = 60 + rnd() * (map.h - 120);
      const r = rnd();
      const kind = r < 0.34 ? 'tree' : r < 0.5 ? 'rock' : r < 0.68 ? 'flowers'
        : r < 0.8 ? 'bush' : r < 0.9 ? 'grass' : 'stump';
      items.push({ kind, x, y, s: 0.75 + rnd() * 0.9, v: rnd() });
    }
    // lanterns + flags around the plaza ring and along the main streets
    const v = map.village;
    if (map.buildings.length) {
      for (let i = 0; i < 10; i++) {
        const a = i / 10 * Math.PI * 2;
        items.push({ kind: 'lantern', x: v.x + Math.cos(a) * 275, y: v.y + Math.sin(a) * 275, s: 1, v: i / 10 });
      }
      for (let i = -3; i <= 3; i++) {
        if (!i) continue;
        items.push({ kind: 'lantern', x: v.x - 92, y: v.y + i * 150, s: 0.95, v: 0.3 });
        items.push({ kind: 'lantern', x: v.x + 92, y: v.y + i * 150, s: 0.95, v: 0.7 });
        items.push({ kind: 'flag', x: v.x + i * 165, y: v.y - 92, s: 1, v: hash(i * 3.1) });
        items.push({ kind: 'flag', x: v.x + i * 165, y: v.y + 92, s: 1, v: hash(i * 7.7) });
      }
    }
    items.sort((a, b) => a.y - b.y);
    decoCache[map.id] = items; return items;
  }

  // ---------- entity motion tracking (walk/attack animation) ----------
  const motion = new Map();
  function track(id, x, y) {
    const now = performance.now();
    let m = motion.get(id);
    if (!m) { m = { x, y, vx: 0, vy: 0, phase: hash(id.length * 13 + x) * 6, moving: 0, face: 1, last: now }; motion.set(id, m); }
    const dt = Math.max(1, now - m.last) / 1000; m.last = now;
    const dx = x - m.x, dy = y - m.y, dist = Math.hypot(dx, dy);
    if (dist > 400) { m.x = x; m.y = y; m.moving = 0; return m; } // teleport
    const speed = dist / dt;
    m.moving = lerp(m.moving, clamp(speed / 190, 0, 1), 0.18);
    if (Math.abs(dx) > 0.6) m.face = dx > 0 ? 1 : -1;
    m.phase += dt * (4 + m.moving * 7) * (m.moving > 0.05 ? 1 : 0.25);
    m.x = x; m.y = y;
    if (motion.size > 600) motion.delete(motion.keys().next().value);
    return m;
  }

  // ---------- scene pieces ----------
  function drawShadow(x, y, rx, alpha) {
    ctx.fillStyle = 'rgba(0,0,0,' + (alpha || 0.32) + ')';
    ctx.beginPath(); ctx.ellipse(x + rx * 0.18, y, rx, rx * 0.36, 0, 0, 7); ctx.fill();
  }
  function drawTreeG(x, y, s, terrain, v, pal) {
    drawShadow(x, y + 4 * s, 30 * s, 0.28);
    if (terrain === 'desert' || terrain === 'sandcave') {
      if (v > 0.45) { // palm
        ctx.strokeStyle = pal.trunk; ctx.lineWidth = 9 * s; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(x, y); ctx.quadraticCurveTo(x + 10 * s, y - 46 * s, x + 24 * s, y - 74 * s); ctx.stroke();
        ctx.strokeStyle = shade(pal.trunk, 0.75); ctx.lineWidth = 3 * s;
        for (let i = 1; i < 5; i++) { ctx.beginPath();
          ctx.moveTo(x + i * 5 * s - 4 * s, y - i * 15 * s); ctx.lineTo(x + i * 5 * s + 6 * s, y - i * 15 * s - 3 * s); ctx.stroke(); }
        const tx = x + 24 * s, ty = y - 74 * s, sway = Math.sin(performance.now() / 1400 + x * 0.01) * 3 * s;
        for (let i = 0; i < 7; i++) { const a = -2.9 + i * 0.48;
          ctx.strokeStyle = i % 2 ? pal.leaf2 : pal.leaf; ctx.lineWidth = 5 * s;
          ctx.beginPath(); ctx.moveTo(tx, ty);
          ctx.quadraticCurveTo(tx + Math.cos(a) * 42 * s, ty + Math.sin(a) * 30 * s - 16 * s + sway,
            tx + Math.cos(a) * 62 * s, ty + Math.sin(a) * 44 * s + 16 * s + sway); ctx.stroke(); }
        ctx.fillStyle = '#8a6a34';
        ctx.beginPath(); ctx.arc(tx - 6 * s, ty + 7 * s, 5 * s, 0, 7); ctx.arc(tx + 7 * s, ty + 8 * s, 5 * s, 0, 7); ctx.fill();
      } else { // cactus with flower
        ctx.fillStyle = '#3d7a44';
        rr(x - 9 * s, y - 62 * s, 18 * s, 64 * s, 9 * s); ctx.fill();
        rr(x - 30 * s, y - 48 * s, 12 * s, 30 * s, 6 * s); ctx.fill();
        rr(x - 30 * s, y - 30 * s, 24 * s, 11 * s, 5 * s); ctx.fill();
        rr(x + 18 * s, y - 56 * s, 12 * s, 34 * s, 6 * s); ctx.fill();
        rr(x + 6 * s, y - 34 * s, 24 * s, 11 * s, 5 * s); ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,.18)'; rr(x - 6 * s, y - 58 * s, 5 * s, 54 * s, 3 * s); ctx.fill();
        ctx.fillStyle = '#ff9ad5'; ctx.beginPath(); ctx.arc(x, y - 66 * s, 6 * s, 0, 7); ctx.fill();
        ctx.fillStyle = '#ffd76a'; ctx.beginPath(); ctx.arc(x, y - 66 * s, 2.6 * s, 0, 7); ctx.fill();
      }
      return;
    }
    // trunk with roots + bark
    ctx.fillStyle = pal.trunk;
    poly([[x - 7 * s, y + 2 * s], [x - 4 * s, y - 30 * s], [x + 4 * s, y - 30 * s], [x + 7 * s, y + 2 * s]], pal.trunk);
    ctx.strokeStyle = shade(pal.trunk, 0.7); ctx.lineWidth = 2 * s;
    ctx.beginPath(); ctx.moveTo(x - 2 * s, y); ctx.lineTo(x - 1 * s, y - 26 * s);
    ctx.moveTo(x + 3 * s, y); ctx.lineTo(x + 2 * s, y - 22 * s); ctx.stroke();
    const pine = terrain === 'snow' || terrain === 'icecave' || v > 0.62;
    if (pine) {
      for (let i = 0; i < 4; i++) {
        const w = (44 - i * 9) * s, yy = y - (22 + i * 24) * s, hh = 40 * s;
        poly([[x - w, yy], [x, yy - hh], [x + w, yy]], i % 2 ? pal.leaf2 : pal.leaf);
        poly([[x, yy - hh], [x + w, yy], [x, yy]], shade(pal.leaf, 0.78));
        if (terrain === 'snow' || terrain === 'icecave') {
          ctx.fillStyle = 'rgba(255,255,255,.92)';
          ctx.beginPath(); ctx.ellipse(x - w * 0.42, yy - 3 * s, w * 0.4, 5 * s, -0.25, 0, 7); ctx.fill();
          ctx.beginPath(); ctx.ellipse(x + w * 0.42, yy - 3 * s, w * 0.4, 5 * s, 0.25, 0, 7); ctx.fill();
        }
      }
      if (terrain === 'snow') { ctx.fillStyle = '#fff';
        ctx.beginPath(); ctx.ellipse(x, y + 3 * s, 34 * s, 8 * s, 0, 0, 7); ctx.fill(); }
    } else {
      const sway = Math.sin(performance.now() / 1600 + x * 0.008 + y * 0.005) * 2.4 * s;
      const blobs = [[0, -62, 40], [-30, -44, 29], [30, -46, 30], [-14, -78, 27], [16, -80, 26], [0, -40, 30]];
      blobs.forEach((b, i) => {
        ctx.fillStyle = [pal.leaf, pal.leaf2, pal.leaf3][i % 3];
        ctx.beginPath(); ctx.arc(x + b[0] * s + sway, y + b[1] * s, b[2] * s, 0, 7); ctx.fill();
      });
      ctx.fillStyle = 'rgba(255,255,220,.16)';
      ctx.beginPath(); ctx.arc(x - 12 * s + sway, y - 76 * s, 24 * s, 0, 7); ctx.fill();
      if (v > 0.8) { ctx.fillStyle = '#e03a3a'; // fruit dots
        for (let i = 0; i < 7; i++) { ctx.beginPath();
          ctx.arc(x + (hash(x + i * 9) * 64 - 32) * s + sway, y - (44 + hash(y + i * 7) * 44) * s, 3.2 * s, 0, 7); ctx.fill(); } }
    }
  }
  function drawRock(x, y, s, pal, v) {
    drawShadow(x, y + 3 * s, 26 * s, 0.3);
    poly([[x - 28 * s, y], [x - 18 * s, y - 26 * s], [x + 2 * s, y - 38 * s], [x + 24 * s, y - 22 * s], [x + 28 * s, y]], pal.rock);
    poly([[x + 2 * s, y - 38 * s], [x + 24 * s, y - 22 * s], [x + 28 * s, y], [x + 4 * s, y]], shade(pal.rock, 0.72));
    poly([[x - 18 * s, y - 26 * s], [x + 2 * s, y - 38 * s], [x - 2 * s, y - 14 * s]], shade(pal.rock, 1.18));
    if (v > 0.7) { ctx.fillStyle = '#b45cff'; // crystal shard on some rocks
      poly([[x + 8 * s, y - 30 * s], [x + 15 * s, y - 52 * s], [x + 20 * s, y - 28 * s]], 'rgba(180,92,255,.9)'); }
  }
  function drawDeco(d, X, Y, map, pal, king) {
    const x = X(d.x), y = Y(d.y), s = d.s;
    switch (d.kind) {
      case 'tree': drawTreeG(x, y, s, map.terrain, d.v, pal); break;
      case 'rock': drawRock(x, y, s, pal, d.v); break;
      case 'bush': {
        drawShadow(x, y + 2, 22 * s, 0.25);
        [[0, -16, 20], [-16, -10, 14], [16, -11, 15]].forEach((b, i) => {
          ctx.fillStyle = [pal.leaf, pal.leaf2, pal.leaf3][i];
          ctx.beginPath(); ctx.arc(x + b[0] * s, y + b[1] * s, b[2] * s, 0, 7); ctx.fill(); });
        if (d.v > 0.5) { ctx.fillStyle = pal.flower[0];
          for (let i = 0; i < 5; i++) { ctx.beginPath();
            ctx.arc(x + (hash(d.x + i * 5) * 36 - 18) * s, y - (8 + hash(d.y + i * 3) * 18) * s, 2.6 * s, 0, 7); ctx.fill(); } }
        break; }
      case 'flowers': case 'grass': {
        const n = d.kind === 'flowers' ? 9 : 7;
        for (let i = 0; i < n; i++) {
          const fx = x + (hash(d.x * 3 + i * 11) * 56 - 28) * s;
          const fy = y + (hash(d.y * 3 + i * 7) * 22 - 8) * s;
          ctx.strokeStyle = pal.leaf2; ctx.lineWidth = 2;
          ctx.beginPath(); ctx.moveTo(fx, fy); ctx.quadraticCurveTo(fx + 2, fy - 8 * s, fx + 4 * s, fy - 13 * s); ctx.stroke();
          if (d.kind === 'flowers') { ctx.fillStyle = pal.flower[i % pal.flower.length];
            for (let p = 0; p < 5; p++) { const a = p / 5 * Math.PI * 2;
              ctx.beginPath(); ctx.arc(fx + 4 * s + Math.cos(a) * 3.4 * s, fy - 14 * s + Math.sin(a) * 3.4 * s, 2.8 * s, 0, 7); ctx.fill(); }
            ctx.fillStyle = '#ffd76a'; ctx.beginPath(); ctx.arc(fx + 4 * s, fy - 14 * s, 2.2 * s, 0, 7); ctx.fill(); }
        }
        break; }
      case 'stump': {
        drawShadow(x, y + 2, 18 * s, 0.28);
        ctx.fillStyle = pal.trunk; rr(x - 13 * s, y - 16 * s, 26 * s, 17 * s, 4 * s); ctx.fill();
        ctx.fillStyle = shade(pal.trunk, 1.55); ctx.beginPath(); ctx.ellipse(x, y - 16 * s, 13 * s, 5.5 * s, 0, 0, 7); ctx.fill();
        ctx.strokeStyle = shade(pal.trunk, 1.1); ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.ellipse(x, y - 16 * s, 8 * s, 3.4 * s, 0, 0, 7); ctx.stroke();
        ctx.beginPath(); ctx.ellipse(x, y - 16 * s, 4 * s, 1.8 * s, 0, 0, 7); ctx.stroke();
        break; }
      case 'lantern': {
        const flick = 0.85 + Math.sin(performance.now() / 180 + d.x) * 0.15;
        const glow = ctx.createRadialGradient(x, y - 52 * s, 4, x, y - 52 * s, 74 * s);
        glow.addColorStop(0, 'rgba(255,196,86,' + (0.34 * flick) + ')'); glow.addColorStop(1, 'rgba(255,196,86,0)');
        ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(x, y - 52 * s, 74 * s, 0, 7); ctx.fill();
        drawShadow(x, y + 2, 13 * s, 0.3);
        ctx.fillStyle = '#4a3626'; ctx.fillRect(x - 3 * s, y - 58 * s, 6 * s, 58 * s);
        ctx.fillRect(x - 13 * s, y - 4 * s, 26 * s, 5 * s);
        poly([[x - 17 * s, y - 66 * s], [x, y - 80 * s], [x + 17 * s, y - 66 * s]], king.roof);
        ctx.fillStyle = '#ffd76a'; rr(x - 10 * s, y - 66 * s, 20 * s, 24 * s, 5 * s); ctx.fill();
        ctx.fillStyle = '#fff3c4'; rr(x - 5 * s, y - 62 * s, 10 * s, 16 * s, 4 * s); ctx.fill();
        ctx.strokeStyle = '#7a4a1e'; ctx.lineWidth = 2; rr(x - 10 * s, y - 66 * s, 20 * s, 24 * s, 5 * s); ctx.stroke();
        break; }
      case 'flag': {
        drawShadow(x, y + 2, 11 * s, 0.28);
        ctx.strokeStyle = '#5a3f24'; ctx.lineWidth = 4 * s; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y - 92 * s); ctx.stroke();
        const wave = Math.sin(performance.now() / 320 + d.x * 0.02) * 5 * s;
        poly([[x, y - 92 * s], [x + 44 * s, y - 84 * s + wave], [x + 40 * s, y - 66 * s + wave], [x, y - 70 * s]], king.banner);
        poly([[x, y - 92 * s], [x + 44 * s, y - 84 * s + wave], [x, y - 81 * s]], shade(king.banner, 1.25));
        ctx.fillStyle = '#ffd76a'; ctx.beginPath(); ctx.arc(x, y - 95 * s, 4.5 * s, 0, 7); ctx.fill();
        break; }
    }
  }

  function drawBuildingG(b, X, Y, king, pal) {
    const cx = X(b.x), baseY = Y(b.y + b.h / 2);
    const w = b.w, wallH = b.h * 0.92, depth = 34; // iso depth offset
    const x0 = cx - w / 2, x1 = cx + w / 2, topY = baseY - wallH;
    drawShadow(cx + 16, baseY + 8, w * 0.62, 0.36);
    // side wall (right, darker) + front wall
    poly([[x1, topY], [x1 + depth, topY - depth * 0.55], [x1 + depth, baseY - depth * 0.55], [x1, baseY]], '#c9b18a');
    const wallGrad = ctx.createLinearGradient(x0, topY, x0, baseY);
    wallGrad.addColorStop(0, '#f2e2c2'); wallGrad.addColorStop(1, '#dcc39c');
    ctx.fillStyle = wallGrad; ctx.fillRect(x0, topY, w, wallH);
    // timber framing
    ctx.strokeStyle = 'rgba(106,74,42,.85)'; ctx.lineWidth = 5;
    ctx.strokeRect(x0 + 3, topY + 3, w - 6, wallH - 6);
    ctx.lineWidth = 4;
    [x0 + w * 0.25, x0 + w * 0.75].forEach(tx => { ctx.beginPath(); ctx.moveTo(tx, topY + 4); ctx.lineTo(tx, baseY - 4); ctx.stroke(); });
    ctx.beginPath(); ctx.moveTo(x0 + 4, topY + wallH * 0.42); ctx.lineTo(x1 - 4, topY + wallH * 0.42); ctx.stroke();
    // stone foundation
    ctx.fillStyle = '#9a8d7c'; ctx.fillRect(x0 - 3, baseY - 16, w + 6, 16);
    ctx.fillStyle = 'rgba(0,0,0,.18)';
    for (let i = 0; i < 6; i++) ctx.fillRect(x0 + 6 + i * (w / 6), baseY - 13, w / 6 - 8, 4);
    // door with arch + step + knob
    const dw = 40, dh = 66, dx = cx - dw / 2, dy = baseY - dh;
    ctx.fillStyle = '#6e4a2a'; ctx.beginPath();
    ctx.moveTo(dx, baseY); ctx.lineTo(dx, dy + 14); ctx.quadraticCurveTo(cx, dy - 8, dx + dw, dy + 14); ctx.lineTo(dx + dw, baseY); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = '#4a2f18'; ctx.lineWidth = 3; ctx.stroke();
    ctx.strokeStyle = 'rgba(0,0,0,.3)'; ctx.lineWidth = 2;
    [-11, 0, 11].forEach(o => { ctx.beginPath(); ctx.moveTo(cx + o, dy + 12); ctx.lineTo(cx + o, baseY - 3); ctx.stroke(); });
    ctx.fillStyle = '#ffd76a'; ctx.beginPath(); ctx.arc(dx + dw - 8, baseY - 30, 3.4, 0, 7); ctx.fill();
    ctx.fillStyle = '#b8a888'; ctx.fillRect(dx - 7, baseY, dw + 14, 7);
    // windows with warm light + frames + shutters
    [[x0 + 16, topY + 26], [x1 - 46, topY + 26]].forEach(([wx, wy]) => {
      ctx.fillStyle = king.roofDark; ctx.fillRect(wx - 9, wy, 8, 36); ctx.fillRect(wx + 31, wy, 8, 36);
      const wg = ctx.createLinearGradient(wx, wy, wx, wy + 36);
      wg.addColorStop(0, '#ffe9a8'); wg.addColorStop(1, '#f2b84e');
      ctx.fillStyle = wg; rr(wx, wy, 30, 36, 4); ctx.fill();
      ctx.strokeStyle = '#6e4a2a'; ctx.lineWidth = 3; rr(wx, wy, 30, 36, 4); ctx.stroke();
      ctx.lineWidth = 2; ctx.beginPath();
      ctx.moveTo(wx + 15, wy); ctx.lineTo(wx + 15, wy + 36);
      ctx.moveTo(wx, wy + 18); ctx.lineTo(wx + 30, wy + 18); ctx.stroke();
      ctx.fillStyle = '#8a6a42'; ctx.fillRect(wx - 4, wy + 37, 38, 6);
      ctx.fillStyle = pal.flower[0];
      [-2, 9, 20, 29].forEach(o => { ctx.beginPath(); ctx.arc(wx + o, wy + 39, 3, 0, 7); ctx.fill(); });
    });
    // roof: two sloped faces + ridge + tile lines + upturned eaves
    const eave = 20, ridgeY = topY - b.h * 0.52, ridgeX = cx + depth * 0.4;
    poly([[x1 + eave, topY + 6], [ridgeX + w * 0.34, ridgeY], [x1 + depth + eave * 0.6, topY - depth * 0.55 + 4]], shade(king.roof, 0.72));
    const roofGrad = ctx.createLinearGradient(cx, ridgeY, cx, topY + 10);
    roofGrad.addColorStop(0, shade(king.roof, 1.28)); roofGrad.addColorStop(1, king.roof);
    poly([[x0 - eave, topY + 8], [ridgeX - w * 0.3, ridgeY], [ridgeX + w * 0.34, ridgeY], [x1 + eave, topY + 8]], roofGrad, king.roofDark, 3);
    ctx.strokeStyle = 'rgba(0,0,0,.22)'; ctx.lineWidth = 2;
    for (let i = 1; i < 5; i++) { const t = i / 5;
      ctx.beginPath();
      ctx.moveTo(lerp(x0 - eave, ridgeX - w * 0.3, t), lerp(topY + 8, ridgeY, t));
      ctx.lineTo(lerp(x1 + eave, ridgeX + w * 0.34, t), lerp(topY + 8, ridgeY, t)); ctx.stroke(); }
    ctx.strokeStyle = king.roofDark; ctx.lineWidth = 6; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(ridgeX - w * 0.34, ridgeY); ctx.lineTo(ridgeX + w * 0.38, ridgeY); ctx.stroke();
    [[x0 - eave, topY + 8], [x1 + eave, topY + 8]].forEach(([ex, ey]) => { // eave tips curl up
      ctx.fillStyle = king.roofDark; ctx.beginPath(); ctx.arc(ex, ey - 4, 6, 0, 7); ctx.fill(); });
    // chimney with smoke on houses/stable
    if (b.type === 'house' || b.type === 'stable') {
      const chx = x1 - 30, chy = ridgeY + 16;
      ctx.fillStyle = '#8a7a6c'; ctx.fillRect(chx, chy - 34, 20, 38);
      ctx.fillStyle = '#6e6054'; ctx.fillRect(chx - 3, chy - 40, 26, 8);
      for (let i = 0; i < 3; i++) { const t = (performance.now() / 1600 + i / 3) % 1;
        ctx.fillStyle = 'rgba(240,240,240,' + (0.4 * (1 - t)) + ')';
        ctx.beginPath(); ctx.arc(chx + 10 + t * 16, chy - 46 - t * 44, 6 + t * 11, 0, 7); ctx.fill(); }
    }
    // hanging sign with shop icon + banner
    const icon = { blacksmith: '⚒️', warehouse: '📦', general: '🏪', stable: '🐴', potions: '🧪', armor: '🛡️', house: '🏠' }[b.type];
    if (b.type !== 'house') {
      const sx = x0 + 4, sy = topY + 8;
      ctx.strokeStyle = '#5a3f24'; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(sx - 30, sy); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(sx - 26, sy); ctx.lineTo(sx - 26, sy + 10); ctx.stroke();
      ctx.fillStyle = '#6e4a2a'; rr(sx - 46, sy + 10, 40, 40, 6); ctx.fill();
      ctx.strokeStyle = '#d8b25c'; ctx.lineWidth = 2.5; rr(sx - 46, sy + 10, 40, 40, 6); ctx.stroke();
      ctx.font = '24px system-ui'; ctx.textAlign = 'center'; ctx.fillText(icon, sx - 26, sy + 40);
      const wave = Math.sin(performance.now() / 380 + b.x * 0.01) * 3;
      poly([[x1 - 4, topY + 10], [x1 + 22, topY + 14 + wave], [x1 + 19, topY + 44 + wave], [x1 - 4, topY + 46]], king.banner);
    }
    // label plate
    const label = b.type === 'house' ? 'بيت' : WORLD.SHOPS[b.type].ar + ' (E)';
    ctx.font = 'bold 16px system-ui';
    const tw = ctx.measureText(label).width + 26;
    ctx.fillStyle = 'rgba(28,16,10,.88)'; rr(cx - tw / 2, baseY + 12, tw, 26, 8); ctx.fill();
    ctx.strokeStyle = 'rgba(216,178,92,.8)'; ctx.lineWidth = 1.6; rr(cx - tw / 2, baseY + 12, tw, 26, 8); ctx.stroke();
    text(label, cx, baseY + 30, 'bold 16px system-ui', '#ffe9b0');
  }

  function drawWaterG(map, X, Y, pal) {
    const now = performance.now();
    for (const w of map.waters) {
      if (w.type === 'river') {
        ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        const path = () => { ctx.beginPath();
          w.pts.forEach((p, i) => i ? ctx.lineTo(X(p[0]), Y(p[1])) : ctx.moveTo(X(p[0]), Y(p[1]))); };
        ctx.strokeStyle = pal.sand; ctx.lineWidth = w.width + 26; path(); ctx.stroke();
        const grad = ctx.createLinearGradient(0, Y(w.pts[0][1]) - w.width, 0, Y(w.pts[0][1]) + w.width);
        grad.addColorStop(0, pal.water2); grad.addColorStop(0.5, pal.water); grad.addColorStop(1, shade(pal.water, 0.75));
        ctx.strokeStyle = grad; ctx.lineWidth = w.width; path(); ctx.stroke();
        ctx.strokeStyle = pal.foam; ctx.lineWidth = 3; ctx.setLineDash([26, 34]);
        ctx.lineDashOffset = -now / 28; path(); ctx.stroke(); ctx.setLineDash([]);
        ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.lineWidth = 6; ctx.setLineDash([10, 60]);
        ctx.lineDashOffset = -now / 18 + 40; path(); ctx.stroke(); ctx.setLineDash([]);
      } else if (w.type === 'waterfall') {
        const x = X(w.x), y = Y(w.y);
        ctx.fillStyle = pal.rock;
        poly([[x - 86, y + 196], [x - 60, y - 30], [x + 60, y - 30], [x + 86, y + 196]], pal.rock);
        poly([[x + 60, y - 30], [x + 86, y + 196], [x + 30, y + 196]], shade(pal.rock, 0.72));
        const grad = ctx.createLinearGradient(x, y, x, y + 196);
        grad.addColorStop(0, 'rgba(200,235,255,.95)'); grad.addColorStop(1, pal.water2);
        ctx.fillStyle = grad; ctx.fillRect(x - 36, y - 6, 72, 202);
        ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.lineWidth = 4; ctx.setLineDash([22, 16]);
        ctx.lineDashOffset = -now / 9;
        [-24, -8, 8, 24].forEach(o => { ctx.beginPath(); ctx.moveTo(x + o, y); ctx.lineTo(x + o, y + 192); ctx.stroke(); });
        ctx.setLineDash([]);
        for (let i = 0; i < 9; i++) { const t = (now / 700 + i / 9) % 1;
          ctx.fillStyle = 'rgba(255,255,255,' + (0.55 * (1 - t)) + ')';
          ctx.beginPath(); ctx.arc(x + Math.sin(i * 2.4) * 52 * t, y + 196 - t * 26, 7 + t * 15, 0, 7); ctx.fill(); }
        ctx.fillStyle = pal.foam; ctx.beginPath(); ctx.ellipse(x, y + 200, 76, 17, 0, 0, 7); ctx.fill();
      } else {
        const x = X(w.x), y = Y(w.y), frozen = w.type === 'frozenlake';
        ctx.fillStyle = pal.sand; ctx.beginPath(); ctx.ellipse(x, y, w.rx + 20, w.ry + 15, 0, 0, 7); ctx.fill();
        const grad = ctx.createRadialGradient(x - w.rx * 0.3, y - w.ry * 0.4, 20, x, y, w.rx);
        grad.addColorStop(0, frozen ? '#e6f4fc' : pal.water2);
        grad.addColorStop(1, frozen ? '#a9cfe8' : shade(pal.water, 0.72));
        ctx.fillStyle = grad; ctx.beginPath(); ctx.ellipse(x, y, w.rx, w.ry, 0, 0, 7); ctx.fill();
        ctx.strokeStyle = pal.foam; ctx.lineWidth = 3.5;
        ctx.beginPath(); ctx.ellipse(x, y, w.rx - 5, w.ry - 4, 0, 0, 7); ctx.stroke();
        if (frozen) {
          ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.lineWidth = 2.4;
          for (let i = 0; i < 9; i++) { const a = hash(w.x + i * 13) * Math.PI * 2;
            ctx.beginPath(); ctx.moveTo(x + Math.cos(a) * w.rx * 0.15, y + Math.sin(a) * w.ry * 0.15);
            ctx.lineTo(x + Math.cos(a) * w.rx * (0.5 + hash(i * 7) * 0.42), y + Math.sin(a) * w.ry * (0.5 + hash(i * 3) * 0.42)); ctx.stroke(); }
          ctx.fillStyle = 'rgba(255,255,255,.55)';
          ctx.beginPath(); ctx.ellipse(x - w.rx * 0.3, y - w.ry * 0.35, w.rx * 0.34, w.ry * 0.2, -0.4, 0, 7); ctx.fill();
        } else {
          // moving ripple arcs + sparkles
          ctx.strokeStyle = 'rgba(255,255,255,.5)'; ctx.lineWidth = 2.6;
          for (let i = 0; i < 6; i++) { const t = (now / 2600 + i / 6) % 1;
            ctx.globalAlpha = 0.55 * (1 - t);
            ctx.beginPath(); ctx.ellipse(x + Math.sin(i * 2.7) * w.rx * 0.4, y + Math.cos(i * 1.9) * w.ry * 0.4,
              16 + t * 58, (16 + t * 58) * 0.42, 0, 0, 7); ctx.stroke(); }
          ctx.globalAlpha = 1;
          ctx.fillStyle = 'rgba(255,255,255,.8)';
          for (let i = 0; i < Math.round(10 * detail()); i++) {
            const sx = x + Math.sin(now / 900 + i * 2.39) * w.rx * 0.72;
            const sy = y + Math.cos(now / 1100 + i * 1.71) * w.ry * 0.62;
            ctx.globalAlpha = 0.35 + 0.4 * Math.abs(Math.sin(now / 500 + i));
            ctx.beginPath(); ctx.arc(sx, sy, 2.2, 0, 7); ctx.fill(); }
          ctx.globalAlpha = 1;
          // lily pads
          for (let i = 0; i < 4; i++) { const lx = x + (hash(w.x + i * 17) * 1.3 - 0.65) * w.rx;
            const ly = y + (hash(w.y + i * 11) * 1.1 - 0.55) * w.ry;
            ctx.fillStyle = '#2f7a44'; ctx.beginPath(); ctx.ellipse(lx, ly, 15, 9, hash(i) * 3, 0.4, 6.6); ctx.fill();
            if (i === 0) { ctx.fillStyle = '#ff9ad5'; ctx.beginPath(); ctx.arc(lx, ly - 4, 5, 0, 7); ctx.fill(); } }
        }
        if (w.type === 'oasis') { ctx.font = '26px system-ui'; ctx.textAlign = 'center';
          ctx.fillText('🌴', x - w.rx * 0.85, y - w.ry * 0.55); ctx.fillText('🌴', x + w.rx * 0.88, y + w.ry * 0.45); }
      }
    }
  }

  function drawStoneG(s, X, Y) {
    const x = X(s.x), y = Y(s.y), now = performance.now();
    const pulse = 1 + Math.sin(now / 320 + s.x * 0.01) * 0.07;
    const glow = ctx.createRadialGradient(x, y - 44, 8, x, y - 44, 118 * pulse);
    glow.addColorStop(0, 'rgba(196,120,255,.5)'); glow.addColorStop(0.55, 'rgba(150,80,255,.2)');
    glow.addColorStop(1, 'rgba(150,80,255,0)');
    ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(x, y - 44, 118 * pulse, 0, 7); ctx.fill();
    drawShadow(x, y + 10, 52, 0.4);
    // rock base + side shards
    poly([[x - 52, y + 12], [x - 34, y - 16], [x + 34, y - 16], [x + 52, y + 12]], '#4a4258');
    poly([[x - 46, y + 8], [x - 58, y - 44], [x - 30, y - 8]], 'rgba(150,90,230,.85)');
    poly([[x + 46, y + 8], [x + 60, y - 56], [x + 30, y - 8]], 'rgba(170,110,250,.9)');
    // main crystal with facets
    const hgt = 118 * pulse;
    poly([[x, y - hgt], [x + 34, y - 34], [x + 18, y + 10], [x - 18, y + 10], [x - 34, y - 34]], '#7a3fd1');
    poly([[x, y - hgt], [x + 34, y - 34], [x + 6, y + 6]], '#9a5ce8');
    poly([[x, y - hgt], [x - 34, y - 34], [x - 6, y + 6]], '#5e2fa8');
    poly([[x, y - hgt], [x + 14, y - 40], [x, y + 4], [x - 14, y - 40]], 'rgba(224,200,255,.92)');
    ctx.strokeStyle = 'rgba(240,225,255,.85)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(x, y - hgt); ctx.lineTo(x, y + 6); ctx.stroke();
    // orbiting sparks
    for (let i = 0; i < Math.round(9 * detail()) + 3; i++) {
      const a = now / 750 + i * (Math.PI * 2 / 9);
      const ox = x + Math.cos(a) * 56, oy = y - 48 + Math.sin(a) * 30;
      ctx.fillStyle = 'rgba(220,180,255,' + (0.45 + 0.4 * Math.sin(now / 240 + i)) + ')';
      ctx.beginPath(); ctx.arc(ox, oy, 3.2, 0, 7); ctx.fill();
    }
    hpBarG(x, y - hgt - 24, 88, s.hp / s.maxHp, '#b45cff');
    text('💎 حجر متوهج لفل ' + s.lvl, x, y + 36, 'bold 15px system-ui', '#e6d6ff', 4);
    if (target === s.id) ringG(x, y + 6, 62);
  }
  function hpBarG(x, y, w, frac, color) {
    ctx.fillStyle = 'rgba(0,0,0,.68)'; rr(x - w / 2, y, w, 10, 5); ctx.fill();
    const fw = Math.max(0, Math.min(1, frac)) * (w - 4);
    if (fw > 2) { const g = ctx.createLinearGradient(x, y, x, y + 10);
      g.addColorStop(0, shade(color.startsWith('#') ? color : '#888888', 1.35)); g.addColorStop(1, color);
      ctx.fillStyle = g; rr(x - w / 2 + 2, y + 2, fw, 6, 3); ctx.fill(); }
    ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.lineWidth = 1; rr(x - w / 2, y, w, 10, 5); ctx.stroke();
  }
  function ringG(x, y, r) {
    const now = performance.now();
    ctx.strokeStyle = '#ffe27a'; ctx.lineWidth = 3.5; ctx.setLineDash([12, 8]);
    ctx.lineDashOffset = -now / 40;
    ctx.beginPath(); ctx.ellipse(x, y, r, r * 0.42, 0, 0, 7); ctx.stroke(); ctx.setLineDash([]);
    ctx.strokeStyle = 'rgba(255,226,122,.4)'; ctx.lineWidth = 8;
    ctx.beginPath(); ctx.ellipse(x, y, r, r * 0.42, 0, 0, 7); ctx.stroke();
  }

  // ---------- characters ----------
  const CLASS_LOOK = {
    warrior: { cloth: '#8a3b2a', cloth2: '#5e2718', trim: '#f2c14e', skin: '#e8b98f', hair: '#1c1410' },
    mage: { cloth: '#274a8f', cloth2: '#18305e', trim: '#9fd0ff', skin: '#f0c9a2', hair: '#3a3a4a' },
    assassin: { cloth: '#2b2b3a', cloth2: '#17171f', trim: '#c9a7ff', skin: '#e8b98f', hair: '#101014' },
    archer: { cloth: '#2f6b33', cloth2: '#1e4a22', trim: '#ffd76a', skin: '#e8b98f', hair: '#4a2f18' },
    shaman: { cloth: '#7a3b69', cloth2: '#522647', trim: '#ff9ad5', skin: '#f0c9a2', hair: '#2a1830' },
  };
  function drawPlayerG(p, X, Y) {
    const isMe = p.id === me.id;
    const m = track('p' + p.id, p.x, p.y);
    const fly = p.flyingMount ? -72 + Math.sin(performance.now() / 300) * 8 : 0;
    const x = X(p.x), y = Y(p.y) + fly;
    const S = 1.34; // bigger, clearer characters
    drawShadow(X(p.x), Y(p.y) + 10, p.mounted || p.flyingMount ? 52 : 27, 0.36);
    if (target === p.id) ringG(X(p.x), Y(p.y) + 8, 42);
    if (isMe) { ctx.strokeStyle = 'rgba(255,226,122,.55)'; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.ellipse(X(p.x), Y(p.y) + 9, 34, 14, 0, 0, 7); ctx.stroke(); }
    const horse = WORLD.HORSES.find(h => h.id === p.mounted);
    const flyM = WORLD.FLYING_MOUNTS.find(f => f.id === p.flyingMount);
    const gallop = m.moving > 0.08 ? Math.sin(m.phase * 1.7) : 0;
    if (horse) {
      const hy = y - 26 * S + gallop * 3;
      ctx.strokeStyle = shade(horse.color, 0.8); ctx.lineWidth = 8; ctx.lineCap = 'round';
      [[-34, 0], [-22, 2.6], [26, 1.3], [38, 3.9]].forEach(([lx, ph]) => {
        const sw = Math.sin(m.phase * 1.7 + ph) * 16 * m.moving;
        ctx.beginPath(); ctx.moveTo(x + lx, hy + 12);
        ctx.lineTo(x + lx + sw, hy + 40 - Math.abs(Math.cos(m.phase * 1.7 + ph)) * 8 * m.moving); ctx.stroke(); });
      ctx.strokeStyle = '#3a2a1a'; ctx.lineWidth = 10;
      ctx.beginPath(); ctx.moveTo(x - 52, hy - 14); ctx.quadraticCurveTo(x - 72, hy + 8, x - 64, hy + 38 + gallop * 5); ctx.stroke();
      const bg = ctx.createLinearGradient(x, hy - 26, x, hy + 24);
      bg.addColorStop(0, shade(horse.color, 1.22)); bg.addColorStop(1, shade(horse.color, 0.78));
      ctx.fillStyle = bg; ctx.beginPath(); ctx.ellipse(x, hy, 54, 26, 0, 0, 7); ctx.fill();
      ctx.fillStyle = '#a32626'; rr(x - 24, hy - 30, 48, 22, 7); ctx.fill(); // saddle blanket
      ctx.strokeStyle = '#f2c14e'; ctx.lineWidth = 2.5; rr(x - 24, hy - 30, 48, 22, 7); ctx.stroke();
      ctx.fillStyle = '#6e4a2a'; rr(x - 15, hy - 36, 30, 13, 5); ctx.fill();
      ctx.save(); ctx.translate(x + 50, hy - 26); ctx.rotate(-0.55);
      ctx.fillStyle = shade(horse.color, 1.1); rr(-13, -34, 26, 48, 11); ctx.fill(); ctx.restore();
      ctx.fillStyle = shade(horse.color, 1.15);
      ctx.beginPath(); ctx.ellipse(x + 72, hy - 52, 21, 12, 0.5, 0, 7); ctx.fill();
      poly([[x + 56, hy - 66], [x + 62, hy - 84], [x + 68, hy - 64]], shade(horse.color, 0.9));
      ctx.strokeStyle = '#2e2015'; ctx.lineWidth = 9;
      ctx.beginPath(); ctx.moveTo(x + 40, hy - 62); ctx.quadraticCurveTo(x + 30, hy - 30, x + 38, hy - 6); ctx.stroke();
      ctx.fillStyle = '#1c1410'; ctx.beginPath(); ctx.arc(x + 76, hy - 56, 3.4, 0, 7); ctx.fill();
      ctx.fillStyle = 'rgba(0,0,0,.35)'; ctx.beginPath(); ctx.arc(x + 90, hy - 44, 3, 0, 7); ctx.fill();
    }
    if (flyM) {
      const flap = Math.sin(performance.now() / 150) * 26;
      [-1, 1].forEach(side => {
        for (let i = 0; i < 4; i++) {
          ctx.fillStyle = shade(flyM.color, 1 - i * 0.09);
          ctx.beginPath();
          ctx.ellipse(x + side * (44 + i * 17), y - 34 - flap * (0.5 + i * 0.22) + i * 5, 34 - i * 3, 12, side * -0.42, 0, 7);
          ctx.fill(); }
      });
      const bg = ctx.createLinearGradient(x, y - 36, x, y + 8);
      bg.addColorStop(0, shade(flyM.color, 1.18)); bg.addColorStop(1, shade(flyM.color, 0.8));
      ctx.fillStyle = bg; ctx.beginPath(); ctx.ellipse(x, y - 16, 52, 22, 0, 0, 7); ctx.fill();
      poly([[x - 48, y - 22], [x - 88, y - 34 - flap * 0.4], [x - 84, y - 6], [x - 46, y - 8]], shade(flyM.color, 0.88));
      ctx.beginPath(); ctx.arc(x + 56, y - 36, 15, 0, 7); ctx.fillStyle = shade(flyM.color, 1.12); ctx.fill();
      poly([[x + 68, y - 40], [x + 94, y - 32], [x + 68, y - 26]], '#f2c14e');
      ctx.fillStyle = '#1c1410'; ctx.beginPath(); ctx.arc(x + 60, y - 40, 3.4, 0, 7); ctx.fill();
      if (flyM.id === 'phoenix') { ctx.fillStyle = 'rgba(255,150,50,.75)';
        ctx.beginPath(); ctx.arc(x + 56, y - 54, 8 + Math.sin(performance.now() / 160) * 2.5, 0, 7); ctx.fill(); }
    }
    const baseY = y - (horse || flyM ? 52 : 0);
    if (p.stealth) ctx.globalAlpha = 0.45;
    if (p.dead) ctx.globalAlpha = 0.55;
    const look = CLASS_LOOK[p.class] || CLASS_LOOK.warrior;
    const king = WORLD.KINGDOMS[p.kingdom || 'red'] || {};
    const rar = p.weaponRarity || (isMe && me.equipment && me.equipment.weapon && me.equipment.weapon.rarity);
    const rarCol = rar ? ((WORLD.RARITIES.find(r => r.id === rar) || {}).color || '#ddd') : '#dfe6ee';
    const bob = m.moving > 0.05 ? Math.abs(Math.sin(m.phase)) * 5 * m.moving : Math.sin(performance.now() / 900 + p.x) * 1.4;
    const lean = m.moving * 0.06 * m.face;
    ctx.save(); ctx.translate(x, baseY - bob); ctx.scale(m.face * S, S); ctx.rotate(lean);
    // legs (walk cycle) + boots; robe classes get a flowing skirt
    const legSwing = Math.sin(m.phase) * 13 * m.moving;
    if (p.class === 'mage' || p.class === 'shaman' || p.gender === 'female') {
      const sway = Math.sin(m.phase) * 3 * m.moving;
      poly([[-13, -34], [13, -34], [19 + sway, 2], [-19 + sway, 2]], look.cloth2);
      poly([[-13, -34], [0, -34], [2 + sway, 2], [-19 + sway, 2]], look.cloth);
      ctx.fillStyle = look.trim; ctx.fillRect(-19 + sway, -3, 38, 4);
    } else {
      ctx.strokeStyle = look.cloth2; ctx.lineWidth = 9; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(-6, -26); ctx.lineTo(-6 + legSwing, -2); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(7, -26); ctx.lineTo(7 - legSwing, -2); ctx.stroke();
      ctx.fillStyle = '#3a2a1a';
      rr(-13 + legSwing, -6, 15, 7, 3); ctx.fill(); rr(0 - legSwing, -6, 15, 7, 3); ctx.fill();
    }
    // torso: layered armor/robe with trim, belt, shoulder pads
    const tg = ctx.createLinearGradient(0, -58, 0, -20);
    tg.addColorStop(0, shade(look.cloth, 1.25)); tg.addColorStop(1, look.cloth2);
    ctx.fillStyle = tg;
    poly([[-14, -22], [-11, -56], [11, -56], [14, -22]], tg);
    ctx.strokeStyle = look.trim; ctx.lineWidth = 2.4;
    ctx.beginPath(); ctx.moveTo(-11, -56); ctx.lineTo(0, -42); ctx.lineTo(11, -56); ctx.stroke();
    ctx.fillStyle = '#4a2f18'; ctx.fillRect(-14, -27, 28, 7);
    ctx.fillStyle = '#ffd76a'; rr(-4, -26.5, 8, 6, 2); ctx.fill();
    if (p.class === 'warrior') { // chest plate + pauldrons
      ctx.fillStyle = '#9aa7b8'; poly([[-12, -54], [12, -54], [9, -32], [-9, -32]], '#9aa7b8');
      ctx.fillStyle = '#c3cedd'; poly([[-12, -54], [0, -54], [0, -32], [-9, -32]], '#c3cedd');
      ctx.strokeStyle = look.trim; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(0, -54); ctx.lineTo(0, -32); ctx.stroke();
      [-16, 16].forEach(sx => { ctx.fillStyle = '#aeb9ca';
        ctx.beginPath(); ctx.arc(sx, -54, 10, Math.PI, 0); ctx.fill();
        ctx.fillStyle = look.trim; ctx.fillRect(sx - 10, -55, 20, 3.4); });
    }
    if (p.class === 'assassin') { ctx.fillStyle = 'rgba(0,0,0,.4)';
      poly([[-11, -56], [11, -56], [14, -22], [-14, -22]], 'rgba(0,0,0,.25)');
      ctx.strokeStyle = look.trim; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(-11, -50); ctx.lineTo(11, -30); ctx.stroke(); }
    // arms: back arm + weapon arm with attack swing
    const atkFx = fx.filter(f => f.kind === 'attack' && Math.hypot(f.x - p.x, f.y - p.y) < 90)
      .sort((a, b) => b.born - a.born)[0];
    const swing = atkFx ? Math.sin(clamp((performance.now() - atkFx.born) / 300, 0, 1) * Math.PI) : 0;
    const armSwing = Math.sin(m.phase) * 8 * m.moving;
    ctx.strokeStyle = look.cloth; ctx.lineWidth = 8.5; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(-11, -52); ctx.lineTo(-19, -34 + armSwing * 0.6); ctx.stroke();
    ctx.fillStyle = look.skin; ctx.beginPath(); ctx.arc(-19, -33 + armSwing * 0.6, 5, 0, 7); ctx.fill();
    const handX = 17 + swing * 14, handY = -40 - swing * 16 - armSwing * 0.4;
    ctx.strokeStyle = look.cloth; ctx.beginPath(); ctx.moveTo(11, -52); ctx.lineTo(handX, handY); ctx.stroke();
    ctx.fillStyle = look.skin; ctx.beginPath(); ctx.arc(handX, handY, 5.2, 0, 7); ctx.fill();
    // weapons by class, colored by rarity with glow
    ctx.save(); ctx.translate(handX, handY); ctx.rotate(-0.5 - swing * 1.5);
    if (rar && rar !== 'common') { ctx.shadowColor = rarCol; ctx.shadowBlur = 14; }
    if (p.unarmed) {
      const fr = p.class === 'warrior' ? 8.5 : 6.5;
      ctx.fillStyle = p.class === 'warrior' ? '#c9972f' : look.skin;
      ctx.beginPath(); ctx.arc(4 + swing * 8, -2, fr, 0, 7); ctx.fill();
      ctx.strokeStyle = '#8a5a2a'; ctx.lineWidth = 2.4;
      ctx.beginPath(); ctx.arc(4 + swing * 8, -2, fr, 0, 7); ctx.stroke();
      ctx.fillStyle = p.class === 'warrior' ? '#c9972f' : look.skin;
      ctx.beginPath(); ctx.arc(-30, 4 - armSwing * 0.6, fr, 0, 7); ctx.fill();
    } else if (p.class === 'warrior') {
      ctx.fillStyle = '#4a2f18'; ctx.fillRect(-2.5, -4, 5, 13);
      ctx.fillStyle = '#ffd76a'; ctx.fillRect(-9, -7, 18, 4.5);
      const bg2 = ctx.createLinearGradient(0, -52, 0, -6);
      bg2.addColorStop(0, '#ffffff'); bg2.addColorStop(1, rarCol);
      poly([[-4.5, -7], [0, -56], [4.5, -7]], bg2);
      ctx.strokeStyle = 'rgba(90,110,140,.8)'; ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.moveTo(0, -52); ctx.lineTo(0, -8); ctx.stroke();
    } else if (p.class === 'assassin') {
      [[0, 0], [-34, 8]].forEach(([ox, oy], i) => {
        ctx.save(); ctx.translate(ox, oy); ctx.rotate(i ? 0.7 : 0);
        ctx.fillStyle = '#2a2a34'; ctx.fillRect(-2, -3, 4, 9);
        poly([[-3.4, -4], [0, -34], [3.4, -4]], rarCol); ctx.restore(); });
    } else if (p.class === 'archer') {
      ctx.rotate(0.55);
      ctx.strokeStyle = '#7a4a22'; ctx.lineWidth = 4.5;
      ctx.beginPath(); ctx.arc(6, -14, 34, -1.3, 1.3); ctx.stroke();
      ctx.strokeStyle = '#f5ead2'; ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(6 + Math.cos(-1.3) * 34, -14 + Math.sin(-1.3) * 34);
      ctx.lineTo(6 - swing * 10, -14);
      ctx.lineTo(6 + Math.cos(1.3) * 34, -14 + Math.sin(1.3) * 34); ctx.stroke();
      if (swing > 0.1) { ctx.strokeStyle = '#d9b48f'; ctx.lineWidth = 2.6;
        ctx.beginPath(); ctx.moveTo(6 - swing * 10, -14); ctx.lineTo(44, -14); ctx.stroke();
        poly([[44, -18], [54, -14], [44, -10]], '#e8eef5'); }
    } else { // mage / shaman staff with glowing orb
      ctx.strokeStyle = '#6e4a2a'; ctx.lineWidth = 4.5; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(-4, 22); ctx.lineTo(4, -46); ctx.stroke();
      const orbCol = p.class === 'shaman' ? '#ff9ad5' : '#7ab8ff';
      const og = ctx.createRadialGradient(4, -54, 2, 4, -54, 20);
      og.addColorStop(0, '#ffffff'); og.addColorStop(0.4, orbCol); og.addColorStop(1, 'rgba(120,180,255,0)');
      ctx.fillStyle = og; ctx.beginPath(); ctx.arc(4, -54, 20, 0, 7); ctx.fill();
      ctx.fillStyle = orbCol; ctx.beginPath();
      ctx.arc(4, -54, 7.5 + Math.sin(performance.now() / 220 + p.x) * 1.6, 0, 7); ctx.fill();
      ctx.strokeStyle = '#ffd76a'; ctx.lineWidth = 2.4;
      ctx.beginPath(); ctx.arc(4, -54, 11.5, 0, 7); ctx.stroke();
    }
    ctx.restore();
    // head: face, hair/hood/helmet by class, kingdom headband
    ctx.fillStyle = look.skin; ctx.beginPath(); ctx.arc(0, -68, 13, 0, 7); ctx.fill();
    ctx.fillStyle = 'rgba(232,140,120,.5)';
    ctx.beginPath(); ctx.arc(-7, -63, 3.4, 0, 7); ctx.arc(8, -63, 3.4, 0, 7); ctx.fill();
    ctx.fillStyle = '#241a12';
    ctx.beginPath(); ctx.arc(-4.5, -68, 1.9, 0, 7); ctx.arc(5.5, -68, 1.9, 0, 7); ctx.fill();
    ctx.strokeStyle = 'rgba(90,50,30,.8)'; ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.arc(0.5, -62, 4, 0.25, Math.PI - 0.25); ctx.stroke();
    if (p.class === 'mage' || p.class === 'shaman') { // pointed hat / hood
      poly([[-15, -74], [2, -108], [15, -74]], look.cloth);
      poly([[2, -108], [15, -74], [2, -74]], look.cloth2);
      ctx.fillStyle = look.trim; ctx.beginPath(); ctx.ellipse(0, -73, 17, 5, 0, 0, 7); ctx.fill();
      ctx.beginPath(); ctx.arc(2, -108, 4, 0, 7); ctx.fill();
    } else if (p.class === 'assassin') { // hood + mask
      ctx.fillStyle = look.cloth2;
      ctx.beginPath(); ctx.arc(0, -70, 15.5, Math.PI * 0.95, Math.PI * 2.05); ctx.fill();
      ctx.fillRect(-15.5, -72, 31, 7);
      ctx.fillStyle = 'rgba(20,20,28,.92)'; ctx.fillRect(-11, -64, 22, 9);
    } else if (p.class === 'warrior') { // helmet with plume
      ctx.fillStyle = '#aeb9ca'; ctx.beginPath(); ctx.arc(0, -70, 14.5, Math.PI, 0); ctx.fill();
      ctx.fillRect(-14.5, -71, 29, 5);
      ctx.strokeStyle = king.color || '#c23b2a'; ctx.lineWidth = 6; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(-2, -84); ctx.quadraticCurveTo(-14, -92, -20, -78); ctx.stroke();
    } else { // archer hair + feather
      ctx.fillStyle = look.hair; ctx.beginPath(); ctx.arc(0, -72, 13.5, Math.PI, 0); ctx.fill();
      ctx.fillRect(-13.5, -73, 6, p.gender === 'female' ? 30 : 12);
      ctx.strokeStyle = '#57d977'; ctx.lineWidth = 3.4;
      ctx.beginPath(); ctx.moveTo(9, -80); ctx.quadraticCurveTo(20, -92, 26, -90); ctx.stroke();
    }
    if (p.gender === 'female' && p.class !== 'mage' && p.class !== 'shaman' && p.class !== 'assassin') {
      ctx.fillStyle = look.hair; ctx.fillRect(-15, -74, 7, 34); ctx.fillRect(9, -74, 6, 26);
    }
    ctx.fillStyle = king.color || '#c23b2a'; ctx.fillRect(-13, -77, 26, 4.6); // kingdom headband
    ctx.restore();
    ctx.globalAlpha = 1;
    // shoulder pet
    const pet = WORLD.PETS.find(q => q.id === p.pet);
    if (pet) {
      const px = x - 34, py = baseY - 96 + Math.sin(performance.now() / 260 + p.x) * 5;
      const pg = ctx.createRadialGradient(px, py, 2, px, py, 30);
      pg.addColorStop(0, 'rgba(255,215,106,.5)'); pg.addColorStop(1, 'rgba(255,215,106,0)');
      ctx.fillStyle = pg; ctx.beginPath(); ctx.arc(px, py, 30, 0, 7); ctx.fill();
      const flap = Math.sin(performance.now() / 130) * 6;
      ctx.fillStyle = shade(pet.color, 0.85);
      ctx.beginPath(); ctx.ellipse(px - 15, py - 6 - flap, 14, 6, -0.6, 0, 7); ctx.fill();
      ctx.beginPath(); ctx.ellipse(px + 15, py - 6 - flap, 14, 6, 0.6, 0, 7); ctx.fill();
      ctx.fillStyle = pet.color; ctx.beginPath(); ctx.arc(px, py, 12, 0, 7); ctx.fill();
      ctx.fillStyle = shade(pet.color, 1.3); ctx.beginPath(); ctx.arc(px - 4, py - 5, 6, 0, 7); ctx.fill();
      poly([[px - 8, py - 10], [px - 12, py - 20], [px - 3, py - 13]], pet.color);
      poly([[px + 8, py - 10], [px + 12, py - 20], [px + 3, py - 13]], pet.color);
      ctx.fillStyle = '#1c1410';
      ctx.beginPath(); ctx.arc(px - 4, py - 1, 2, 0, 7); ctx.arc(px + 4.5, py - 1, 2, 0, 7); ctx.fill();
    }
    hpBarG(x, baseY - 132, 76, p.hp / p.maxHp, isMe ? '#57d977' : '#e03a3a');
    text((p.dead ? '💀 ' : '') + p.name + ' (' + p.level + ')', x, baseY - 140,
      'bold 17px system-ui', isMe ? '#ffe27a' : '#ffffff', 4.5);
  }

  // ---------- monsters ----------
  const HUMANOID = ['bandit', 'darkbandit', 'frostbandit', 'frostlord', 'desertbandit', 'dunelord'];
  function drawMonsterG(m, X, Y) {
    const t = WORLD.MONSTERS[m.type];
    const mo = track('m' + m.id, m.x, m.y);
    const bob = m.flying ? Math.sin(performance.now() / 240 + m.x) * 10 - 56 : 0;
    const x = X(m.x), y = Y(m.y) + bob;
    const s = t.size * 1.42;
    drawShadow(X(m.x), Y(m.y) + 10, s * 1.15, m.flying ? 0.22 : 0.36);
    if (target === m.id) ringG(X(m.x), Y(m.y) + 8, s + 24);
    const flash = performance.now() - (hitFlash[m.id] || 0) < 130;
    const col = flash ? '#ffffff' : t.color;
    const dark = flash ? '#e8e8e8' : shade(t.color, 0.72);
    const light = flash ? '#ffffff' : shade(t.color, 1.28);
    ctx.save(); ctx.translate(x, y); ctx.scale(mo.face, 1);
    if (m.flying) {
      const flap = Math.sin(performance.now() / 120 + m.x) * s * 0.55;
      [-1, 1].forEach(side => {
        for (let i = 0; i < 3; i++) {
          ctx.fillStyle = i % 2 ? dark : col;
          ctx.beginPath();
          ctx.ellipse(side * (s * 0.7 + i * s * 0.42), -s * 0.35 - flap * (0.5 + i * 0.3) + i * 4,
            s * 0.62, s * 0.24, side * -0.45, 0, 7); ctx.fill(); }
      });
      const bg = ctx.createLinearGradient(0, -s, 0, s * 0.6);
      bg.addColorStop(0, light); bg.addColorStop(1, dark);
      ctx.fillStyle = bg; ctx.beginPath(); ctx.ellipse(0, -s * 0.25, s * 0.95, s * 0.62, 0, 0, 7); ctx.fill();
      ctx.beginPath(); ctx.arc(s * 0.85, -s * 0.62, s * 0.44, 0, 7); ctx.fillStyle = light; ctx.fill();
      poly([[s * 1.2, -s * 0.72], [s * 1.72, -s * 0.5], [s * 1.18, -s * 0.34]], '#f2c14e');
      poly([[-s * 0.85, -s * 0.4], [-s * 1.5, -s * 0.75], [-s * 1.42, -s * 0.1], [-s * 0.8, -s * 0.05]], dark);
      ctx.fillStyle = '#ffdf6b'; ctx.beginPath(); ctx.arc(s * 0.98, -s * 0.72, 3.6, 0, 7); ctx.fill();
      ctx.fillStyle = '#1c1410'; ctx.beginPath(); ctx.arc(s * 1.02, -s * 0.72, 1.9, 0, 7); ctx.fill();
      if (m.type === 'cave_wraith') { ctx.globalAlpha = 0.75;
        ctx.fillStyle = 'rgba(180,220,255,.5)';
        ctx.beginPath(); ctx.ellipse(0, s * 0.3, s * 0.7, s * 0.5, 0, 0, 7); ctx.fill(); ctx.globalAlpha = 1; }
    } else if (HUMANOID.includes(m.type)) {
      const S = s / 19 * 1.15;
      const legSwing = Math.sin(mo.phase) * 11 * mo.moving;
      ctx.strokeStyle = dark; ctx.lineWidth = 9 * S; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(-6 * S, -24 * S); ctx.lineTo(-6 * S + legSwing, 0); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(7 * S, -24 * S); ctx.lineTo(7 * S - legSwing, 0); ctx.stroke();
      const tg = ctx.createLinearGradient(0, -56 * S, 0, -20 * S);
      tg.addColorStop(0, light); tg.addColorStop(1, dark);
      ctx.fillStyle = tg; poly([[-14 * S, -20 * S], [-11 * S, -54 * S], [11 * S, -54 * S], [14 * S, -20 * S]], tg);
      ctx.fillStyle = '#3a2a1a'; ctx.fillRect(-14 * S, -27 * S, 28 * S, 6 * S);
      ctx.strokeStyle = col; ctx.lineWidth = 8.5 * S;
      ctx.beginPath(); ctx.moveTo(-11 * S, -50 * S); ctx.lineTo(-20 * S, -32 * S); ctx.stroke();
      const swing = m.aggro ? Math.sin(performance.now() / 260 + m.x) * 0.5 + 0.5 : 0;
      ctx.beginPath(); ctx.moveTo(11 * S, -50 * S); ctx.lineTo(20 * S, -38 * S - swing * 10 * S); ctx.stroke();
      ctx.save(); ctx.translate(20 * S, -38 * S - swing * 10 * S); ctx.rotate(-0.7 - swing * 0.9);
      ctx.strokeStyle = '#dfe6ee'; ctx.lineWidth = 4.5 * S;
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, -38 * S); ctx.stroke();
      ctx.fillStyle = '#ffd76a'; ctx.fillRect(-8 * S, -3 * S, 16 * S, 4 * S); ctx.restore();
      ctx.fillStyle = '#d9a877'; ctx.beginPath(); ctx.arc(0, -66 * S, 12.5 * S, 0, 7); ctx.fill();
      ctx.fillStyle = dark; ctx.beginPath(); ctx.arc(0, -70 * S, 13 * S, Math.PI, 0); ctx.fill();
      ctx.fillRect(-13 * S, -71 * S, 26 * S, 5 * S);
      ctx.fillStyle = 'rgba(20,16,12,.9)'; ctx.fillRect(-10 * S, -62 * S, 20 * S, 8 * S); // mask
      ctx.fillStyle = '#ff5a5a';
      ctx.beginPath(); ctx.arc(-4 * S, -67 * S, 1.9 * S, 0, 7); ctx.arc(5 * S, -67 * S, 1.9 * S, 0, 7); ctx.fill();
      if (m.boss || m.type.includes('lord')) { ctx.fillStyle = '#ffd76a';
        poly([[-11 * S, -78 * S], [-11 * S, -90 * S], [-5 * S, -82 * S], [0, -93 * S], [5 * S, -82 * S], [11 * S, -90 * S], [11 * S, -78 * S]], '#ffd76a'); }
    } else if (m.type === 'scorpion' || m.type === 'blackscorpion') {
      ctx.strokeStyle = dark; ctx.lineWidth = 5; ctx.lineCap = 'round';
      for (let i = 0; i < 4; i++) [-1, 1].forEach(side => {
        const lx = -s * 0.7 + i * s * 0.45;
        const step = Math.sin(mo.phase * 1.6 + i * 1.7 + (side > 0 ? 3 : 0)) * 6 * mo.moving;
        ctx.beginPath(); ctx.moveTo(lx, -s * 0.3);
        ctx.quadraticCurveTo(lx + side * s * 0.5, -s * 0.55, lx + side * s * 0.85 + step, 2); ctx.stroke(); });
      const bg = ctx.createLinearGradient(0, -s, 0, 0);
      bg.addColorStop(0, light); bg.addColorStop(1, dark);
      ctx.fillStyle = bg; ctx.beginPath(); ctx.ellipse(0, -s * 0.42, s * 1.05, s * 0.55, 0, 0, 7); ctx.fill();
      ctx.strokeStyle = dark; ctx.lineWidth = 3;
      [-0.5, -0.15, 0.2, 0.55].forEach(o => { ctx.beginPath();
        ctx.moveTo(o * s, -s * 0.9); ctx.lineTo(o * s, -s * 0.05); ctx.stroke(); });
      // claws
      [-1, 1].forEach(side => { ctx.fillStyle = col;
        ctx.beginPath(); ctx.ellipse(s * 1.15, -s * 0.35 + side * s * 0.34, s * 0.42, s * 0.26, side * 0.5, 0, 7); ctx.fill();
        poly([[s * 1.42, -s * 0.35 + side * s * 0.34], [s * 1.78, -s * 0.5 + side * s * 0.5], [s * 1.5, -s * 0.18 + side * s * 0.3]], dark); });
      // tail + stinger
      ctx.strokeStyle = col; ctx.lineWidth = 9;
      ctx.beginPath(); ctx.moveTo(-s * 0.95, -s * 0.5);
      ctx.quadraticCurveTo(-s * 1.7, -s * 1.15, -s * 1.15, -s * 1.75); ctx.stroke();
      poly([[-s * 1.15, -s * 1.95], [-s * 0.92, -s * 1.6], [-s * 1.34, -s * 1.58]], '#7dd957');
      ctx.fillStyle = '#ffdf6b';
      ctx.beginPath(); ctx.arc(s * 0.82, -s * 0.62, 3.2, 0, 7); ctx.arc(s * 0.6, -s * 0.78, 2.6, 0, 7); ctx.fill();
    } else if (m.type === 'cave_spider') {
      ctx.strokeStyle = dark; ctx.lineWidth = 5.5; ctx.lineCap = 'round';
      for (let i = 0; i < 4; i++) [-1, 1].forEach(side => {
        const step = Math.sin(mo.phase * 1.8 + i * 1.6 + (side > 0 ? 3 : 0)) * 7 * mo.moving;
        ctx.beginPath(); ctx.moveTo(side * s * 0.3, -s * 0.45);
        ctx.quadraticCurveTo(side * s * 1.25, -s * 1.05, side * s * 1.55 + step, 2); ctx.stroke(); });
      const bg = ctx.createRadialGradient(-s * 0.3, -s * 0.9, 4, 0, -s * 0.5, s * 1.2);
      bg.addColorStop(0, light); bg.addColorStop(1, dark);
      ctx.fillStyle = bg; ctx.beginPath(); ctx.ellipse(-s * 0.35, -s * 0.55, s * 0.95, s * 0.72, 0, 0, 7); ctx.fill();
      ctx.beginPath(); ctx.arc(s * 0.62, -s * 0.5, s * 0.5, 0, 7); ctx.fillStyle = col; ctx.fill();
      ctx.fillStyle = '#ff5a5a';
      [[0.78, -0.62], [0.95, -0.52], [0.72, -0.4], [0.92, -0.34]].forEach(([ox, oy]) => {
        ctx.beginPath(); ctx.arc(ox * s, oy * s, 3, 0, 7); ctx.fill(); });
      poly([[s * 0.95, -s * 0.3], [s * 1.3, -s * 0.08], [s * 0.82, -s * 0.16]], '#e8eef5');
      poly([[s * 0.7, -s * 0.22], [s * 0.95, s * 0.02], [s * 0.55, -s * 0.1]], '#e8eef5');
    } else if (t.size >= 32) { // golems + cave bosses: rocky giants
      const breathe = Math.sin(performance.now() / 700 + m.x) * 2;
      ctx.fillStyle = dark;
      rr(-s * 0.62, -s * 0.75, s * 0.42, s * 0.78, 9); ctx.fill();
      rr(s * 0.22, -s * 0.75, s * 0.42, s * 0.78, 9); ctx.fill();
      const bg = ctx.createLinearGradient(0, -s * 2.1, 0, -s * 0.5);
      bg.addColorStop(0, light); bg.addColorStop(1, dark);
      poly([[-s * 0.95, -s * 0.65], [-s * 0.8, -s * 1.75 + breathe], [s * 0.8, -s * 1.75 + breathe], [s * 0.95, -s * 0.65]], bg);
      poly([[0, -s * 1.75 + breathe], [s * 0.8, -s * 1.75 + breathe], [s * 0.95, -s * 0.65], [0, -s * 0.65]], 'rgba(0,0,0,.18)');
      ctx.strokeStyle = 'rgba(0,0,0,.35)'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(-s * 0.5, -s * 1.4); ctx.lineTo(-s * 0.15, -s * 1.05); ctx.lineTo(-s * 0.42, -s * 0.8); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(s * 0.45, -s * 1.55); ctx.lineTo(s * 0.2, -s * 1.15); ctx.stroke();
      // glowing core + eyes
      const core = ctx.createRadialGradient(0, -s * 1.22, 2, 0, -s * 1.22, s * 0.42);
      core.addColorStop(0, '#ffffff'); core.addColorStop(0.35, m.boss ? '#ff8a3d' : '#7ab8ff');
      core.addColorStop(1, 'rgba(255,140,60,0)');
      ctx.fillStyle = core; ctx.beginPath(); ctx.arc(0, -s * 1.22, s * 0.42, 0, 7); ctx.fill();
      // arms + fists
      const swing = m.aggro ? Math.sin(performance.now() / 420 + m.x) * s * 0.16 : 0;
      ctx.fillStyle = col;
      rr(-s * 1.42, -s * 1.7 + breathe, s * 0.48, s * 1.15, 14); ctx.fill();
      rr(s * 0.94, -s * 1.7 + breathe - swing, s * 0.48, s * 1.15, 14); ctx.fill();
      ctx.fillStyle = dark;
      ctx.beginPath(); ctx.arc(-s * 1.18, -s * 0.48, s * 0.34, 0, 7); ctx.fill();
      ctx.beginPath(); ctx.arc(s * 1.18, -s * 0.48 - swing, s * 0.34, 0, 7); ctx.fill();
      // head + crown horns for bosses
      ctx.fillStyle = col; rr(-s * 0.42, -s * 2.28 + breathe, s * 0.84, s * 0.62, 10); ctx.fill();
      if (m.boss) { poly([[-s * 0.42, -s * 2.2], [-s * 0.78, -s * 2.75], [-s * 0.12, -s * 2.34]], '#e8dcc2');
        poly([[s * 0.42, -s * 2.2], [s * 0.78, -s * 2.75], [s * 0.12, -s * 2.34]], '#e8dcc2'); }
      ctx.fillStyle = '#ffb52e';
      ctx.beginPath(); ctx.arc(-s * 0.18, -s * 2.02 + breathe, 4.4, 0, 7);
      ctx.arc(s * 0.18, -s * 2.02 + breathe, 4.4, 0, 7); ctx.fill();
      ctx.fillStyle = '#1c1410'; ctx.fillRect(-s * 0.2, -s * 1.84 + breathe, s * 0.4, 5);
    } else { // quadrupeds: dogs, wolves, boars, bears, tigers, lions...
      const run = mo.moving;
      const bodyBob = Math.abs(Math.sin(mo.phase * 1.5)) * 4 * run;
      ctx.strokeStyle = dark; ctx.lineWidth = 7.5; ctx.lineCap = 'round';
      [[-0.72, 0], [-0.5, 2.8], [0.52, 1.4], [0.74, 4.2]].forEach(([lx, ph]) => {
        const sw = Math.sin(mo.phase * 1.5 + ph) * s * 0.5 * run;
        ctx.beginPath(); ctx.moveTo(lx * s, -s * 0.42 - bodyBob);
        ctx.lineTo(lx * s + sw, -Math.abs(Math.cos(mo.phase * 1.5 + ph)) * 7 * run); ctx.stroke();
        ctx.fillStyle = dark; ctx.beginPath();
        ctx.ellipse(lx * s + sw + 4, -Math.abs(Math.cos(mo.phase * 1.5 + ph)) * 7 * run - 1, 7, 4, 0, 0, 7); ctx.fill(); });
      // tail
      ctx.strokeStyle = col; ctx.lineWidth = 8;
      const wag = Math.sin(performance.now() / 300 + m.x) * 6;
      ctx.beginPath(); ctx.moveTo(-s * 1.05, -s * 0.72 - bodyBob);
      ctx.quadraticCurveTo(-s * 1.5, -s * 0.95 + wag, -s * 1.62, -s * 0.55 + wag); ctx.stroke();
      // body with gradient + belly
      const bg = ctx.createLinearGradient(0, -s * 1.25, 0, -s * 0.2);
      bg.addColorStop(0, light); bg.addColorStop(0.65, col); bg.addColorStop(1, dark);
      ctx.fillStyle = bg;
      ctx.beginPath(); ctx.ellipse(0, -s * 0.68 - bodyBob, s * 1.18, s * 0.62, 0, 0, 7); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,.22)';
      ctx.beginPath(); ctx.ellipse(s * 0.1, -s * 0.42 - bodyBob, s * 0.85, s * 0.3, 0, 0, 7); ctx.fill();
      if (m.type === 'tiger' || m.type === 'whitetiger') { ctx.strokeStyle = 'rgba(30,20,14,.75)'; ctx.lineWidth = 5;
        [-0.65, -0.3, 0.05, 0.4].forEach(o => { ctx.beginPath();
          ctx.moveTo(o * s, -s * 1.22 - bodyBob); ctx.quadraticCurveTo((o + 0.08) * s, -s * 0.8 - bodyBob, o * s, -s * 0.4 - bodyBob); ctx.stroke(); }); }
      if (m.type === 'lion') { ctx.fillStyle = '#8a5a22';
        ctx.beginPath(); ctx.arc(s * 0.95, -s * 0.92 - bodyBob, s * 0.72, 0, 7); ctx.fill();
        ctx.fillStyle = '#a8732e';
        for (let i = 0; i < 9; i++) { const a = i / 9 * Math.PI * 2;
          ctx.beginPath(); ctx.arc(s * 0.95 + Math.cos(a) * s * 0.66, -s * 0.92 - bodyBob + Math.sin(a) * s * 0.66, s * 0.24, 0, 7); ctx.fill(); } }
      // head, snout, ears, eye, fangs/tusks
      const hx = s * 1.08, hy = -s * 0.95 - bodyBob;
      ctx.fillStyle = col; ctx.beginPath(); ctx.arc(hx, hy, s * 0.52, 0, 7); ctx.fill();
      ctx.fillStyle = light; ctx.beginPath(); ctx.ellipse(hx + s * 0.42, hy + s * 0.16, s * 0.36, s * 0.26, 0, 0, 7); ctx.fill();
      ctx.fillStyle = '#2a1c12'; ctx.beginPath(); ctx.arc(hx + s * 0.74, hy + s * 0.08, s * 0.11, 0, 7); ctx.fill();
      poly([[hx - s * 0.34, hy - s * 0.36], [hx - s * 0.26, hy - s * 0.78], [hx - s * 0.02, hy - s * 0.44]], dark);
      poly([[hx + s * 0.08, hy - s * 0.46], [hx + s * 0.24, hy - s * 0.82], [hx + s * 0.36, hy - s * 0.4]], dark);
      ctx.fillStyle = '#ffdf6b'; ctx.beginPath(); ctx.arc(hx + s * 0.2, hy - s * 0.14, 3.8, 0, 7); ctx.fill();
      ctx.fillStyle = '#1c1410'; ctx.beginPath(); ctx.arc(hx + s * 0.24, hy - s * 0.14, 2, 0, 7); ctx.fill();
      ctx.strokeStyle = 'rgba(20,12,8,.85)'; ctx.lineWidth = 3.4;
      ctx.beginPath(); ctx.moveTo(hx + s * 0.02, hy - s * 0.3); ctx.lineTo(hx + s * 0.34, hy - s * 0.2); ctx.stroke(); // angry brow
      if (['wolf', 'blackwolf', 'snowwolf', 'whitewolf', 'tiger', 'whitetiger', 'hyena', 'jackal'].includes(m.type)) {
        poly([[hx + s * 0.5, hy + s * 0.34], [hx + s * 0.62, hy + s * 0.62], [hx + s * 0.36, hy + s * 0.36]], '#ffffff'); }
      if (m.type === 'boar' || m.type === 'warthog' || m.type === 'icetusk') {
        poly([[hx + s * 0.55, hy + s * 0.3], [hx + s * 0.95, hy - s * 0.18], [hx + s * 0.34, hy + s * 0.2]], '#f5ead2');
        ctx.strokeStyle = dark; ctx.lineWidth = 5;
        for (let i = 0; i < 5; i++) { ctx.beginPath();
          ctx.moveTo(-s * 0.5 + i * s * 0.3, -s * 1.24 - bodyBob);
          ctx.lineTo(-s * 0.42 + i * s * 0.3, -s * 1.48 - bodyBob); ctx.stroke(); } }
      if (m.type === 'bear' || m.type === 'polarbear') {
        ctx.fillStyle = dark;
        ctx.beginPath(); ctx.arc(hx - s * 0.3, hy - s * 0.44, s * 0.2, 0, 7); ctx.fill();
        ctx.beginPath(); ctx.arc(hx + s * 0.28, hy - s * 0.46, s * 0.2, 0, 7); ctx.fill(); }
    }
    ctx.restore();
    const labelY = y - (t.size >= 32 && !m.flying ? s * 2.5 : s * 1.75) - 16;
    hpBarG(x, labelY + 8, Math.max(64, s * 2.1), m.hp / m.maxHp, '#e03a3a');
    text((m.aggro ? '❗' : '') + (m.boss ? '👑 ' : '') + t.ar + ' ' + m.lvl +
      (m.phase ? ' مرحلة ' + (m.phase + 1) : ''), x, labelY,
      'bold 15px system-ui', '#ffffff', 4.5);
  }

  // full-scale maps seen from above: the real footprint of a hall, tower or wall
  function drawRoofG(s, map, king) {
    const house = map.buildings.find(b => b.x === s.x && b.y === s.y), w = s.hw * 2 + 30, h = s.hh * 2 + 30;
    ctx.save(); ctx.translate(s.x, s.y); ctx.rotate(-s.a);
    ctx.fillStyle = 'rgba(0,0,0,.28)'; ctx.fillRect(-w / 2 + 12, -h / 2 + 16, w, h);
    ctx.fillStyle = king.roofDark; ctx.fillRect(-w / 2, -h / 2, w, h / 2); ctx.fillStyle = king.roof; ctx.fillRect(-w / 2, 0, w, h / 2);
    ctx.strokeStyle = 'rgba(0,0,0,.22)'; ctx.lineWidth = 3; ctx.beginPath();
    for (let x = -w / 2 + 22; x < w / 2; x += 22) { ctx.moveTo(x, -h / 2); ctx.lineTo(x, h / 2); } ctx.stroke();
    ctx.strokeStyle = '#2c1a12'; ctx.lineWidth = 9; ctx.beginPath(); ctx.moveTo(-w / 2, 0); ctx.lineTo(w / 2, 0); ctx.stroke();
    if (house) { ctx.fillStyle = '#5a3a20'; ctx.fillRect(-46, h / 2 - 8, 92, 26); }
    ctx.restore();
    const shop = house && WORLD.SHOPS[house.type], name = house && (house.ar || (shop && shop.ar));
    if (name) text(name, house.door.x, house.door.y + 12, 'bold 22px system-ui', '#ffe9b0', 5);
  }

  // ---------- main draw ----------
  function drawG() {
    requestAnimationFrame(drawG);
    if (window.DECK_FRAME && !window.DECK_FRAME.should('game')) return;
    if (window.THREE3D && THREE3D.active) {
      // 3D layer renders the world; here only prune fx/particles/damage
      // numbers and keep the minimap alive.
      const now3 = performance.now();
      fx = fx.filter(f => now3 - f.born < (f.kind === 'bosswarn' ? 1300 : 750));
      particles = particles.filter(pt => now3 - pt.born < pt.life);
      dmgNums = dmgNums.filter(d => now3 - d.born < 1000);
      if (state && me) drawMinimapG(WORLD.MAPS[me.map]);
      return;
    }
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.fillStyle = '#1d2b18'; ctx.fillRect(0, 0, W, H);
    if (!state || !me) {
      // animated title backdrop instead of flat color
      const grad = ctx.createLinearGradient(0, 0, 0, H);
      grad.addColorStop(0, '#2a1a2e'); grad.addColorStop(0.55, '#5e2718'); grad.addColorStop(1, '#24351f');
      ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = 'rgba(255,215,106,.9)';
      for (let i = 0; i < 70; i++) { ctx.globalAlpha = 0.3 + 0.6 * Math.abs(Math.sin(performance.now() / 900 + i));
        ctx.beginPath(); ctx.arc(hash(i * 3) * W, hash(i * 7) * H * 0.55, 1.8, 0, 7); ctx.fill(); }
      ctx.globalAlpha = 1;
      ctx.fillStyle = 'rgba(20,26,18,.92)';
      ctx.beginPath(); ctx.moveTo(0, H);
      for (let i = 0; i <= 8; i++) ctx.lineTo(W * i / 8, H * (0.78 - hash(i * 5) * 0.14));
      ctx.lineTo(W, H); ctx.closePath(); ctx.fill();
      text('🏯 الممالك الثلاث', W / 2, H * 0.34, 'bold 44px system-ui', '#f2c14e', 6);
      text('ثلاث ممالك · خمسة كلاسات · كروس بلاي', W / 2, H * 0.34 + 42, 'bold 19px system-ui', '#ffe9b0', 4);
      return;
    }
    const map = WORLD.MAPS[me.map];
    const king = WORLD.KINGDOMS[map.kingdom || 'red'];
    const pal = PAL[map.terrain || 'green'];
    const now = performance.now();
    shakeMag *= 0.86; if (shakeMag < 0.15) shakeMag = 0;
    const shX = shakeMag ? (Math.random() - 0.5) * 2 * shakeMag : 0;
    const shY = shakeMag ? (Math.random() - 0.5) * 2 * shakeMag : 0;
    // closer camera (zoom) — characters/buildings read much bigger on TV
    const zoom = G.zoom;
    const viewW = W / zoom, viewH = H / zoom;
    const camX = me.x - viewW / 2 + shX / zoom, camY = me.y - viewH / 2 + shY / zoom;
    const X = x => (x - camX) * zoom, Y = y => (y - camY) * zoom;
    ctx.save(); ctx.scale(zoom, zoom); ctx.translate(-camX, -camY);
    const Xw = x => x, Yw = y => y; // world-space drawing inside transform
    const vx0 = camX - 160, vy0 = camY - 220, vx1 = camX + viewW + 160, vy1 = camY + viewH + 160;
    const visible = (x, y, pad) => x > vx0 - (pad || 0) && x < vx1 + (pad || 0) && y > vy0 - (pad || 0) && y < vy1 + (pad || 0);

    // ground texture (pattern anchored to world coords)
    ctx.fillStyle = pal.ground; ctx.fillRect(vx0, vy0, vx1 - vx0, vy1 - vy0);
    ctx.save();
    ctx.translate(Math.floor(vx0 / 256) * 256, Math.floor(vy0 / 256) * 256);
    ctx.fillStyle = groundPattern(map.terrain, 'ground');
    ctx.fillRect(0, 0, (vx1 - vx0) + 512, (vy1 - vy0) + 512);
    ctx.restore();
    // soft terrain undulation patches
    ctx.globalAlpha = 0.16;
    for (let i = 0; i < 26; i++) {
      const px = hash(i * 13 + map.treeSeed) * map.w, py = hash(i * 29 + map.treeSeed) * map.h;
      if (!visible(px, py, 320)) continue;
      ctx.fillStyle = i % 2 ? pal.ground3 : pal.dirt;
      ctx.beginPath(); ctx.ellipse(px, py, 210 + hash(i) * 160, 120 + hash(i * 3) * 80, hash(i * 7) * 3, 0, 7); ctx.fill();
    }
    ctx.globalAlpha = 1;
    // map border: dark treeline / cliff edge
    ctx.strokeStyle = 'rgba(0,0,0,.45)'; ctx.lineWidth = 26; ctx.strokeRect(0, 0, map.w, map.h);
    ctx.strokeStyle = pal.dirt; ctx.lineWidth = 5; ctx.strokeRect(14, 14, map.w - 28, map.h - 28);

    // village: cobbled ground, streets, plaza medallion
    const v = map.village;
    if (map.buildings.length || map.warGround) {
      ctx.save();
      ctx.beginPath(); ctx.arc(v.x, v.y, v.r, 0, 7); ctx.clip();
      ctx.fillStyle = groundPattern(map.terrain, 'street');
      ctx.fillRect(v.x - v.r, v.y - v.r, v.r * 2, v.r * 2);
      ctx.restore();
      ctx.strokeStyle = pal.plazaLine; ctx.lineWidth = 7;
      ctx.beginPath(); ctx.arc(v.x, v.y, v.r, 0, 7); ctx.stroke();
      // main streets (cobbled, edged)
      const street = (x, y, w, h) => {
        ctx.save(); ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
        ctx.fillStyle = groundPattern(map.terrain, 'plaza'); ctx.fillRect(x, y, w, h); ctx.restore();
        ctx.strokeStyle = 'rgba(90,64,36,.55)'; ctx.lineWidth = 4; ctx.strokeRect(x, y, w, h); };
      street(v.x - 112, v.y - v.r, 224, v.r * 2);
      street(v.x - v.r, v.y - 102, v.r * 2, 204);
      if (!map.scaled) { // ring road of the compact villages
        ctx.strokeStyle = pal.plazaLine; ctx.lineWidth = 118;
        ctx.beginPath(); ctx.arc(v.x, v.y, v.r * 0.69, 0, 7); ctx.stroke(); }
      // plaza medallion rings + kingdom emblem
      ctx.save();
      ctx.beginPath(); ctx.arc(v.x, v.y, map.safe.r * 1.18, 0, 7); ctx.clip();
      ctx.fillStyle = groundPattern(map.terrain, 'plaza');
      ctx.fillRect(v.x - map.safe.r * 1.18, v.y - map.safe.r * 1.18, map.safe.r * 2.36, map.safe.r * 2.36); ctx.restore();
      [map.safe.r * 1.18, map.safe.r * 0.82, map.safe.r * 0.52].forEach((r, i) => {
        ctx.strokeStyle = i === 1 ? king.color : pal.plazaLine; ctx.lineWidth = i === 1 ? 7 : 5;
        ctx.beginPath(); ctx.arc(v.x, v.y, r, 0, 7); ctx.stroke(); });
      ctx.fillStyle = king.color; ctx.globalAlpha = 0.16;
      ctx.beginPath(); ctx.arc(v.x, v.y, map.safe.r * 0.5, 0, 7); ctx.fill(); ctx.globalAlpha = 1;
      text('🏯', v.x, v.y + 30, '64px system-ui', king.color);
    }
    for (const road of map.roads || []) { // full-scale maps: dirt roads through the fields
      ctx.strokeStyle = pal.dirt; ctx.lineWidth = road.w; ctx.lineCap = ctx.lineJoin = 'round'; ctx.globalAlpha = 0.75; ctx.beginPath();
      road.pts.forEach((q, i) => i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1])); ctx.stroke(); ctx.globalAlpha = 1; }
    // safe zone: golden ring with posts + soft fill
    ctx.fillStyle = 'rgba(242,193,78,.09)';
    ctx.beginPath(); ctx.arc(map.safe.x, map.safe.y, map.safe.r, 0, 7); ctx.fill();
    ctx.strokeStyle = 'rgba(242,193,78,.95)'; ctx.lineWidth = 6; ctx.setLineDash([20, 12]);
    ctx.lineDashOffset = -now / 60;
    ctx.beginPath(); ctx.arc(map.safe.x, map.safe.y, map.safe.r, 0, 7); ctx.stroke(); ctx.setLineDash([]);
    for (let i = 0; i < 8; i++) { const a = i / 8 * Math.PI * 2;
      const px = map.safe.x + Math.cos(a) * map.safe.r, py = map.safe.y + Math.sin(a) * map.safe.r;
      ctx.fillStyle = '#8a6a34'; ctx.fillRect(px - 4, py - 34, 8, 36);
      const fl = ctx.createRadialGradient(px, py - 42, 2, px, py - 42, 34);
      fl.addColorStop(0, 'rgba(255,215,106,.85)'); fl.addColorStop(1, 'rgba(255,215,106,0)');
      ctx.fillStyle = fl; ctx.beginPath(); ctx.arc(px, py - 42, 34, 0, 7); ctx.fill();
      ctx.fillStyle = '#ffd76a'; ctx.beginPath(); ctx.arc(px, py - 42, 7, 0, 7); ctx.fill(); }
    text('🛡️ دائرة الأمان — لا قتال', map.safe.x, map.safe.y - map.safe.r - 18,
      'bold 19px system-ui', '#f2c14e', 5);

    drawWaterG(map, Xw, Yw, pal);
    // bridges with planks + rails + posts
    for (const b of map.bridges) {
      drawShadow(b.x, b.y + b.h / 2 + 8, b.w * 0.7, 0.3);
      ctx.fillStyle = '#8a6a42'; rr(b.x - b.w / 2, b.y - b.h / 2, b.w, b.h, 8); ctx.fill();
      for (let i = 0; i < 9; i++) { ctx.fillStyle = i % 2 ? '#7a5a38' : '#96754c';
        ctx.fillRect(b.x - b.w / 2 + 3, b.y - b.h / 2 + i * b.h / 9 + 2, b.w - 6, b.h / 9 - 4); }
      ctx.strokeStyle = '#5a3f24'; ctx.lineWidth = 6;
      ctx.beginPath(); ctx.moveTo(b.x - b.w / 2 + 4, b.y - b.h / 2); ctx.lineTo(b.x - b.w / 2 + 4, b.y + b.h / 2);
      ctx.moveTo(b.x + b.w / 2 - 4, b.y - b.h / 2); ctx.lineTo(b.x + b.w / 2 - 4, b.y + b.h / 2); ctx.stroke();
      ctx.fillStyle = '#5a3f24';
      [-0.5, -0.17, 0.17, 0.5].forEach(o => {
        ctx.beginPath(); ctx.arc(b.x - b.w / 2 + 4, b.y + o * b.h, 6, 0, 7); ctx.fill();
        ctx.beginPath(); ctx.arc(b.x + b.w / 2 - 4, b.y + o * b.h, 6, 0, 7); ctx.fill(); });
    }
    for (const d of map.docks) {
      ctx.fillStyle = '#96754c'; rr(d.x - 64, d.y - 16, 128, 32, 6); ctx.fill();
      ctx.strokeStyle = '#6e4f2c'; ctx.lineWidth = 3;
      for (let i = 0; i < 6; i++) { ctx.beginPath();
        ctx.moveTo(d.x - 52 + i * 21, d.y - 14); ctx.lineTo(d.x - 52 + i * 21, d.y + 14); ctx.stroke(); }
      ctx.fillStyle = '#5a3f24';
      [[-56, 14], [56, 14]].forEach(([ox, oy]) => { ctx.beginPath(); ctx.arc(d.x + ox, d.y + oy, 6, 0, 7); ctx.fill(); });
      // little boat
      const bx = d.x + 96, by = d.y + 26 + Math.sin(now / 800 + d.x) * 3;
      poly([[bx - 42, by], [bx + 42, by], [bx + 28, by + 18], [bx - 28, by + 18]], '#7a4a2a');
      ctx.fillStyle = '#96754c'; ctx.fillRect(bx - 36, by - 5, 72, 7);
      ctx.strokeStyle = '#5a3f24'; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.moveTo(bx, by - 4); ctx.lineTo(bx, by - 44); ctx.stroke();
      poly([[bx + 3, by - 44], [bx + 30, by - 10], [bx + 3, by - 10]], 'rgba(245,234,210,.95)');
      text('🎣 رصيف صيد', d.x, d.y - 34, 'bold 16px system-ui', '#ffe9b0', 4.5);
    }
    for (const f of map.campfires) {
      drawShadow(f.x, f.y + 8, 34, 0.35);
      for (let i = 0; i < 8; i++) { const a = i / 8 * Math.PI * 2;
        ctx.fillStyle = pal.rock; ctx.beginPath();
        ctx.arc(f.x + Math.cos(a) * 30, f.y + Math.sin(a) * 15 + 4, 8, 0, 7); ctx.fill(); }
      ctx.strokeStyle = '#5a3f24'; ctx.lineWidth = 8; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(f.x - 22, f.y + 8); ctx.lineTo(f.x + 20, f.y - 4); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(f.x + 22, f.y + 8); ctx.lineTo(f.x - 20, f.y - 4); ctx.stroke();
      const fl = ctx.createRadialGradient(f.x, f.y - 16, 3, f.x, f.y - 16, 78);
      fl.addColorStop(0, 'rgba(255,180,80,.5)'); fl.addColorStop(1, 'rgba(255,140,50,0)');
      ctx.fillStyle = fl; ctx.beginPath(); ctx.arc(f.x, f.y - 16, 78, 0, 7); ctx.fill();
      for (let i = 0; i < 3; i++) {
        const fh = 34 + Math.sin(now / 130 + i * 2.1 + f.x) * 8 - i * 7;
        ctx.fillStyle = ['rgba(255,106,42,.92)', 'rgba(255,160,60,.95)', 'rgba(255,215,106,.98)'][i];
        ctx.beginPath();
        ctx.moveTo(f.x - 15 + i * 5, f.y + 2);
        ctx.quadraticCurveTo(f.x - 8 + i * 4, f.y - fh * 0.6, f.x + Math.sin(now / 170 + i) * 5, f.y - fh);
        ctx.quadraticCurveTo(f.x + 9 - i * 4, f.y - fh * 0.6, f.x + 15 - i * 5, f.y + 2);
        ctx.closePath(); ctx.fill(); }
      for (let i = 0; i < Math.round(6 * detail()) + 2; i++) {
        const t = (now / 1100 + i / 7 + hash(f.x + i)) % 1;
        ctx.fillStyle = 'rgba(255,190,90,' + (0.9 * (1 - t)) + ')';
        ctx.beginPath(); ctx.arc(f.x + Math.sin(i * 2.6 + now / 500) * 16, f.y - 12 - t * 62, 2.6, 0, 7); ctx.fill(); }
      text('🔥 نار طبخ', f.x, f.y + 38, 'bold 15px system-ui', '#ffe9b0', 4.5);
    }
    // gates: twin towers + tiled roof + banner + torches
    for (const g of map.gates) {
      drawShadow(g.x, g.y + 52, 130, 0.36);
      [-118, 74].forEach(ox => {
        ctx.fillStyle = '#c9b18a'; ctx.fillRect(g.x + ox, g.y - 66, 46, 118);
        ctx.fillStyle = '#a68a62'; ctx.fillRect(g.x + ox + 32, g.y - 66, 14, 118);
        ctx.strokeStyle = 'rgba(106,74,42,.7)'; ctx.lineWidth = 3;
        ctx.strokeRect(g.x + ox + 2, g.y - 64, 42, 114);
        poly([[g.x + ox - 12, g.y - 62], [g.x + ox + 23, g.y - 104], [g.x + ox + 58, g.y - 62]], king.roof, king.roofDark, 3);
        ctx.fillStyle = '#ffe9a8'; rr(g.x + ox + 14, g.y - 44, 18, 24, 4); ctx.fill();
        ctx.strokeStyle = '#6e4a2a'; ctx.lineWidth = 2.4; rr(g.x + ox + 14, g.y - 44, 18, 24, 4); ctx.stroke();
      });
      const roofGrad = ctx.createLinearGradient(g.x, g.y - 150, g.x, g.y - 62);
      roofGrad.addColorStop(0, shade(king.roof, 1.3)); roofGrad.addColorStop(1, king.roof);
      poly([[g.x - 150, g.y - 58], [g.x - 70, g.y - 138], [g.x + 70, g.y - 138], [g.x + 150, g.y - 58]], roofGrad, king.roofDark, 3.5);
      ctx.strokeStyle = 'rgba(0,0,0,.22)'; ctx.lineWidth = 2.4;
      for (let i = 1; i < 4; i++) { const t = i / 4;
        ctx.beginPath();
        ctx.moveTo(lerp(g.x - 150, g.x - 70, t), lerp(g.y - 58, g.y - 138, t));
        ctx.lineTo(lerp(g.x + 150, g.x + 70, t), lerp(g.y - 58, g.y - 138, t)); ctx.stroke(); }
      ctx.strokeStyle = king.roofDark; ctx.lineWidth = 7; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(g.x - 76, g.y - 138); ctx.lineTo(g.x + 76, g.y - 138); ctx.stroke();
      const wave = Math.sin(now / 360 + g.x) * 4;
      poly([[g.x - 40, g.y - 96], [g.x + 40, g.y - 96], [g.x + 34, g.y - 58 + wave], [g.x, g.y - 70 + wave], [g.x - 34, g.y - 58 + wave]], king.banner);
      text('🏯', g.x, g.y - 70, '26px system-ui', '#fff');
      text(g.ar, g.x, g.y - 158, 'bold 19px system-ui', '#ffffff', 5);
    }
    // portals: swirling vortex + stone arch + runes
    const drawPortal = (px, py, label) => {
      drawShadow(px, py + 16, 62, 0.36);
      ctx.strokeStyle = '#6a5a48'; ctx.lineWidth = 13; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.arc(px, py - 18, 56, Math.PI * 0.95, Math.PI * 2.05); ctx.stroke();
      ctx.strokeStyle = '#8a7458'; ctx.lineWidth = 7;
      ctx.beginPath(); ctx.arc(px, py - 18, 56, Math.PI * 0.95, Math.PI * 2.05); ctx.stroke();
      const vg = ctx.createRadialGradient(px, py - 20, 4, px, py - 20, 52);
      vg.addColorStop(0, 'rgba(230,250,255,.95)'); vg.addColorStop(0.45, 'rgba(110,190,255,.75)');
      vg.addColorStop(1, 'rgba(80,80,220,.15)');
      ctx.fillStyle = vg; ctx.beginPath(); ctx.ellipse(px, py - 20, 44, 54, 0, 0, 7); ctx.fill();
      for (let i = 0; i < 3; i++) {
        ctx.strokeStyle = 'rgba(255,255,255,' + (0.75 - i * 0.2) + ')'; ctx.lineWidth = 3.4;
        ctx.setLineDash([16, 12]); ctx.lineDashOffset = -now / (26 + i * 12) * (i % 2 ? -1 : 1);
        ctx.beginPath(); ctx.ellipse(px, py - 20, 34 - i * 9, 44 - i * 11, 0, 0, 7); ctx.stroke(); }
      ctx.setLineDash([]);
      for (let i = 0; i < 8; i++) { const a = now / 1400 + i / 8 * Math.PI * 2;
        ctx.fillStyle = 'rgba(170,220,255,.9)';
        ctx.beginPath(); ctx.arc(px + Math.cos(a) * 62, py - 20 + Math.sin(a) * 66, 3.2, 0, 7); ctx.fill(); }
      text(label, px, py - 100, 'bold 17px system-ui', '#cfe6ff', 5);
    };
    drawPortal(map.portal.x, map.portal.y, '🌀 ' + map.portal.ar + ' (E)');
    for (const t of map.travel || [])
      drawPortal(t.x, t.y, '🌀 ' + t.ar + ' (E) — ' + WORLD.travelFee(me.level, t.to) + ' ذهب');
    if (map.cave) {
      const cx = map.cave.x, cy = map.cave.y;
      drawShadow(cx, cy + 30, 120, 0.42);
      poly([[cx - 150, cy + 34], [cx - 96, cy - 96], [cx, cy - 140], [cx + 96, cy - 96], [cx + 150, cy + 34]], pal.rock);
      poly([[cx, cy - 140], [cx + 96, cy - 96], [cx + 150, cy + 34], [cx + 30, cy + 34]], shade(pal.rock, 0.74));
      poly([[cx - 96, cy - 96], [cx, cy - 140], [cx - 30, cy - 40]], shade(pal.rock, 1.16));
      const cg = ctx.createRadialGradient(cx, cy - 6, 6, cx, cy - 6, 86);
      cg.addColorStop(0, '#000000'); cg.addColorStop(0.75, '#0c0a14'); cg.addColorStop(1, 'rgba(20,16,32,.25)');
      ctx.fillStyle = cg; ctx.beginPath(); ctx.ellipse(cx, cy - 6, 66, 80, 0, 0, 7); ctx.fill();
      ctx.strokeStyle = 'rgba(180,92,255,.65)'; ctx.lineWidth = 3.4;
      ctx.beginPath(); ctx.ellipse(cx, cy - 6, 66, 80, 0, 0, 7); ctx.stroke();
      [-108, 108].forEach(ox => { // torches
        ctx.strokeStyle = '#5a3f24'; ctx.lineWidth = 6; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(cx + ox, cy + 26); ctx.lineTo(cx + ox, cy - 34); ctx.stroke();
        const fl = ctx.createRadialGradient(cx + ox, cy - 46, 2, cx + ox, cy - 46, 46);
        fl.addColorStop(0, 'rgba(255,190,90,.75)'); fl.addColorStop(1, 'rgba(255,150,60,0)');
        ctx.fillStyle = fl; ctx.beginPath(); ctx.arc(cx + ox, cy - 46, 46, 0, 7); ctx.fill();
        ctx.fillStyle = '#ffb52e'; ctx.beginPath();
        ctx.ellipse(cx + ox, cy - 46 + Math.sin(now / 140 + ox) * 2, 8, 15, 0, 0, 7); ctx.fill(); });
      text('🕳️ ' + map.cave.ar + ' (E) — ' + WORLD.caveFee(me.level) + ' ذهب',
        cx, cy - 162, 'bold 18px system-ui', '#e6d6ff', 5);
    }
    for (const cp of map.controlPoints || []) {
      const owner = state.war && state.war.points[cp.id];
      ctx.strokeStyle = owner ? WORLD.KINGDOMS[owner].color : 'rgba(255,255,255,.75)';
      ctx.lineWidth = 7; ctx.setLineDash([18, 12]); ctx.lineDashOffset = -now / 50;
      ctx.beginPath(); ctx.arc(cp.x, cp.y, cp.r, 0, 7); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = owner ? WORLD.KINGDOMS[owner].color + '22' : 'rgba(255,255,255,.07)';
      ctx.beginPath(); ctx.arc(cp.x, cp.y, cp.r, 0, 7); ctx.fill();
      drawDeco({ kind: 'flag', x: cp.x, y: cp.y, s: 1.5, v: 0.4 }, Xw, Yw, map, pal,
        owner ? WORLD.KINGDOMS[owner] : king);
      text(cp.ar + (owner ? ' — ' + WORLD.KINGDOMS[owner].ar : ' — بلا سيطرة'),
        cp.x, cp.y - cp.r - 18, 'bold 18px system-ui', '#ffffff', 5);
    }
    // plaza fountain + grand tree
    if (map.buildings.length) {
      const fx = v.x + 104, fy = v.y + 96;
      drawShadow(fx, fy + 18, 58, 0.32);
      ctx.fillStyle = '#9a8d7c'; ctx.beginPath(); ctx.ellipse(fx, fy + 10, 56, 24, 0, 0, 7); ctx.fill();
      const wg = ctx.createRadialGradient(fx - 14, fy, 4, fx, fy + 6, 52);
      wg.addColorStop(0, pal.water2); wg.addColorStop(1, pal.water);
      ctx.fillStyle = wg; ctx.beginPath(); ctx.ellipse(fx, fy + 6, 48, 19, 0, 0, 7); ctx.fill();
      ctx.fillStyle = '#b8a888'; ctx.fillRect(fx - 7, fy - 42, 14, 48);
      ctx.beginPath(); ctx.ellipse(fx, fy - 42, 26, 10, 0, 0, 7); ctx.fill();
      ctx.strokeStyle = 'rgba(210,240,255,.9)'; ctx.lineWidth = 3.4; ctx.setLineDash([9, 8]);
      ctx.lineDashOffset = -now / 12;
      [-30, -14, 14, 30].forEach(ox => { ctx.beginPath();
        ctx.moveTo(fx, fy - 58); ctx.quadraticCurveTo(fx + ox * 0.7, fy - 84, fx + ox * 1.5, fy + 2); ctx.stroke(); });
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(230,250,255,.95)';
      ctx.beginPath(); ctx.arc(fx, fy - 62 + Math.sin(now / 200) * 3, 6, 0, 7); ctx.fill();
      drawTreeG(v.x - 112, v.y - 66, 2.5, map.terrain, 0.3, pal);
      // benches + crates + barrels near plaza
      [[-190, 130], [196, -140], [-210, -120]].forEach(([ox, oy]) => {
        const bx = v.x + ox, by = v.y + oy;
        drawShadow(bx, by + 8, 34, 0.3);
        ctx.fillStyle = '#8a6a42'; rr(bx - 34, by - 12, 68, 12, 4); ctx.fill();
        ctx.fillStyle = '#6e4f2c'; ctx.fillRect(bx - 28, by, 8, 14); ctx.fillRect(bx + 20, by, 8, 14);
        ctx.fillStyle = '#96754c'; rr(bx - 34, by - 30, 68, 9, 4); ctx.fill(); });
      [[300, 210], [-318, 196], [330, -230]].forEach(([ox, oy], i) => {
        const bx = v.x + ox, by = v.y + oy;
        drawShadow(bx, by + 10, 26, 0.32);
        if (i === 1) { ctx.fillStyle = '#96754c'; rr(bx - 22, by - 36, 44, 44, 5); ctx.fill();
          ctx.strokeStyle = '#6e4f2c'; ctx.lineWidth = 3.4; rr(bx - 22, by - 36, 44, 44, 5); ctx.stroke();
          ctx.beginPath(); ctx.moveTo(bx - 22, by - 36); ctx.lineTo(bx + 22, by + 8);
          ctx.moveTo(bx + 22, by - 36); ctx.lineTo(bx - 22, by + 8); ctx.stroke(); }
        else { const bg = ctx.createLinearGradient(bx - 20, by, bx + 20, by);
          bg.addColorStop(0, '#7a5636'); bg.addColorStop(0.5, '#a87c4e'); bg.addColorStop(1, '#7a5636');
          ctx.fillStyle = bg; ctx.beginPath(); ctx.ellipse(bx, by - 16, 21, 27, 0, 0, 7); ctx.fill();
          ctx.strokeStyle = '#4a3626'; ctx.lineWidth = 3.4;
          [-30, -16, -2].forEach(oy2 => { ctx.beginPath();
            ctx.ellipse(bx, by + oy2, 21 - Math.abs(oy2 + 16) * 0.24, 6, 0, 0, Math.PI); ctx.stroke(); }); }
      });
    }

    // y-sorted world: decorations, buildings, stones, monsters, players
    const drawList = [];
    const deco = decorations(map);
    const decoStep = quality() === 'low' ? 2 : 1;
    deco.forEach((d, i) => {
      if (i % decoStep && d.kind !== 'lantern' && d.kind !== 'flag') return;
      if (!visible(d.x, d.y, 140)) return;
      if (map.buildings.length && Math.hypot(d.x - v.x, d.y - v.y) < v.r * 0.9 &&
          d.kind !== 'lantern' && d.kind !== 'flag') return; // keep village streets clear
      drawList.push({ y: d.y, fn: () => drawDeco(d, Xw, Yw, map, pal, king) });
    });
    if (map.scaled) for (const b of map.solids) { if (visible(b.x, b.y, 900)) drawList.push({ y: b.y, fn: () => drawRoofG(b, map, king) }); }
    else for (const b of map.buildings) if (visible(b.x, b.y, 320))
      drawList.push({ y: b.y + b.h / 2, fn: () => drawBuildingG(b, Xw, Yw, king, pal) });
    for (const s of state.stones) if (visible(s.x, s.y, 200))
      drawList.push({ y: s.y, fn: () => drawStoneG(s, Xw, Yw) });
    for (const m of state.monsters) if (visible(m.x, m.y, 220))
      drawList.push({ y: m.y, fn: () => drawMonsterG(m, Xw, Yw) });
    for (const p of state.players) drawList.push({ y: p.y, fn: () => drawPlayerG(p, Xw, Yw) });
    drawList.sort((a, b) => a.y - b.y).forEach(e => e.fn());

    // drops: glowing beam + icon plate
    for (const d of state.drops) {
      if (!visible(d.x, d.y, 120)) continue;
      const bob = Math.sin(now / 300 + d.x) * 5;
      const col = rarityColor(d.rarity);
      const beam = ctx.createLinearGradient(d.x, d.y - 92, d.x, d.y);
      beam.addColorStop(0, 'rgba(255,255,255,0)'); beam.addColorStop(1, col + 'aa');
      ctx.fillStyle = beam; ctx.fillRect(d.x - 7, d.y - 92 + bob, 14, 92);
      ctx.fillStyle = 'rgba(0,0,0,.35)'; ctx.beginPath(); ctx.ellipse(d.x, d.y + 6, 22, 8, 0, 0, 7); ctx.fill();
      ctx.fillStyle = 'rgba(24,14,10,.92)'; rr(d.x - 19, d.y - 46 + bob, 38, 38, 9); ctx.fill();
      ctx.strokeStyle = col; ctx.lineWidth = 2.6; rr(d.x - 19, d.y - 46 + bob, 38, 38, 9); ctx.stroke();
      ctx.font = '24px system-ui'; ctx.textAlign = 'center'; ctx.fillText('✨', d.x, d.y - 18 + bob);
      text(d.ar, d.x, d.y - 58 + bob, 'bold 15px system-ui', col, 4.5);
    }

    // fx: stronger skill effects (shockwaves, beams, arcs, bursts)
    fx = fx.filter(f => now - f.born < (f.kind === 'bosswarn' ? 1300 : 750));
    for (const f of fx) {
      const life = f.kind === 'bosswarn' ? 1300 : 750, k = (now - f.born) / life;
      if (f.kind === 'bosswarn') {
        ctx.fillStyle = 'rgba(255,60,40,' + (0.15 + 0.11 * Math.sin(now / 90)) + ')';
        ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, 7); ctx.fill();
        ctx.strokeStyle = '#ff3c28'; ctx.lineWidth = 5; ctx.setLineDash([16, 10]);
        ctx.lineDashOffset = -now / 30;
        ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, 7); ctx.stroke(); ctx.setLineDash([]);
        ctx.strokeStyle = 'rgba(255,120,80,.8)'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(f.x, f.y, f.r * (0.35 + 0.6 * k), 0, 7); ctx.stroke();
        ctx.font = '42px system-ui'; ctx.textAlign = 'center'; ctx.fillText('⚠️', f.x, f.y + 14);
        continue;
      }
      ctx.globalAlpha = 1 - k;
      const icon = f.icon || ({ attack: '💥', stonewave: '🌋', levelup: '🎉', buff: '✨', blink: '✨', monsterhit: '💢' }[f.kind] || '');
      if (f.r) { // skill area: double shockwave + fill + rays
        const rr2 = f.r * (0.22 + 0.78 * k);
        ctx.fillStyle = (f.color || '#ffb52e') + '2e';
        ctx.beginPath(); ctx.arc(f.x, f.y, rr2, 0, 7); ctx.fill();
        ctx.strokeStyle = f.color || '#ffb52e'; ctx.lineWidth = 7 * (1 - k) + 2;
        ctx.beginPath(); ctx.arc(f.x, f.y, rr2, 0, 7); ctx.stroke();
        ctx.strokeStyle = 'rgba(255,255,255,.75)'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(f.x, f.y, rr2 * 0.72, 0, 7); ctx.stroke();
        ctx.strokeStyle = (f.color || '#ffb52e') + 'cc'; ctx.lineWidth = 4;
        for (let i = 0; i < 8; i++) { const a = i / 8 * Math.PI * 2 + k * 1.6;
          ctx.beginPath();
          ctx.moveTo(f.x + Math.cos(a) * rr2 * 0.55, f.y + Math.sin(a) * rr2 * 0.55);
          ctx.lineTo(f.x + Math.cos(a) * rr2 * 1.04, f.y + Math.sin(a) * rr2 * 1.04); ctx.stroke(); }
        const cg = ctx.createRadialGradient(f.x, f.y, 2, f.x, f.y, rr2 * 0.5);
        cg.addColorStop(0, 'rgba(255,255,255,.85)'); cg.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = cg; ctx.beginPath(); ctx.arc(f.x, f.y, rr2 * 0.5, 0, 7); ctx.fill();
      }
      if (f.kind === 'attack') { // sword arc swoosh
        ctx.strokeStyle = 'rgba(255,244,210,' + (0.95 * (1 - k)) + ')'; ctx.lineWidth = 9;
        ctx.lineCap = 'round';
        ctx.beginPath(); ctx.arc(f.x, f.y - 34, 52 + k * 34, -2.6 + k * 2.6, -1.15 + k * 2.6); ctx.stroke();
        ctx.strokeStyle = 'rgba(255,200,90,' + (0.6 * (1 - k)) + ')'; ctx.lineWidth = 16;
        ctx.beginPath(); ctx.arc(f.x, f.y - 34, 46 + k * 30, -2.5 + k * 2.6, -1.35 + k * 2.6); ctx.stroke();
      }
      if (f.kind === 'skill' && f.icon === '☄️') { // meteor streak
        ctx.strokeStyle = 'rgba(255,150,60,.9)'; ctx.lineWidth = 13; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(f.x - 130 * (1 - k) - 60, f.y - 210 * (1 - k) - 90);
        ctx.lineTo(f.x, f.y - 20); ctx.stroke();
      }
      if (f.kind === 'skill' && f.icon === '⚡') { // lightning bolt
        ctx.strokeStyle = 'rgba(220,200,255,.95)'; ctx.lineWidth = 5; ctx.lineJoin = 'round';
        ctx.beginPath(); let bx = f.x, by = f.y - 230;
        ctx.moveTo(bx, by);
        for (let i = 1; i <= 5; i++) { bx = f.x + Math.sin(i * 2.7 + f.born) * 26 * (1 - i / 6); by = f.y - 230 + i * 42;
          ctx.lineTo(bx, by); }
        ctx.stroke();
      }
      if (icon) { ctx.font = (38 + k * 30) + 'px system-ui'; ctx.textAlign = 'center';
        ctx.fillText(icon, f.x, f.y - 44 - k * 36); }
      ctx.globalAlpha = 1;
    }
    particles = particles.filter(pt => now - pt.born < pt.life);
    for (const pt of particles) {
      const age = (now - pt.born) / 1000;
      ctx.globalAlpha = 1 - (now - pt.born) / pt.life; ctx.fillStyle = pt.color;
      ctx.beginPath(); ctx.arc(pt.x + pt.vx * age, pt.y + pt.vy * age + 190 * age * age, pt.r * 1.25, 0, 7); ctx.fill();
    }
    ctx.globalAlpha = 1;
    // ambient floating motes / petals / snow sparkle
    if (detail() > 0.4) {
      ctx.fillStyle = map.terrain === 'snow' ? 'rgba(255,255,255,.85)' : 'rgba(255,240,200,.7)';
      for (let i = 0; i < 26; i++) {
        const mx = camX + ((hash(i * 17) * viewW + now / 90 * (0.4 + hash(i))) % viewW);
        const my = camY + ((hash(i * 23) * viewH + Math.sin(now / 900 + i) * 22 + viewH) % viewH);
        ctx.globalAlpha = 0.25 + 0.4 * Math.abs(Math.sin(now / 700 + i * 2));
        ctx.beginPath(); ctx.arc(mx, my, 2.1, 0, 7); ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
    dmgNums = dmgNums.filter(d => now - d.born < 1000);
    for (const d of dmgNums) {
      const k = (now - d.born) / 1000; ctx.globalAlpha = 1 - k * k;
      const pop = d.crit ? 1 + Math.max(0, 0.95 - k * 3.4) : 1;
      const label = d.crit ? '💥' + d.dmg + '!' : String(d.dmg);
      text(label, d.x, d.y - 30 - k * 64,
        'bold ' + Math.round((d.crit ? 36 : 23) * pop) + 'px system-ui',
        d.crit ? '#ffb52e' : d.pvp ? '#ff5a5a' : '#ffe27a', 6);
      ctx.globalAlpha = 1;
    }
    ctx.restore();
    if (comboShow && now - comboShow.born < 1100) {
      const k = (now - comboShow.born) / 1100;
      ctx.globalAlpha = 1 - k * k;
      text('🔥 كومبو ×' + comboShow.combo + (comboShow.combo >= 4 ? ' ضربة ختامية!' : ''),
        W / 2, H * 0.22, 'bold ' + (36 + comboShow.combo * 6) + 'px system-ui', '#ffd76a', 7);
      ctx.globalAlpha = 1;
    }
    // soft vignette for depth (cheap, one gradient)
    if (quality() !== 'low') {
      const vg = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.42, W / 2, H / 2, Math.max(W, H) * 0.72);
      vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,.30)');
      ctx.fillStyle = vg; ctx.fillRect(0, 0, W, H);
    }
    drawMinimapG(map);
  }
  function drawMinimapG(map) {
    const mm = $('minimap'), c2 = mm.getContext('2d'), s = mm.width / map.w;
    c2.clearRect(0, 0, mm.width, mm.height);
    c2.fillStyle = { green: '#2e4423', snow: '#dfe9f0', desert: '#dec07e', cave: '#2a2733', icecave: '#33465c', sandcave: '#4a3a26' }[map.terrain || 'green'];
    c2.fillRect(0, 0, mm.width, mm.height);
    c2.fillStyle = 'rgba(255,255,255,.10)';
    for (let i = 0; i < 22; i++) { c2.beginPath();
      c2.ellipse(hash(i * 7 + map.treeSeed) * mm.width, hash(i * 11) * mm.height, 16, 9, hash(i) * 3, 0, 7); c2.fill(); }
    c2.fillStyle = '#8a7a5c'; c2.beginPath();
    c2.arc(map.village.x * s, map.village.y * s, map.village.r * s, 0, 7); c2.fill();
    c2.fillStyle = '#a32626';
    for (const b of map.buildings) c2.fillRect(b.x * s - 2.4, b.y * s - 2.4, 4.8, 4.8);
    c2.strokeStyle = '#f2c14e'; c2.lineWidth = 1.6; c2.beginPath();
    c2.arc(map.safe.x * s, map.safe.y * s, map.safe.r * s, 0, 7); c2.stroke();
    c2.fillStyle = map.terrain === 'snow' ? '#9fc6de' : map.terrain === 'desert' ? '#2ea8a0' : '#2e6ea8';
    for (const w of map.waters) {
      if (w.type === 'river') { c2.strokeStyle = c2.fillStyle; c2.lineWidth = Math.max(2, w.width * s);
        c2.beginPath(); w.pts.forEach((p, i) => i ? c2.lineTo(p[0] * s, p[1] * s) : c2.moveTo(p[0] * s, p[1] * s)); c2.stroke(); }
      else if (w.x) { c2.beginPath(); c2.ellipse(w.x * s, w.y * s, w.rx * s, w.ry * s, 0, 0, 7); c2.fill(); } }
    c2.fillStyle = '#cfe6ff'; c2.beginPath();
    c2.arc(map.portal.x * s, map.portal.y * s, 3.6, 0, 7); c2.fill();
    c2.fillStyle = '#b45cff';
    for (const st of state.stones) { c2.beginPath(); c2.arc(st.x * s, st.y * s, 3.8, 0, 7); c2.fill(); }
    c2.fillStyle = '#ff5a5a';
    for (const m of state.monsters) c2.fillRect(m.x * s - 1.7, m.y * s - 1.7, 3.4, 3.4);
    for (const p of state.players) {
      c2.fillStyle = p.id === me.id ? '#ffe27a' : '#7ab8ff';
      c2.beginPath(); c2.arc(p.x * s, p.y * s, p.id === me.id ? 5 : 3.8, 0, 7); c2.fill();
      if (p.id === me.id) { c2.strokeStyle = '#fff'; c2.lineWidth = 1.6; c2.stroke(); } }
  }

  // mouse picking must account for the closer camera zoom
  canvas.addEventListener('pointerdown', e => {
    if (!me || !state) return;
    e.stopImmediatePropagation();
    const wx = me.x + (e.clientX - W / 2) / G.zoom;
    const wy = me.y + (e.clientY - H / 2) / G.zoom;
    let best = null, bd = 86;
    for (const m of state.monsters) { const d = Math.hypot(m.x - wx, m.y - wy); if (d < bd) { bd = d; best = m.id; } }
    for (const s of state.stones) { const d = Math.hypot(s.x - wx, s.y - wy); if (d < bd + 36) { bd = d; best = s.id; } }
    for (const p of state.players) if (p.id !== me.id) { const d = Math.hypot(p.x - wx, p.y - wy); if (d < bd) { bd = d; best = p.id; } }
    for (const d of state.drops) if (Math.hypot(d.x - wx, d.y - wy) < 72) { send({ t: 'pickup', id: d.id }); return; }
    if (best) { target = best; attackTarget(); } else mouseTarget = { x: wx, y: wy };
  }, true);

  // expose for tests / other layers
  G.draw = drawG; G.groundPattern = groundPattern; G.decorations = decorations;
  G.drawBuilding = drawBuildingG; G.drawPlayer = drawPlayerG; G.drawMonster = drawMonsterG;
  window.draw = drawG;
  requestAnimationFrame(drawG);
})();
