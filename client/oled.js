'use strict';
/* OLED display layer: true-black night/caves, richer color + contrast,
   adjustable brightness/gamma, dynamic lights (player, campfires, glowing
   stones, portals), burn-in protection (idle dim + pixel shift + hide HUD),
   and resolution classes for OLED TVs / phones / handhelds.
   Loaded after details.js so it can join the settings panel; it only reads
   game globals (me/state/WORLD/DETAILS) and never touches game logic.
   Honest browser limits: a web page cannot reliably detect an OLED panel or
   switch the display into HDR mode — "auto" uses the platform hints the
   browser does expose (dynamic-range / color-gamut media queries), and the
   HDR styling only takes effect where the browser/OS already renders the
   page in a wide-gamut/HDR pipeline. Manual on/off always wins. */
(function () {
  const $ = id => document.getElementById(id);
  const params = new URLSearchParams(location.search);
  const DEF = { oledMode: 'auto', oledBrightness: 1, oledGamma: 1,
    oledBurnIn: true, oledHideHud: false };
  const settings = window.GAME_SETTINGS || {};
  for (const k of Object.keys(DEF)) if (settings[k] === undefined) settings[k] = DEF[k];
  window.GAME_SETTINGS = settings;
  function saveSettings() {
    try { localStorage.setItem('rk_settings', JSON.stringify(settings)); } catch (e) {}
    dispatchEvent(new CustomEvent('rk-settings'));
  }
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, +v || lo));

  // ---------- platform hints (what the browser actually exposes) ----------
  const mq = q => { try { return matchMedia(q).matches; } catch (e) { return false; } };
  function hdrSupported() { return mq('(dynamic-range: high)'); }
  function wideGamut() { return mq('(color-gamut: rec2020)') || mq('(color-gamut: p3)'); }
  function resolutionClass() {
    const w = Math.max(innerWidth, (screen && screen.width) || 0);
    const h = Math.max(innerHeight, (screen && screen.height) || 0);
    if (Math.abs(innerWidth - 1280) <= 2 && Math.abs(innerHeight - 800) <= 2) return 'handheld'; // Steam Deck OLED
    if (w >= 3200) return 'tv-4k';            // 3840×2160 OLED TVs
    if (w >= 2200) return 'tv-qhd';           // 2560×1440 OLED monitors/TVs
    if (w >= 1700) return 'tv-fhd';           // 1920×1080 OLED TVs
    if (innerHeight > innerWidth) return 'phone'; // portrait OLED phones
    return 'standard';
  }
  function oledOn() {
    if (params.get('oled') === '1') return true;
    if (params.get('oled') === '0') return false;
    if (settings.oledMode === 'on') return true;
    if (settings.oledMode === 'off') return false;
    return hdrSupported() || wideGamut(); // auto: platform hint only
  }

  // ---------- gamma via SVG feComponentTransfer (real gamma, not contrast) ----------
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('width', '0'); svg.setAttribute('height', '0');
  svg.style.cssText = 'position:absolute;width:0;height:0;pointer-events:none';
  svg.innerHTML = '<filter id="oledGamma" x="-5%" y="-5%" width="110%" height="110%">' +
    '<feComponentTransfer>' +
    '<feFuncR type="gamma" amplitude="1" exponent="1" offset="0"/>' +
    '<feFuncG type="gamma" amplitude="1" exponent="1" offset="0"/>' +
    '<feFuncB type="gamma" amplitude="1" exponent="1" offset="0"/>' +
    '</feComponentTransfer></filter>';
  document.body.appendChild(svg);
  function applyGamma() {
    const g = clamp(settings.oledGamma, 0.7, 1.4);
    svg.querySelectorAll('feFuncR,feFuncG,feFuncB')
      .forEach(f => f.setAttribute('exponent', g.toFixed(3)));
  }

  // ---------- apply mode / classes / CSS variables ----------
  function refresh() {
    const on = oledOn(), cls = resolutionClass();
    document.body.classList.toggle('oled-mode', on);
    document.body.classList.toggle('oled-hdr', on && hdrSupported());
    document.body.classList.toggle('oled-wide-gamut', on && wideGamut());
    for (const c of ['tv-4k', 'tv-qhd', 'tv-fhd', 'handheld', 'phone', 'standard'])
      document.body.classList.toggle('oled-' + c, on && cls === c);
    document.body.classList.toggle('oled-hide-hud', on && !!settings.oledHideHud);
    if (!on) document.body.classList.remove('oled-idle');
    document.documentElement.style.setProperty('--oled-brightness',
      clamp(settings.oledBrightness, 0.7, 1.3).toFixed(3));
    applyGamma();
    const info = $('oledInfo');
    if (info) info.textContent = '🖤 OLED: ' + (on ? 'شغال' : 'مطفي') +
      ' · الشاشة ' + innerWidth + '×' + innerHeight + ' (' + cls + ')' +
      ' · HDR ' + (hdrSupported() ? 'مدعوم من المتصفح/النظام' : 'غير معلن من المتصفح') +
      ' · ألوان واسعة ' + (wideGamut() ? 'P3/Rec2020' : 'sRGB') +
      '. المتصفح ما يقدر يكشف لوحة OLED ولا يفرض HDR؛ «تلقائي» يعتمد على تلميحات المنصة، والتشغيل اليدوي يغلبها.';
    return on;
  }

  // ---------- true-black night/cave overlay with dynamic lights ----------
  const ov = document.createElement('canvas'); ov.id = 'oledOverlay';
  ov.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:16';
  document.body.appendChild(ov);
  const octx = ov.getContext('2d');
  function drawLights() {
    requestAnimationFrame(drawLights);
    if (window.DECK_FRAME && !window.DECK_FRAME.should('oled')) return; // FPS limit / battery saver
    const dpr = Math.min(2, devicePixelRatio || 1);
    if (ov.width !== innerWidth * dpr) { ov.width = innerWidth * dpr; ov.height = innerHeight * dpr; }
    octx.setTransform(dpr, 0, 0, dpr, 0, 0);
    octx.clearRect(0, 0, innerWidth, innerHeight);
    if (window.THREE3D && THREE3D.active) return; // 3D scene lighting does night/caves; burn-in + filters stay
    if (!oledOn() || typeof me === 'undefined' || !me || !state) return;
    const map = WORLD.MAPS[me.map]; if (!map) return;
    const clock = window.DETAILS ? DETAILS.gameClock(Date.now()) : { darkness: 0 };
    // caves are always deep black; night scales past the normal tint to true black
    const alpha = map.caveInterior ? 0.86
      : clock.darkness > 0.02 ? Math.min(0.88, clock.darkness * 1.45) : 0;
    if (!alpha) return;
    const zoom = (window.GRAPHICS && window.GRAPHICS.zoom) || 1;
    const camX = me.x - innerWidth / zoom / 2, camY = me.y - innerHeight / zoom / 2;
    const X = x => (x - camX) * zoom, Y = y => (y - camY) * zoom, now = Date.now();
    octx.fillStyle = 'rgba(0,0,0,' + alpha.toFixed(3) + ')'; // pure black: OLED pixels off
    octx.fillRect(0, 0, innerWidth, innerHeight);
    // dynamic lights cut holes in the black: player, campfires (flicker),
    // glowing stones (pulse), portals
    const lights = [{ x: me.x, y: me.y, r: 230, a: 0.95 }];
    for (const f of map.campfires || [])
      lights.push({ x: f.x, y: f.y, r: 200 + Math.sin(now / 130 + f.x) * 22, a: 0.92 });
    for (const s of state.stones || [])
      lights.push({ x: s.x, y: s.y, r: 170 + Math.sin(now / 320 + s.x) * 26, a: 0.85 });
    if (map.portal) lights.push({ x: map.portal.x, y: map.portal.y, r: 150, a: 0.8 });
    for (const t of map.travel || []) lights.push({ x: t.x, y: t.y, r: 140, a: 0.75 });
    octx.globalCompositeOperation = 'destination-out';
    for (const L of lights) {
      const x = X(L.x), y = Y(L.y);
      if (x < -L.r || x > innerWidth + L.r || y < -L.r || y > innerHeight + L.r) continue;
      const g = octx.createRadialGradient(x, y, 8, x, y, L.r);
      g.addColorStop(0, 'rgba(0,0,0,' + L.a + ')');
      g.addColorStop(0.55, 'rgba(0,0,0,' + (L.a * 0.55).toFixed(3) + ')');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      octx.fillStyle = g; octx.beginPath(); octx.arc(x, y, L.r, 0, 7); octx.fill();
    }
    octx.globalCompositeOperation = 'source-over';
  }
  requestAnimationFrame(drawLights);

  // ---------- burn-in protection: idle dim + pixel shift ----------
  let lastActivity = Date.now(), shiftStep = 0;
  const bump = () => { lastActivity = Date.now();
    document.body.classList.remove('oled-idle'); };
  for (const ev of ['pointerdown', 'pointermove', 'keydown', 'touchstart', 'wheel'])
    addEventListener(ev, bump, { passive: true });
  const SHIFTS = [[0, 0], [2, 1], [-2, 1], [2, -1], [-2, -1], [0, 2]];
  setInterval(() => {
    const on = oledOn() && settings.oledBurnIn;
    // gamepad activity counts too (handheld/TV players may not touch keys)
    try { const gp = navigator.getGamepads &&
      [...navigator.getGamepads()].find(g => g && g.connected);
      if (gp && (gp.buttons.some(b => b.pressed) ||
          gp.axes.some(a => Math.abs(a) > 0.35))) bump(); } catch (e) {}
    document.body.classList.toggle('oled-idle',
      !!(on && Date.now() - lastActivity > 45000)); // dim static HUD after 45s idle
    if (on) { // tiny periodic pixel shift so static HUD never sits on one pixel
      shiftStep = (shiftStep + 1) % SHIFTS.length;
      document.documentElement.style.setProperty('--oled-shift-x', SHIFTS[shiftStep][0] + 'px');
      document.documentElement.style.setProperty('--oled-shift-y', SHIFTS[shiftStep][1] + 'px');
    }
  }, 15000);

  // ---------- hide HUD shortcut (F8) ----------
  addEventListener('keydown', e => {
    if (e.key !== 'F8') return;
    if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
    e.preventDefault();
    settings.oledHideHud = !settings.oledHideHud;
    saveSettings(); refresh(); syncUi();
    if (typeof toast === 'function')
      toast(settings.oledHideHud ? '🖤 الواجهة مخفية (F8 للإظهار)' : '🖤 الواجهة ظاهرة');
  });

  // ---------- settings UI (joins the details settings panel) ----------
  function syncUi() {
    if ($('setOledMode')) $('setOledMode').value = settings.oledMode;
    if ($('setOledBrightness')) $('setOledBrightness').value = settings.oledBrightness;
    if ($('setOledGamma')) $('setOledGamma').value = settings.oledGamma;
    if ($('setOledBurnIn')) $('setOledBurnIn').checked = !!settings.oledBurnIn;
    if ($('setOledHideHud')) $('setOledHideHud').checked = !!settings.oledHideHud;
  }
  const host = $('settingsBox') || document.querySelector('#mainMenu .panel');
  if (host && !$('oledBox')) {
    const box = document.createElement('div'); box.id = 'oledBox';
    box.innerHTML = '<h3>🖤 عرض OLED</h3>' +
      '<p class="sub" id="oledInfo"></p>' +
      '<label>وضع OLED <select id="setOledMode">' +
      '<option value="auto">تلقائي (تلميح HDR/ألوان واسعة)</option>' +
      '<option value="on">شغال دايمًا</option><option value="off">مطفي</option></select></label>' +
      '<label class="switchRow">سطوع OLED <input type="range" id="setOledBrightness" min="0.7" max="1.3" step="0.05"></label>' +
      '<label class="switchRow">غاما OLED <input type="range" id="setOledGamma" min="0.7" max="1.4" step="0.05"></label>' +
      '<label class="switchRow">🛡️ حماية احتراق الشاشة (تعتيم وإزاحة بسيطة عند الخمول) ' +
      '<input type="checkbox" id="setOledBurnIn"></label>' +
      '<label class="switchRow">إخفاء الواجهة (أو F8) <input type="checkbox" id="setOledHideHud"></label>' +
      '<p class="sub">سواد حقيقي بالليل والكهوف، ألوان أغنى وتباين أعلى، وإضاءة ديناميكية حولك وحول النيران والأحجار. ' +
      'يدعم دقات تلفزيونات OLED (1080p/1440p/4K) والجوال وSteam Deck OLED (1280×800).</p>';
    if (host.id === 'settingsBox') host.appendChild(box);
    else host.insertBefore(box, $('menuClose'));
    $('setOledMode').onchange = e => { settings.oledMode = e.target.value; saveSettings(); refresh(); };
    $('setOledBrightness').oninput = e => { settings.oledBrightness = +e.target.value; saveSettings(); refresh(); };
    $('setOledGamma').oninput = e => { settings.oledGamma = +e.target.value; saveSettings(); refresh(); };
    $('setOledBurnIn').onchange = e => { settings.oledBurnIn = e.target.checked; saveSettings(); refresh(); };
    $('setOledHideHud').onchange = e => { settings.oledHideHud = e.target.checked; saveSettings(); refresh(); };
    syncUi();
  }

  addEventListener('resize', refresh);
  addEventListener('rk-settings', refresh);
  refresh();

  window.OLED_DISPLAY = { refresh, oledOn, hdrSupported, wideGamut, resolutionClass,
    settings: () => ({ mode: settings.oledMode, brightness: settings.oledBrightness,
      gamma: settings.oledGamma, burnIn: !!settings.oledBurnIn, hideHud: !!settings.oledHideHud }) };
})();
