'use strict';
/* Details layer (client): settings, tooltips, NPC dialogue, quest tracker,
   character sheet, day/night + weather overlay, signposts, titles, gear glow,
   buff timers, skill cooldowns, chat timestamps, class preview.
   Reads game.js globals (me/state/target) and wraps a few functions; it does
   not replace game logic. Server stays authoritative for quests/rewards. */
(function () {
  const D = window.DETAILS; if (!D) return;
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ---------- settings (persisted per device) ----------
  const DEF = { quality: 'high', sfxVol: 0.8, voiceVol: 1, weather: true, names: true,
    chatTime: true, fpsLimit: 0, batterySaver: false, deckMode: 'auto',
    keys: { interact: 'e', mount: 'h', fish: 'f', menu: 'escape' } };
  let settings = JSON.parse(JSON.stringify(DEF));
  try { const saved = JSON.parse(localStorage.getItem('rk_settings') || '{}');
    settings = Object.assign(settings, saved, { keys: Object.assign({}, DEF.keys, saved.keys || {}) }); } catch (e) {}
  window.GAME_SETTINGS = settings;
  function saveSettings() { try { localStorage.setItem('rk_settings', JSON.stringify(settings)); } catch (e) {}
    dispatchEvent(new CustomEvent('rk-settings')); }
  function qualityCap() { // battery saver pins render scale to 1x (Deck native is 1x anyway)
    return settings.batterySaver ? 1 : settings.quality === 'low' ? 1 : settings.quality === 'medium' ? 1.5 : settings.quality === 'ultra' ? 2.5 : 2;
  }
  function applyQuality() {
    try { DPR = Math.min(qualityCap(), devicePixelRatio || 1); canvas.width = W * DPR; canvas.height = H * DPR; } catch (e) {}
  }
  setInterval(() => {
    try { if (Math.abs(DPR - Math.min(qualityCap(), devicePixelRatio || 1)) > 0.01) applyQuality(); } catch (e) {} }, 2000);

  // voice volume factor on top of proximity volume
  if (typeof updateVoiceVolumes === 'function') {
    const origVoice = updateVoiceVolumes;
    window.updateVoiceVolumes = function () { origVoice();
      try { for (const k in peers) peers[k].audio.volume *= settings.voiceVol; } catch (e) {} };
  }

  // combat sfx volume (combat layer exposes tone/noiseBurst globals)
  for (const fn of ['tone', 'noiseBurst']) {
    if (typeof window[fn] === 'function') { const orig = window[fn];
      window[fn] = function (a, b, c, d, e) {
        if (fn === 'tone') return orig(a, b, c, (d || 0.15) * settings.sfxVol, e);
        return orig(a, (b || 0.15) * settings.sfxVol, c); }; }
  }

  // ---------- toast queue (game toast overwrites; queue instead) ----------
  if (typeof toast === 'function') {
    const origToast = toast; const queue = []; let showing = false;
    window.toast = function (text) { queue.push(text);
      if (showing) return; showing = true;
      const next = () => { const t = queue.shift();
        if (t == null) { showing = false; return; } origToast(t); setTimeout(next, 1500); };
      next(); };
  }

  // ---------- overlay canvas: night, weather, NPCs, signposts, titles ----------
  const ov = document.createElement('canvas'); ov.id = 'detailsOverlay';
  ov.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:15';
  document.body.appendChild(ov);
  const octx = ov.getContext('2d');
  const particles = Array.from({ length: 130 }, () => ({ x: Math.random(), y: Math.random(), s: 0.5 + Math.random(), drift: Math.random() * 2 - 1 }));
  let lastPlace = null, npcLineIdx = {};
  function questObjective() {
    if (!me || !me.quest || !me.quest.current) return null;
    const map = WORLD.MAPS[me.map], id = me.quest.current.id;
    const npc = D.npcsForMap(map).find(n => n.id === 'guide');
    if (id === 'talk_guide' && npc) return { x: npc.x, y: npc.y, ar: 'مرشد القرية' };
    if (id === 'fish_1' && map.docks[0]) return { x: map.docks[0].x, y: map.docks[0].y, ar: 'رصيف الصيد' };
    if (id === 'cook_1' && map.campfires[0]) return { x: map.campfires[0].x, y: map.campfires[0].y, ar: 'نار الطبخ' };
    if (id === 'stone_1' && state && state.stones[0]) return { x: state.stones[0].x, y: state.stones[0].y, ar: 'حجر متوهج' };
    if (id === 'talk_shops') { const b = map.buildings.find(b => b.type === 'blacksmith');
      if (b) { const door = WORLD.doorOf(b); return { x: door.x, y: door.y, ar: 'الخدمات' }; } }
    if (id === 'kill_5' || id === 'kill_25') { const g = map.gates[0];
      if (g) return { x: g.x, y: g.y, ar: 'برا القرية' }; }
    return null;
  }
  function drawOverlay() {
    requestAnimationFrame(drawOverlay);
    if (window.DECK_FRAME && !window.DECK_FRAME.should('overlay')) return; // FPS limit / battery saver
    const dpr = Math.min(qualityCap(), devicePixelRatio || 1);
    if (ov.width !== innerWidth * dpr) { ov.width = innerWidth * dpr; ov.height = innerHeight * dpr; }
    octx.setTransform(dpr, 0, 0, dpr, 0, 0);
    octx.clearRect(0, 0, innerWidth, innerHeight);
    if (typeof me === 'undefined' || !me || !state) return;
    const map = WORLD.MAPS[me.map]; if (!map) return;
    const zoom = (window.GRAPHICS && window.GRAPHICS.zoom) || 1;
    const camX = me.x - innerWidth / zoom / 2, camY = me.y - innerHeight / zoom / 2;
    const X = x => (x - camX) * zoom, Y = y => (y - camY) * zoom;
    const clock = D.gameClock(Date.now());
    const weather = settings.weather && !settings.batterySaver
      ? D.weatherFor(map.terrain, Date.now()) : { id: 'clear', icon: '☀️', ar: 'صافي' };
    const mode3d = !!(window.THREE3D && THREE3D.active);
    if (!mode3d) { octx.save(); octx.scale(zoom, zoom); // world units below; X/Y return world coords
    const Xw = x => x - camX, Yw = y => y - camY;
    // signposts for named places
    octx.textAlign = 'center';
    for (const p of D.PLACES[me.map] || []) {
      const sx = Xw(p.x), sy = Yw(p.y - p.r * 0.55);
      if (sx < -220 || sx > innerWidth / zoom + 220 || sy < -140 || sy > innerHeight / zoom + 140) continue;
      octx.fillStyle = '#5a3f24'; octx.fillRect(sx - 3, sy, 6, 34);
      octx.fillStyle = 'rgba(74,50,28,.92)';
      const w = octx.measureText(p.ar).width + 90;
      octx.beginPath(); octx.roundRect(sx - w / 2, sy - 26, w, 26, 6); octx.fill();
      octx.strokeStyle = '#d8b25c'; octx.lineWidth = 1.5; octx.stroke();
      octx.fillStyle = '#ffe9b0'; octx.font = 'bold 13px system-ui';
      octx.fillText('🪧 ' + p.ar, sx, sy - 8);
    }
    // NPCs
    for (const n of D.npcsForMap(map)) {
      const x = Xw(n.x), y = Yw(n.y);
      if (x < -160 || x > innerWidth / zoom + 160 || y < -200 || y > innerHeight / zoom + 140) continue;
      const bob = Math.sin(Date.now() / 600 + n.x) * 1.5;
      octx.fillStyle = 'rgba(0,0,0,.3)'; octx.beginPath(); octx.ellipse(x, y + 8, 20, 8, 0, 0, 7); octx.fill();
      octx.fillStyle = '#4a5a7a'; octx.beginPath();
      octx.moveTo(x - 18, y); octx.lineTo(x - 12, y - 52 + bob); octx.lineTo(x + 12, y - 52 + bob); octx.lineTo(x + 18, y);
      octx.closePath(); octx.fill();
      octx.strokeStyle = '#d8b25c'; octx.lineWidth = 2; octx.stroke();
      octx.fillStyle = '#e8b98f'; octx.beginPath(); octx.arc(x, y - 66 + bob, 15, 0, 7); octx.fill();
      octx.font = '25px system-ui'; octx.fillText(n.icon, x + 27, y - 54 + bob);
      if (settings.names) {
        octx.fillStyle = '#ffe9b0'; octx.font = 'bold 16px system-ui';
        octx.shadowColor = '#000'; octx.shadowBlur = 4;
        octx.fillText(n.name, x, y - 92 + bob);
        octx.fillStyle = '#cfd8e6'; octx.font = '13px system-ui';
        octx.fillText(n.role + ' (E)', x, y + 26); octx.shadowBlur = 0;
      }
      const q = me.quest && me.quest.current;
      if (q && ((q.id === 'talk_guide' && n.id === 'guide') ||
          (q.id === 'talk_shops' && ['blacksmith', 'stable', 'potions'].includes(n.id)))) {
        octx.fillStyle = '#f2c14e'; octx.font = 'bold 34px system-ui';
        octx.fillText('!', x, y - 112 + Math.sin(Date.now() / 250) * 5);
      }
    }
    // titles + gear-rarity glow over players
    if (settings.names) for (const p of state.players) {
      const x = Xw(p.x), y = Yw(p.y) - (p.mounted || p.flyingMount ? 34 : 0);
      const rar = p.weaponRarity || (p.id === me.id && me.equipment && me.equipment.weapon && me.equipment.weapon.rarity);
      if (rar && rar !== 'common') {
        const col = (WORLD.RARITIES.find(r => r.id === rar) || {}).color || '#fff';
        octx.strokeStyle = col; octx.globalAlpha = 0.55 + Math.sin(Date.now() / 300) * 0.25;
        octx.lineWidth = 3; octx.beginPath(); octx.ellipse(x, Yw(p.y) + 6, 30, 13, 0, 0, 7); octx.stroke();
        octx.globalAlpha = 1;
      }
      if (p.title) { octx.fillStyle = '#f2c14e'; octx.font = 'bold 12px system-ui';
        octx.shadowColor = '#000'; octx.shadowBlur = 4;
        octx.fillText(p.title, x, y - 158); octx.shadowBlur = 0; }
    }
    octx.restore(); } // back to screen space for arrow/weather/night
    // quest objective edge arrow
    const obj = questObjective();
    if (obj) {
      let sx, sy; // screen coords for arrow
      if (mode3d && THREE3D.project) {
        const pp = THREE3D.project(obj.x, obj.y, 90);
        if (pp) { sx = pp.x; sy = pp.y; }
        else { sx = innerWidth / 2 + (obj.x - me.x); sy = innerHeight / 2 + (obj.y - me.y); }
      } else { sx = X(obj.x); sy = Y(obj.y); }
      if (sx < 40 || sx > innerWidth - 40 || sy < 40 || sy > innerHeight - 40) {
        const a = Math.atan2(sy - innerHeight / 2, sx - innerWidth / 2);
        const ex = innerWidth / 2 + Math.cos(a) * (Math.min(innerWidth, innerHeight) / 2 - 56);
        const ey = innerHeight / 2 + Math.sin(a) * (Math.min(innerWidth, innerHeight) / 2 - 56);
        octx.save(); octx.translate(ex, ey); octx.rotate(a);
        octx.fillStyle = '#f2c14e'; octx.beginPath();
        octx.moveTo(18, 0); octx.lineTo(-10, -11); octx.lineTo(-10, 11); octx.closePath(); octx.fill();
        octx.restore();
        octx.fillStyle = '#ffe9b0'; octx.font = 'bold 12px system-ui';
        octx.shadowColor = '#000'; octx.shadowBlur = 4;
        octx.fillText(obj.ar, ex, ey + 28); octx.shadowBlur = 0;
      } else {
        octx.strokeStyle = '#f2c14e'; octx.lineWidth = 3;
        octx.beginPath(); octx.arc(sx, sy - 10, 26 + Math.sin(Date.now() / 280) * 5, 0, 7); octx.stroke();
      }
    }
    // weather particles
    if (!mode3d && weather.id !== 'clear') { // 3D has its own weather particles
      const heavy = weather.id === 'blizzard' || weather.id === 'sandstorm';
      const n = heavy ? particles.length : 70;
      octx.lineWidth = weather.id === 'rain' ? 1.6 : 2.4;
      for (let i = 0; i < n; i++) { const p = particles[i];
        const speed = weather.id === 'rain' ? 0.011 : weather.id === 'fog' ? 0.0006 : 0.004;
        p.y += speed * p.s; p.x += (weather.id === 'sand' || weather.id === 'sandstorm' ? 0.006 : p.drift * 0.0007) * p.s;
        if (p.y > 1.02) { p.y = -0.02; p.x = Math.random(); }
        if (p.x > 1.02) p.x = -0.02; if (p.x < -0.02) p.x = 1.02;
        const px = p.x * innerWidth, py = p.y * innerHeight;
        if (weather.id === 'rain') { octx.strokeStyle = 'rgba(160,200,255,.55)';
          octx.beginPath(); octx.moveTo(px, py); octx.lineTo(px - 3, py + 13 * p.s); octx.stroke(); }
        else if (weather.id === 'fog') { octx.fillStyle = 'rgba(220,228,235,.10)';
          octx.beginPath(); octx.ellipse(px, py, 130 * p.s, 30 * p.s, 0, 0, 7); octx.fill(); }
        else { octx.fillStyle = weather.id.startsWith('sand') ? 'rgba(222,192,126,.75)' : 'rgba(255,255,255,.9)';
          octx.beginPath(); octx.arc(px, py, 2.2 * p.s, 0, 7); octx.fill(); } }
    }
    // night tint (caves stay dark-tinted by their own palette; skip extra)
    if (!mode3d && clock.darkness > 0.02 && !map.caveInterior) { // 3D scene lighting handles night
      octx.fillStyle = 'rgba(8,12,38,' + clock.darkness.toFixed(3) + ')';
      octx.fillRect(0, 0, innerWidth, innerHeight);
      // warm light around the player + campfires at night
      const lights = [[me.x, me.y]].concat((map.campfires || []).map(f => [f.x, f.y]));
      octx.globalCompositeOperation = 'destination-out';
      for (const [lx, ly] of lights) {
        const g = octx.createRadialGradient(X(lx), Y(ly), 10, X(lx), Y(ly), 190);
        g.addColorStop(0, 'rgba(0,0,0,' + Math.min(0.9, clock.darkness + 0.25) + ')');
        g.addColorStop(1, 'rgba(0,0,0,0)');
        octx.fillStyle = g; octx.beginPath(); octx.arc(X(lx), Y(ly), 190, 0, 7); octx.fill();
      }
      octx.globalCompositeOperation = 'source-over';
    }
    // entered-place toast + clock chip
    const place = D.placeAt(me.map, me.x, me.y);
    const placeKey = place ? me.map + ':' + place.ar : null;
    if (placeKey && placeKey !== lastPlace && lastPlace !== null) toast('📍 ' + place.ar);
    if (placeKey) lastPlace = placeKey;
    const chip = $('clockInfo');
    if (chip) { const hh = String(clock.hour).padStart(2, '0'), mm = String(clock.minute).padStart(2, '0');
      chip.textContent = clock.label + ' ' + hh + ':' + mm + ' · ' + weather.icon + ' ' + weather.ar +
        (place ? ' · 📍 ' + place.ar : ''); }
  }
  requestAnimationFrame(drawOverlay);

  // ---------- HUD additions: clock chip, quest tracker, buff timers, target bar ----------
  const topbar = $('topbar');
  if (topbar && !$('clockInfo')) { const s = document.createElement('span'); s.id = 'clockInfo';
    topbar.insertBefore(s, $('menuBtn')); }
  const tracker = document.createElement('div'); tracker.id = 'questTracker'; tracker.className = 'hidden';
  document.body.appendChild(tracker);
  const buffTimers = document.createElement('div'); buffTimers.id = 'buffTimers';
  document.body.appendChild(buffTimers);
  setInterval(() => {
    if (typeof me === 'undefined' || !me) { tracker.classList.add('hidden'); return; }
    const q = me.quest;
    if (q && q.current) { tracker.classList.remove('hidden');
      tracker.innerHTML = '📜 <b>' + esc(q.current.ar) + '</b> (' + (q.index + 1) + '/' + q.total + ')<br>' +
        esc(q.current.desc) + '<br><b>' + q.current.progress + '/' + q.current.need + '</b>' +
        ' · الجائزة: ' + q.current.reward.xp + ' خبرة' +
        (q.current.reward.gold ? ' و' + q.current.reward.gold + ' ذهب' : '');
    } else if (q) { tracker.classList.remove('hidden');
      tracker.innerHTML = '📜 <b>خلصت مهام البداية كلها</b> — العالم مفتوح لك!'; }
    else tracker.classList.add('hidden');
    const now = Date.now();
    buffTimers.innerHTML = (me.buffs || []).filter(b => b.until > now)
      .map(b => '<span title="بف مؤقت">✨ ' + esc(b.ar) + ' ' + Math.ceil((b.until - now) / 1000) + 'ث</span>').join('');
    // skill cooldown overlays
    try { document.querySelectorAll('#hotbar .skill').forEach((btn, i) => {
      const sk = WORLD.SKILLS[me.class][i]; if (!sk) return;
      const left = Math.max(0, ((skillCdEnd[sk.id] || 0) - now) / 1000);
      let cd = btn.querySelector('.cd');
      if (left > 0.05) { if (!cd) { cd = document.createElement('div'); cd.className = 'cd'; btn.appendChild(cd); }
        cd.textContent = left.toFixed(1); }
      else if (cd) cd.remove();
      btn.style.opacity = me.mp < sk.mp ? 0.55 : 1;
    }); } catch (e) {}
    // target HP bar under targetInfo
    try { const ti = $('targetInfo'); let bar = $('targetBar');
      if (!bar && ti) { bar = document.createElement('div'); bar.id = 'targetBar';
        bar.innerHTML = '<div id="targetBarFill"></div>'; ti.after(bar); }
      const ent = target && typeof findEnt === 'function' ? findEnt(target) : null;
      if (bar) { bar.style.display = ent ? 'block' : 'none';
        if (ent) $('targetBarFill').style.width = Math.max(0, Math.min(100, 100 * ent.hp / ent.maxHp)) + '%'; }
    } catch (e) {}
  }, 250);

  // ---------- NPC dialogue (wrap interact) ----------
  function nearNpc() {
    if (!me) return null; const map = WORLD.MAPS[me.map];
    let best = null, bd = 185;
    for (const n of D.npcsForMap(map)) { const d = Math.hypot(me.x - n.x, me.y - n.y); if (d < bd) { bd = d; best = n; } }
    return best;
  }
  function openNpc(n) {
    const role = D.NPC_ROLES[n.id];
    npcLineIdx[n.id] = ((npcLineIdx[n.id] || 0) + 1) % role.lines.length;
    const line = role.lines[npcLineIdx[n.id]];
    const q = me.quest && me.quest.current;
    const questHint = q && ((q.id === 'talk_guide' && n.id === 'guide') ||
      (q.id === 'talk_shops' && ['blacksmith', 'stable', 'potions'].includes(n.id)))
      ? '<p class="sub">📜 مهمتك الحالية: ' + esc(q.ar) + ' — ' + esc(q.desc) + '</p>' : '';
    const shopBtn = WORLD.SHOPS[n.id]
      ? '<button onclick="openShop(\'' + n.id + '\')">' + role.icon + ' افتح ' + esc(WORLD.SHOPS[n.id].ar) + '</button>' : '';
    openPanel('<h2>' + role.icon + ' ' + esc(n.name) + '</h2><p class="sub">' + esc(n.role) + ' — ' +
      esc(WORLD.KINGDOMS[WORLD.MAPS[me.map].kingdom].ar) + '</p>' +
      '<p style="font-size:17px;line-height:1.8">«' + esc(line) + '»</p>' + questHint +
      '<div class="row">' + shopBtn + '<button class="alt" onclick="document.getElementById(\'panel\').classList.add(\'hidden\')">وداعًا</button></div>');
    send({ t: 'npcTalk', npc: n.id });
  }
  if (typeof interact === 'function') {
    const origInteract = interact;
    window.interact = function () { const n = nearNpc(); if (n) return openNpc(n); return origInteract(); };
    const ib = $('interactBtn'); if (ib) ib.onclick = () => window.interact();
  }

  // ---------- character sheet ----------
  const side = $('sideBtns');
  if (side && !$('charBtn')) {
    const b = document.createElement('button'); b.id = 'charBtn'; b.textContent = '📜 الشخصية';
    b.title = 'ورقة الشخصية: لقب وإحصائيات وعتاد ومهام';
    side.appendChild(b);
    b.onclick = () => { if (!me) return;
      const cls = WORLD.CLASSES[me.class] || {};
      const w = me.equipment && me.equipment.weapon, a = me.equipment && me.equipment.armor;
      const atk = me.stats && me.stats.atk != null ? me.stats.atk
        : Math.round(cls.atk + me.level * 3 + (w ? w.atk : 0));
      const def = me.stats && me.stats.def != null ? me.stats.def
        : Math.round(cls.def + me.level + (a ? a.def : 0));
      const gear = (it, label, stat) => it
        ? label + ': <b style="color:' + ((WORLD.RARITIES.find(r => r.id === it.rarity) || {}).color || '#fff') + '">' +
          esc(it.ar) + (it.plus ? ' +' + it.plus : '') + '</b> (' + esc(D.RARITY_DESC[it.rarity] || '') + ') ' +
          stat + ' ' + (it.atk || it.def || 0) +
          (it.maxDurability ? ' · متانة ' + (it.durability == null ? it.maxDurability : it.durability) + '/' + it.maxDurability : '')
        : label + ': لا شيء';
      const st = me.lifetime || {};
      const q = me.quest;
      openPanel('<h2>' + (cls.icon || '') + ' ' + esc(me.name) + '</h2>' +
        '<p class="sub">' + esc(me.title || D.titleFor(me)) + ' · ' + esc(cls.ar || me.class) + ' ' +
        (me.gender === 'female' ? '♀' : '♂') + ' · ' + esc(WORLD.KINGDOMS[me.kingdom].ar) + '</p>' +
        '<p>لفل <b>' + me.level + '</b> · خبرة ' + me.xp + '/' + me.xpNeed +
        '<br>❤️ صحة ' + me.hp + '/' + me.maxHp + ' · 🔵 مانا ' + me.mp + '/' + me.maxMp +
        (state.settings.hunger ? ' · 🍗 شبع ' + me.hunger + '%' : '') +
        '<br>⚔️ هجوم <b>' + atk + '</b> · 🛡️ دفاع <b>' + def + '</b> · 🪙 ذهب ' + me.gold + '</p>' +
        '<p>' + gear(w, 'السلاح', 'هجوم') + '<br>' + gear(a, 'الدرع', 'دفاع') + '</p>' +
        '<p>🐴 الحصان: ' + esc((WORLD.HORSES.find(h => h.id === me.horse) || {}).ar || 'لا حصان') +
        (me.horseProg ? ' (لفل ' + me.horseProg.level + ')' : '') +
        '<br>🕊️ الطائر: ' + esc((WORLD.FLYING_MOUNTS.find(f => f.id === me.flyingOwned) || {}).ar || 'لا شيء') +
        '<br>🐾 مخلوق الكتف: ' + esc((WORLD.PETS.find(p => p.id === me.pet) || {}).ar || 'لا شيء') + '</p>' +
        '<h3>📜 المهام</h3><p>' + (q && q.current
          ? '<b>' + esc(q.current.ar) + '</b> — ' + esc(q.current.desc) + ' (' + q.current.progress + '/' + q.current.need + ')'
          : 'خلصت مهام البداية كلها.') + '</p>' +
        '<h3>🏅 سجلك</h3><p>وحوش قتلتها: ' + (st.kills || 0) + ' · زعماء: ' + (st.bossKills || 0) +
        ' · أحجار كسرتها: ' + (st.stonesBroken || 0) + ' · سمك اصطدته: ' + (st.fishCaught || 0) +
        ' · قتلات PvP: ' + (st.pvpKills || 0) + ' · مرات سقطت: ' + (st.deaths || 0) + '</p>');
    };
  }

  // ---------- tooltips ----------
  const tip = document.createElement('div'); tip.id = 'tooltip'; tip.className = 'hidden';
  document.body.appendChild(tip);
  function showTip(html, x, y) { tip.innerHTML = html; tip.classList.remove('hidden');
    tip.style.left = Math.min(innerWidth - 280, x + 14) + 'px';
    tip.style.top = Math.max(8, y - tip.offsetHeight - 12) + 'px'; }
  document.addEventListener('mouseover', e => {
    const skBtn = e.target.closest && e.target.closest('#hotbar .skill');
    if (skBtn && me) { const sk = WORLD.SKILLS[me.class][+skBtn.dataset.i];
      if (sk) return showTip('<b>' + sk.icon + ' ' + esc(sk.ar) + '</b> (زر ' + (+skBtn.dataset.i + 1) + ')<br>' +
        esc(D.SKILL_DESC[sk.id] || '') + '<br>مانا ' + sk.mp + ' · انتظار ' + sk.cd + 'ث' +
        (sk.range ? ' · مدى ' + sk.range : '') + (sk.aoe ? ' · منطقة ' + sk.aoe : ''), e.clientX, e.clientY); }
    const row = e.target.closest && e.target.closest('.itemRow');
    if (row) { const text = row.textContent;
      const kind = row.dataset.kind || Object.keys(D.ITEM_DESC).find(k =>
        text.includes({ potion_hp: 'جرعة صحة', potion_mp: 'جرعة مانا', herb: 'أعشاب', bait: 'طُعم',
          rod: 'صنارة', meat: 'لحم', food: 'مشوي' }[k] || '\0'));
      const rarAr = D.RARITY_DESC[row.dataset.rarity] ||
        (Object.entries(D.RARITY_DESC).find(([, ar]) => text.includes(ar)) || [])[1];
      const desc = D.ITEM_DESC[kind] || (text.includes('هجوم') ? D.ITEM_DESC.weapon :
        text.includes('دفاع') ? D.ITEM_DESC.armor : null);
      if (desc) return showTip((row.dataset.ar ? '<b>' + esc(row.dataset.ar) + '</b><br>' : '') +
        esc(desc) + (rarAr ? '<br>الندرة: ' + esc(rarAr) : ''), e.clientX, e.clientY); }
    const t = e.target.closest && e.target.closest('[data-tip]');
    if (t) return showTip(esc(t.dataset.tip), e.clientX, e.clientY);
    tip.classList.add('hidden');
  });
  document.addEventListener('mouseout', e => {
    if (!e.relatedTarget || !tip.contains(e.relatedTarget)) tip.classList.add('hidden'); });

  // ---------- chat timestamps ----------
  const chatLog = $('chatLog');
  if (chatLog) new MutationObserver(muts => { if (!settings.chatTime) return;
    for (const m of muts) for (const node of m.addedNodes) {
      if (node.nodeType === 1 && !node.dataset.timed) { node.dataset.timed = '1';
        const d = new Date();
        node.textContent = '[' + String(d.getHours()).padStart(2, '0') + ':' +
          String(d.getMinutes()).padStart(2, '0') + '] ' + node.textContent; } }
  }).observe(chatLog, { childList: true });

  // ---------- class / kingdom preview + auth hints ----------
  const classSel = $('charClass');
  if (classSel && !$('classDesc')) {
    const p = document.createElement('p'); p.id = 'classDesc'; p.className = 'sub';
    classSel.closest('.row').after(p);
    const upd = () => { const c = WORLD.CLASSES[classSel.value];
      p.textContent = c.icon + ' ' + c.ar + ': ' + (D.CLASS_DESC[classSel.value] || '') +
        ' (صحة ' + c.hp + ' · مانا ' + c.mp + ' · هجوم ' + c.atk + ' · مدى ' + c.range + ')'; };
    classSel.addEventListener('change', upd); upd();
  }
  const pass = $('pass');
  if (pass && !$('passHint')) { const p = document.createElement('p');
    p.id = 'passHint'; p.className = 'sub'; p.textContent = 'كلمة المرور 10 أحرف فأكثر. أول حساب على السيرفر يصير المدير.';
    pass.after(p); }
  const charName = $('charName');
  if (charName) charName.placeholder = 'اسم الشخصية (فريد، حتى 20 حرفًا)';

  // ---------- settings UI in main menu ----------
  const menuPanel = document.querySelector('#mainMenu .panel');
  if (menuPanel && !$('settingsBox')) {
    const box = document.createElement('div'); box.id = 'settingsBox';
    box.innerHTML = '<h3>⚙️ الإعدادات</h3>' +
      '<label>جودة الرسوم <select id="setQuality">' +
      '<option value="low">منخفضة (بطارية)</option><option value="medium">متوسطة</option>' +
       '<option value="high">عالية (Upscale)</option><option value="ultra">فائقة Ultra (تلفزيون/PC)</option></select></label>' +
      '<p class="sub">العالية Extra Upscale ترفع دقة الرسم الداخلية حتى 1.45× بحد آمن للأداء، وUltra حتى 1.9× للتلفزيون والكمبيوتر القوي. على ROG Ally جرّب العالية أولًا، وخفّض لمتوسطة إذا لاحظت هبوط إطارات بالقرية الموسعة.</p>' +
      '<h3>🎮 Steam Deck والأداء</h3>' +
      '<p class="sub" id="deckInfo"></p>' +
      '<label>وضع Steam Deck <select id="setDeckMode">' +
      '<option value="auto">تلقائي (1280×800)</option><option value="on">شغال دايمًا</option>' +
      '<option value="off">مطفي</option></select></label>' +
      '<label>حد الإطارات <select id="setFps">' +
      '<option value="0">بدون حد (تردد الشاشة)</option><option value="30">30 (بطارية)</option>' +
      '<option value="60">60 (Deck LCD)</option><option value="90">90 (Deck OLED)</option></select></label>' +
      '<label class="switchRow">🔋 توفير البطارية (30 إطار + رسوم أخف + بلا طقس) <input type="checkbox" id="setBattery"></label>' +
      '<p class="sub">يد Deck: عصا يسار/D-pad حركة، عصا يمين للكاميرا ثلاثية الأبعاد، A هجوم، B تفاعل/رجوع، X/Y/LB/RB مهارات، LT اندفاع، RT هجوم، ☰ قائمة، ⧉ حقيبة، L3 حصان، R3 تبديل هدف. لوحات اللمس تشتغل كماوس، والمجاديف الخلفية اربطها بمفاتيح من تخطيط Steam (INSTALL.md).</p>' +
      '<label class="switchRow">حجم مؤثرات الصوت <input type="range" id="setSfx" min="0" max="1" step="0.1"></label>' +
      '<label class="switchRow">حجم الصوت القربي <input type="range" id="setVoice" min="0" max="1" step="0.1"></label>' +
      '<label class="switchRow">🌦️ الطقس <input type="checkbox" id="setWeather"></label>' +
      '<label class="switchRow">🏷️ أسماء وألقاب فوق الشخصيات <input type="checkbox" id="setNames"></label>' +
      '<label class="switchRow">🕐 وقت بالشات <input type="checkbox" id="setChatTime"></label>' +
      '<h3>⌨️ أزرار التحكم (اضغط الزر ثم أي مفتاح)</h3>' +
      ['interact:تفاعل', 'mount:حصان', 'fish:صيد', 'menu:القائمة'].map(s => {
        const [k, ar] = s.split(':');
        return '<div class="itemRow"><span>' + ar + '</span>' +
          '<button class="alt keyBind" data-key="' + k + '">' + esc(settings.keys[k]) + '</button></div>'; }).join('') +
      '<p class="sub">الإعدادات تنحفظ على هذا الجهاز. أزرار 1-4 للمهارات والحركة WASD ثابتة.</p>';
    const closeBtn = $('menuClose');
    menuPanel.insertBefore(box, closeBtn);
    $('setQuality').value = settings.quality;
    $('setDeckMode').value = settings.deckMode || 'auto';
    $('setFps').value = String(settings.fpsLimit || 0);
    $('setBattery').checked = !!settings.batterySaver;
    if (window.STEAM_DECK) window.STEAM_DECK.refreshLayout();
    $('setSfx').value = settings.sfxVol; $('setVoice').value = settings.voiceVol;
    $('setWeather').checked = settings.weather; $('setNames').checked = settings.names;
    $('setChatTime').checked = settings.chatTime;
    $('setQuality').onchange = e => { settings.quality = e.target.value; saveSettings(); applyQuality(); };
    $('setDeckMode').onchange = e => { settings.deckMode = e.target.value; saveSettings();
      if (window.STEAM_DECK) window.STEAM_DECK.refreshLayout(); };
    $('setFps').onchange = e => { settings.fpsLimit = +e.target.value; saveSettings(); };
    $('setBattery').onchange = e => { settings.batterySaver = e.target.checked; saveSettings(); applyQuality(); };
    $('setSfx').oninput = e => { settings.sfxVol = +e.target.value; saveSettings(); };
    $('setVoice').oninput = e => { settings.voiceVol = +e.target.value; saveSettings(); };
    $('setWeather').onchange = e => { settings.weather = e.target.checked; saveSettings(); };
    $('setNames').onchange = e => { settings.names = e.target.checked; saveSettings(); };
    $('setChatTime').onchange = e => { settings.chatTime = e.target.checked; saveSettings(); };
    box.querySelectorAll('.keyBind').forEach(btn => btn.onclick = () => {
      btn.textContent = 'اضغط مفتاحًا…';
      const capture = e => { e.preventDefault(); e.stopPropagation();
        settings.keys[btn.dataset.key] = e.key.toLowerCase();
        btn.textContent = settings.keys[btn.dataset.key]; saveSettings();
        removeEventListener('keydown', capture, true); };
      addEventListener('keydown', capture, true);
    });
  }
  // remapped keys (capture phase, before game handler; ignore while typing)
  addEventListener('keydown', e => {
    if (!me || /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
    const k = e.key.toLowerCase(), keys = settings.keys;
    const def = { interact: 'e', mount: 'h', fish: 'f', menu: 'escape' };
    for (const action of Object.keys(def)) {
      if (k === keys[action] && keys[action] !== def[action]) {
        e.preventDefault(); e.stopPropagation();
        if (action === 'interact') window.interact();
        else if (action === 'mount') send({ t: 'mount', kind: 'horse' });
        else if (action === 'fish' && typeof fishingKey === 'function') fishingKey();
        else if (action === 'menu' && typeof toggleMenu === 'function') toggleMenu();
        return;
      }
    }
  }, true);

  // ---------- accessibility labels ----------
  const labels = { menuBtn: 'القائمة الرئيسية', invBtn: 'الحقيبة', friendsBtn: 'الأصدقاء',
    interactBtn: 'تفاعل', mountBtn: 'ركوب الحصان', flyBtn: 'الطيران', atkBtn: 'هجوم',
    panelClose: 'إغلاق', chatSend: 'إرسال الرسالة', loginBtn: 'دخول', registerBtn: 'حساب جديد' };
  for (const [id, ar] of Object.entries(labels)) { const el = $(id);
    if (el && !el.getAttribute('aria-label')) el.setAttribute('aria-label', ar); }
  if (chatLog) { chatLog.setAttribute('role', 'log'); chatLog.setAttribute('aria-live', 'polite'); }
  for (const id of ['user', 'pass', 'charName', 'chatInput']) { const el = $(id);
    if (el && el.placeholder) el.setAttribute('aria-label', el.placeholder); }
  applyQuality();
})();
