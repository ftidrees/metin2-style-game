'use strict';
/* Steam Deck / handheld layer: device detection, compact/TV layout classes,
   gamepad menu navigation, button hints, frame-rate gate for battery saving,
   wake lock and fullscreen helper. Loaded before game.js; game logic and the
   server stay authoritative. Raw trackpads/back paddles are not exposed by
   the standard Gamepad API in browsers — in Gaming Mode Steam Input maps the
   trackpads to mouse pointer events (already handled) and the paddles can be
   mapped to keyboard keys in the Steam controller layout (see INSTALL.md). */
(function () {
  const $ = id => document.getElementById(id);
  const params = new URLSearchParams(location.search);

  function savedSettings() {
    if (window.GAME_SETTINGS) return window.GAME_SETTINGS;
    try { return JSON.parse(localStorage.getItem('rk_settings') || '{}'); } catch (e) { return {}; }
  }
  function isDeckScreen() {
    const sw = (screen && screen.width) || innerWidth, sh = (screen && screen.height) || innerHeight;
    const deckSize = (Math.abs(sw - 1280) <= 2 && Math.abs(sh - 800) <= 2) ||
      (Math.abs(innerWidth - 1280) <= 2 && Math.abs(innerHeight - 800) <= 2);
    const linuxTouch = /Linux/.test(navigator.userAgent || '') &&
      (navigator.maxTouchPoints > 0 || 'ontouchstart' in window);
    return deckSize && linuxTouch;
  }
  function gamepadIsDeck(gp) {
    return !!gp && /steam|valve|deck/i.test(gp.id || '');
  }
  function deckModeOn() {
    if (params.get('deck') === '1') return true;
    if (params.get('deck') === '0') return false;
    const mode = savedSettings().deckMode || 'auto';
    if (mode === 'on') return true;
    if (mode === 'off') return false;
    return isDeckScreen() || [...(navigator.getGamepads ? navigator.getGamepads() : [])].some(gamepadIsDeck);
  }
  function refreshLayout() {
    const deck = deckModeOn();
    document.body.classList.toggle('deck-mode', deck);
    document.body.classList.toggle('compact-hud',
      deck || (innerWidth <= 1280 && innerHeight <= 820));
    document.body.classList.toggle('tv-mode',
      params.get('tv') === '1' || innerWidth >= 1600);
    document.body.classList.toggle('touch-on', navigator.maxTouchPoints > 0);
    const pads = navigator.getGamepads ? [...navigator.getGamepads()] : [];
    document.body.classList.toggle('gamepad-on', pads.some(g => g && g.connected));
    const info = $('deckInfo');
    if (info) info.textContent = deck
      ? '🎮 وضع Steam Deck شغال (' + innerWidth + '×' + innerHeight + ') — واجهة مدمجة وتلميحات أزرار.'
      : '🎮 وضع Steam Deck: تلقائي (شاشة 1280×800 أو يد Steam) — أو شغّله يدويًا من هنا.';
    return deck;
  }

  // ---------- frame-rate gate (FPS limit + battery saver) ----------
  const lastFrame = {};
  function effectiveFps() {
    const s = savedSettings();
    if (s.batterySaver) return 30;
    const fps = +s.fpsLimit || 0;
    return [30, 60, 90].includes(fps) ? fps : 0; // 0 = unlimited (display refresh)
  }
  window.DECK_FRAME = {
    should(key) {
      const fps = effectiveFps();
      if (!fps) return true;
      const now = performance.now(), minGap = 1000 / fps - 1;
      if (lastFrame[key] && now - lastFrame[key] < minGap) return false;
      lastFrame[key] = now;
      return true;
    },
    effectiveFps,
  };

  // ---------- button hints bar ----------
  function buildHints() {
    if ($('deckHints')) return;
    const bar = document.createElement('div');
    bar.id = 'deckHints';
    bar.setAttribute('aria-label', 'تلميحات أزرار يد التحكم');
    bar.innerHTML =
      '<span><b>Ⓐ</b> هجوم/تأكيد</span><span><b>Ⓑ</b> تفاعل/رجوع</span>' +
      '<span><b>ⓍⓎ</b> مهارات</span><span><b>LB/RB</b> مهارات</span>' +
      '<span><b>LT</b> اندفاع</span><span><b>RT</b> هجوم</span>' +
      '<span><b>☰</b> القائمة</span><span><b>⧉</b> الحقيبة</span>' +
      '<button id="deckFullscreen" class="alt" title="ملء الشاشة (وضع سطح المكتب)">⛶</button>';
    document.body.appendChild(bar);
    $('deckFullscreen').onclick = () => {
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      else document.documentElement.requestFullscreen().catch(() => {});
    };
  }

  // ---------- gamepad menu navigation (overlays + auth screen) ----------
  const OVERLAYS = ['adminChars', 'adminTool', 'panel', 'mainMenu', 'auth'];
  function openOverlay() {
    for (const id of OVERLAYS) { const el = $(id);
      if (el && !el.classList.contains('hidden')) return el; }
    return null;
  }
  function focusables(root) {
    return [...root.querySelectorAll('button, input, select, textarea, [tabindex]')]
      .filter(el => !el.disabled && el.offsetParent !== null && !el.classList.contains('hidden'));
  }
  function moveFocus(root, dx, dy) {
    const items = focusables(root);
    if (!items.length) return;
    const cur = document.activeElement;
    if (!items.includes(cur)) { items[0].focus(); return; }
    const r = cur.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    let best = null, bestScore = Infinity;
    for (const el of items) {
      if (el === cur) continue;
      const b = el.getBoundingClientRect(), bx = b.left + b.width / 2, by = b.top + b.height / 2;
      const vx = bx - cx, vy = by - cy;
      if (dx && Math.sign(vx) !== dx) continue;
      if (dy && Math.sign(vy) !== dy) continue;
      const score = Math.abs(dx ? vx : vy) + Math.abs(dx ? vy : vx) * 3;
      if (score < bestScore) { bestScore = score; best = el; }
    }
    if (best) { best.focus(); best.scrollIntoView({ block: 'nearest' }); }
  }
  function closeTop(root) {
    if (!root) return;
    if (root.id === 'auth') return; // login screen: B just blurs
    if (root.id === 'mainMenu' && typeof toggleMenu === 'function') return toggleMenu();
    root.classList.add('hidden');
  }
  let navPrev = [], lastNavAt = 0;
  function pollNav() {
    const gp = navigator.getGamepads && [...navigator.getGamepads()].find(g => g && g.connected);
    const root = openOverlay();
    if (gp && root) {
      const btn = i => gp.buttons[i] && (gp.buttons[i].pressed || gp.buttons[i].value > 0.35);
      const pressed = i => btn(i) && !navPrev[i];
      const now = performance.now();
      const dz = v => Math.abs(v) < 0.55 ? 0 : Math.sign(v);
      let dx = (btn(15) ? 1 : 0) - (btn(14) ? 1 : 0) + dz(gp.axes[0] || 0);
      let dy = (btn(13) ? 1 : 0) - (btn(12) ? 1 : 0) + dz(gp.axes[1] || 0);
      dx = Math.sign(dx); dy = Math.sign(dy);
      if ((dx || dy) && now - lastNavAt > 190) {
        lastNavAt = now;
        // RTL page: D-pad right should move focus visually right.
        if (dx) moveFocus(root, dx, 0); else moveFocus(root, 0, dy);
      }
      if (pressed(0)) { // A: confirm focused control
        const cur = document.activeElement;
        if (cur && root.contains(cur) && cur.tagName !== 'INPUT' && cur.tagName !== 'TEXTAREA') cur.click();
        else if (cur && root.contains(cur)) cur.focus(); // text field: Steam+X opens keyboard
        else moveFocus(root, 0, 1);
      }
      if (pressed(1)) closeTop(root); // B: back
      navPrev = gp.buttons.map(b => b.pressed || b.value > 0.35);
    } else {
      navPrev = [];
    }
    setTimeout(pollNav, 90);
  }

  // ---------- wake lock + low-battery hint (handheld niceties) ----------
  let wakeLock = null;
  async function keepAwake() {
    if (!deckModeOn() || !navigator.wakeLock || wakeLock) return;
    try { wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; }); } catch (e) {}
  }
  addEventListener('pointerdown', keepAwake);
  addEventListener('gamepadconnected', e => {
    refreshLayout(); keepAwake();
    if (typeof toast === 'function') toast('🎮 يد تحكم متصلة: ' + (e.gamepad.id || '').slice(0, 42));
  });
  addEventListener('gamepaddisconnected', refreshLayout);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) keepAwake(); });
  if (navigator.getBattery) {
    navigator.getBattery().then(bat => {
      let warned = false;
      const check = () => {
        document.body.classList.toggle('low-battery', bat.level < 0.25 && !bat.charging);
        if (!warned && bat.level < 0.2 && !bat.charging && deckModeOn() && typeof toast === 'function') {
          warned = true;
          toast('🔋 البطارية منخفضة — فعّل «توفير البطارية» من القائمة الرئيسية (☰)');
        }
      };
      bat.addEventListener('levelchange', check);
      bat.addEventListener('chargingchange', check);
      check();
    }).catch(() => {});
  }

  addEventListener('resize', refreshLayout);
  addEventListener('rk-settings', refreshLayout);
  buildHints();
  refreshLayout();
  pollNav();

  window.STEAM_DECK = { refreshLayout, deckModeOn, isDeckScreen, gamepadIsDeck, effectiveFps, openOverlay };
})();
