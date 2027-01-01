'use strict';
const $ = id => document.getElementById(id);
const canvas = $('game'), ctx = canvas.getContext('2d');
let W = 0, H = 0, DPR = 1;
function resize() { DPR = Math.min(2, devicePixelRatio || 1); W = innerWidth; H = innerHeight; canvas.width = W * DPR; canvas.height = H * DPR; }
addEventListener('resize', resize); resize();

let token = localStorage.getItem('rk_token') || '', isAdmin = false, ws = null;
// independent server-admin session: sessionStorage only (dies with the tab)
let adminToken = sessionStorage.getItem('rk_admin_token') || '', adminUser = '';
let state = null, me = null, target = null, fx = [], dmgNums = [], chatChannel = 'global';
let keys = {}, joy = { x: 0, y: 0 }, mouseTarget = null, skillCdEnd = {};
let particles = [], shakeMag = 0, comboShow = null, hitFlash = {};
// ---- synthesized combat sounds (no audio files) ----
let audioCtx = null;
function ensureAudio() { if (!audioCtx) { try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) {} }
  if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume(); }
addEventListener('pointerdown', ensureAudio); addEventListener('keydown', ensureAudio);
function tone(freq, dur, type, vol, slideTo) { if (!audioCtx || !$('sfxToggle').checked) return;
  const t = audioCtx.currentTime, o = audioCtx.createOscillator(), g = audioCtx.createGain();
  o.type = type || 'square'; o.frequency.setValueAtTime(freq, t);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(30, slideTo), t + dur);
  g.gain.setValueAtTime(vol || 0.05, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g); g.connect(audioCtx.destination); o.start(t); o.stop(t + dur); }
function noiseBurst(dur, vol, freq) { if (!audioCtx || !$('sfxToggle').checked) return;
  const t = audioCtx.currentTime, len = Math.floor(audioCtx.sampleRate * dur);
  const buf = audioCtx.createBuffer(1, len, audioCtx.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = audioCtx.createBufferSource(); src.buffer = buf;
  const f = audioCtx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = freq || 900;
  const g = audioCtx.createGain(); g.gain.value = vol || 0.08;
  src.connect(f); f.connect(g); g.connect(audioCtx.destination); src.start(t); }
function playSfx(name) { switch (name) {
  case 'hit': noiseBurst(0.07, 0.06, 1400); tone(180, 0.06, 'triangle', 0.04, 90); break;
  case 'crit': noiseBurst(0.12, 0.1, 2400); tone(880, 0.16, 'square', 0.05, 220); break;
  case 'hurt': tone(140, 0.12, 'sawtooth', 0.05, 70); break;
  case 'boom': noiseBurst(0.35, 0.14, 420); tone(70, 0.3, 'sine', 0.12, 34); break;
  case 'whoosh': noiseBurst(0.14, 0.045, 2600); break;
  case 'ice': tone(1500, 0.2, 'sine', 0.05, 2400); noiseBurst(0.1, 0.03, 5000); break;
  case 'zap': tone(1200, 0.14, 'sawtooth', 0.045, 160); break;
  case 'fire': noiseBurst(0.25, 0.08, 700); break;
  case 'arrows': noiseBurst(0.2, 0.04, 3200); break;
  case 'stab': noiseBurst(0.06, 0.07, 3000); tone(500, 0.07, 'triangle', 0.04, 180); break;
  case 'hiss': noiseBurst(0.3, 0.04, 4500); break;
  case 'snap': tone(300, 0.08, 'square', 0.06, 90); break;
  case 'horn': tone(196, 0.28, 'sawtooth', 0.05); tone(294, 0.28, 'sawtooth', 0.04); break;
  case 'chime': tone(880, 0.25, 'sine', 0.05); tone(1320, 0.3, 'sine', 0.035); break;
  case 'punch': noiseBurst(0.05, 0.09, 700); tone(120, 0.07, 'sine', 0.09, 55); break;
  case 'kick': noiseBurst(0.09, 0.12, 500); tone(85, 0.13, 'sine', 0.13, 40); break;
  case 'block': tone(420, 0.08, 'square', 0.05, 300); noiseBurst(0.04, 0.05, 1800); break;
  case 'levelup': [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => tone(f, 0.22, 'triangle', 0.06), i * 90)); break;
} }
function spawnParticles(x, y, color, n, speed) { for (let i = 0; i < n; i++) { const a = Math.random() * Math.PI * 2;
  particles.push({ x, y, vx: Math.cos(a) * (speed || 130) * (0.4 + Math.random()), vy: Math.sin(a) * (speed || 130) * (0.4 + Math.random()) - 60,
    born: performance.now(), life: 380 + Math.random() * 320, color: color || '#ffd76a', r: 2 + Math.random() * 3 }); }
  if (particles.length > 420) particles.splice(0, particles.length - 420); }
function onFx(m) {
  if (m.kind === 'dmg') { hitFlash[m.id] = performance.now();
    spawnParticles(m.x, m.y + 30, m.crit ? '#ffb52e' : (m.pvp ? '#ff8a8a' : '#ffe9a8'), m.crit ? 22 : 9, m.crit ? 210 : 130);
    if (m.combo >= 2) comboShow = { combo: m.combo, born: performance.now() };
    if (m.crit) shakeMag = Math.max(shakeMag, 5);
    playSfx(m.crit ? 'crit' : 'hit'); }
  if (m.kind === 'skill') { spawnParticles(m.x, m.y, m.color, 30, 230);
    shakeMag = Math.max(shakeMag, m.shake || 0); if (m.sfx) playSfx(m.sfx); }
  if (m.kind === 'buff') { spawnParticles(m.x, m.y - 30, m.color || '#7dffb0', 16, 90); if (m.sfx) playSfx(m.sfx); }
  if (m.kind === 'attack') { if (m.unarmed) { playSfx(m.combo >= 4 ? 'kick' : 'punch');
      spawnParticles(m.x, m.y - 25, '#ffd76a', m.combo >= 4 ? 18 : 8, 150);
      if (m.combo >= 4) shakeMag = Math.max(shakeMag, 4); } else playSfx('whoosh'); }
  if (m.kind === 'dash') { spawnParticles(m.x, m.y - 25, '#ffd76a', 22, 240); shakeMag = Math.max(shakeMag, 2); playSfx('whoosh'); }
  if (m.kind === 'block') { playSfx('block'); spawnParticles(m.x, m.y - 35, '#7ab8ff', 12, 120); }
  if (m.kind === 'bosswarn') playSfx('horn');
  if (m.kind === 'bossblast') { spawnParticles(m.x, m.y, '#ff6a2a', 46, 320); shakeMag = Math.max(shakeMag, 11); playSfx('boom'); }
  if (m.kind === 'bossphase') { spawnParticles(m.x, m.y - 40, '#ffb52e', 40, 260); shakeMag = Math.max(shakeMag, 8); playSfx('horn'); }
  if (m.kind === 'stonewave') { spawnParticles(m.x, m.y, '#b45cff', 30, 220); playSfx('boom'); }
  if (m.kind === 'levelup') playSfx('levelup');
}
const rarityColor = id => (WORLD.RARITIES.find(r => r.id === id) || {}).color || '#ddd';
async function api(path, body) {
  const r = await fetch(path, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', 'x-token': token, 'x-admin-token': adminToken }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'خطأ'); return j;
}
$('loginBtn').onclick = () => auth('/api/login');
$('registerBtn').onclick = () => auth('/api/register');
async function auth(path) {
  try { const j = await api(path, { user: $('user').value.trim(), pass: $('pass').value });
    token = j.token; isAdmin = j.admin; localStorage.setItem('rk_token', token); showChars();
  } catch (e) { $('authErr').textContent = e.message; }
}
async function showChars() {
  $('authBox').classList.add('hidden'); $('charBox').classList.remove('hidden');
  const j = await api('/api/characters');
  $('charList').innerHTML = j.characters.map(c =>
    `<div class="charCard"><span>${(WORLD.CLASSES[c.class] || {}).icon || ''} ${(WORLD.CLASSES[c.class] || {}).ar || c.class} ${c.gender === 'female' ? '♀' : '♂'} <b>${c.name}</b> — لفل ${c.level} — <b style="color:${WORLD.KINGDOMS[c.kingdom || 'red'].color}">${WORLD.KINGDOMS[c.kingdom || 'red'].ar}</b></span><button data-id="${c.id}">دخول</button></div>`).join('') || '<p class="sub">لا شخصيات بعد</p>';
  $('charList').querySelectorAll('button').forEach(b => b.onclick = () => join(b.dataset.id));
}
$('createBtn').onclick = async () => {
  try { const j = await api('/api/characters', { name: $('charName').value.trim(), cls: $('charClass').value, gender: $('charGender').value, kingdom: $('charKingdom').value }); join(j.character.id); }
  catch (e) { $('charErr').textContent = e.message; }
};
if (token) showChars().catch(() => { localStorage.removeItem('rk_token'); token = ''; });

function join(charId) {
  ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host);
  ws.onopen = () => ws.send(JSON.stringify({ t: 'join', token, charId, adminToken, clientVersion: window.GAME_VERSION || '0.0.0' }));
  ws.onmessage = ev => { const m = JSON.parse(ev.data);
    if (m.t === 'joined') { isAdmin = m.admin; $('auth').classList.add('hidden'); $('hud').classList.remove('hidden'); buildHotbar(); toast('أهلًا بك في الممالك الثلاث'); }
    if (m.t === 'state') { state = m; me = m.you; updateHud(); updateVoiceVolumes(); }
    if (m.t === 'chat') addChat(m);
    if (m.t === 'fx') { fx.push(Object.assign(m, { born: performance.now() })); onFx(m);
      if (m.kind === 'dmg') dmgNums.push({ x: m.x, y: m.y, dmg: m.dmg, pvp: m.pvp, crit: m.crit, born: performance.now() }); }
    if (m.t === 'event') handleEvent(m);
    if (m.t === 'voice') onVoiceSignal(m);
    if (m.t === 'update') { toast('🔄 تحديث جديد ' + m.version); checkForUpdate(true); }
    if (m.t === 'forceUpdate') { showForceUpdate(m.version, m.notes); try { ws.close(); } catch (e) {} }
    if (m.t === 'adminAuth') { isAdmin = m.admin; if (!m.admin) $('adminBox').classList.add('hidden'); }
    if (m.t === 'error') toast(m.text);
  };
  ws.onclose = () => toast('انقطع الاتصال بالسيرفر');
}
function send(o) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(o)); }
let toastT = null;
function toast(text) { const t = $('toast'); t.textContent = text; t.style.opacity = 1; clearTimeout(toastT); toastT = setTimeout(() => t.style.opacity = 0, 2800); }
function handleEvent(m) {
  if (m.kind === 'system' || m.kind === 'loot' || m.kind === 'death') toast(m.text);
  if (m.kind === 'levelup') toast('🎉 لفل جديد: ' + m.level);
  if (m.kind === 'gold') toast('+' + m.amount + ' ذهب');
  if (m.kind === 'hurt') { shakeMag = Math.max(shakeMag, 4); playSfx('hurt');
    if (me) spawnParticles(me.x, me.y - 30, '#ff8a8a', 8, 120); }
  if (m.kind === 'fishing') toast(m.text + ' اضغط F عند العضة!');
  if (m.kind === 'fishBite') toast('🐟 عضّة! اضغط F بسرعة!');
  if (m.kind === 'partyInvite') { if (confirm(m.from + ' يدعوك لمجموعته. تقبل؟')) send({ t: 'partyAccept' }); }
}
function addChat(m) {
  const log = $('chatLog'); const div = document.createElement('div');
  div.className = m.channel === 'system' ? 'sys' : m.channel;
  div.textContent = '[' + ({ global: 'عام', kingdom: 'مملكة', party: 'مجموعة', whisper: 'خاص', system: 'نظام' }[m.channel] || m.channel) + '] ' + m.from + ': ' + m.text;
  log.appendChild(div); log.scrollTop = log.scrollHeight;
  while (log.children.length > 80) log.removeChild(log.firstChild);
}
document.querySelectorAll('#chatTabs button').forEach(b => b.onclick = () => {
  document.querySelectorAll('#chatTabs button').forEach(x => x.classList.remove('on')); b.classList.add('on'); chatChannel = b.dataset.ch;
});
function sendChat() { const v = $('chatInput').value.trim(); if (!v) return; $('chatInput').value = '';
  if (chatChannel === 'whisper') { const name = prompt('اسم اللاعب:'); if (!name) return; send({ t: 'chat', channel: 'whisper', to: name, text: v }); }
  else send({ t: 'chat', channel: chatChannel, text: v }); }
$('chatSend').onclick = sendChat;
$('chatInput').addEventListener('keydown', e => { if (e.key === 'Enter') sendChat(); e.stopPropagation(); });

function buildHotbar() {
  // class known after first state; rebuild lazily in updateHud
}
let hotbarClass = null;
function updateHud() {
  if (!me) return;
  $('charInfo').textContent = ((WORLD.CLASSES[me.class] || {}).icon || '') + ' ' + me.name + ' لفل ' + me.level +
    (me.unarmed ? ' 👊 بدون سلاح (قبضة ' + (me.fistAtk || 0) + ')' : '') + ((me.statPoints || 0) > 0 ? ' 📊 +' + me.statPoints + ' نقاط خصائص (C)' : '') + (me.dead ? ' 💀 ساقط' : '');
  $('goldInfo').textContent = '🪙 ' + Number(me.gold || 0).toLocaleString('ar-EG');
  $('hungerInfo').textContent = state.settings.hunger ? '🍗 ' + me.hunger + '%' : '';
  $('mapInfo').textContent = WORLD.MAPS[me.map].ar + ' (' + WORLD.MAPS[me.map].levels + ')' +
    (state.war && state.war.active ? ' ⚔️ حرب: 🔴' + state.war.scores.red + ' 🔵' + state.war.scores.blue + ' 🟡' + state.war.scores.yellow : '');
  const wi = $('warInfo'); if (wi && state.war) wi.textContent = state.war.active
    ? 'الحرب شغالة — 🔴' + state.war.scores.red + ' 🔵' + state.war.scores.blue + ' 🟡' + state.war.scores.yellow
    : 'لا حرب الآن' + (state.war.winner ? ' — آخر فائز: ' + WORLD.KINGDOMS[state.war.winner].ar : '');
  $('hpFill').style.height = (100 * me.hp / me.maxHp) + '%'; $('hpText').textContent = me.hp;
  $('mpFill').style.height = (100 * me.mp / me.maxMp) + '%'; $('mpText').textContent = me.mp;
  $('xpFill').style.width = (100 * me.xp / me.xpNeed) + '%';
  $('buffs').innerHTML = (me.buffs || []).map(b => '<span>' + b.ar + '</span>').join('');
  const hotbarKey = me.class + (me.unarmed ? ':unarmed' : '');
  if (hotbarClass !== hotbarKey) { hotbarClass = hotbarKey;
    $('hotbar').innerHTML = WORLD.SKILLS[me.class].map((s, i) => {
      const box = me.unarmed && me.class === 'warrior' ? WORLD.UNARMED.warriorSkills[s.id] : null;
      const title = box ? box.ar + ' (ملاكمة قريبة)' : s.ar + (me.unarmed ? ' (بيديك: مدى كامل، ضرر أقل)' : '');
      return `<button class="skill" data-i="${i}" title="${title}">${box ? box.icon : s.icon}<small>${i + 1}</small></button>`; }).join('');
    $('hotbar').querySelectorAll('.skill').forEach(b => b.onclick = () => castSkill(+b.dataset.i));
  }
  if (target) { const ent = findEnt(target);
    $('targetInfo').textContent = ent ? entLabel(ent) + ' — ' + Math.max(0, ent.hp) + '/' + ent.maxHp : '';
    if (!ent) target = null;
  } else $('targetInfo').textContent = '';
  if (!isAdmin) $('adminBox').classList.add('hidden');
  if (isAdmin) { $('adminBox').classList.remove('hidden'); $('adminHunger').checked = state.settings.hunger;
    if (document.activeElement !== $('adminXp')) $('adminXp').value = state.settings.xpRate;
    if (document.activeElement !== $('adminDrop')) $('adminDrop').value = state.settings.dropRate;
    if (document.activeElement !== $('adminGoldRate')) $('adminGoldRate').value = state.settings.goldRate;
    if (document.activeElement !== $('adminMarketTax')) $('adminMarketTax').value = state.settings.marketTaxPct;
    if (document.activeElement !== $('adminListingFee')) $('adminListingFee').value = state.settings.marketListingFeePct;
    const es = state.economyStats, el = $('economyStats');
    if (el && es) el.textContent = 'إجمالي ذهب السيرفر: ' + es.totalGold.toLocaleString('ar-EG') +
      ' | متوسط الثروة: ' + es.averageGold.toLocaleString('ar-EG') + ' | الوسيط: ' + es.medianGold.toLocaleString('ar-EG') +
      ' | أغنى شخصية: ' + es.maxGold.toLocaleString('ar-EG') + ' | شخصيات: ' + es.characters +
      ' | عروض سوق: ' + es.marketListings + ' بقيمة ' + es.marketValue.toLocaleString('ar-EG') +
      ' | أُنشئ: ' + es.minted.toLocaleString('ar-EG') + ' | احترق: ' + es.burned.toLocaleString('ar-EG') +
      ' (ضريبة سوق ' + es.taxBurned.toLocaleString('ar-EG') + '، رسوم عرض ' + es.feesBurned.toLocaleString('ar-EG') + ')'; }
}
function findEnt(id) { if (!state) return null;
  return state.monsters.find(m => m.id === id) || state.stones.find(s => s.id === id) || state.players.find(p => p.id === id) || null; }
function entLabel(e) { if (e.type) return WORLD.MONSTERS[e.type].ar + ' لفل ' + e.lvl; if (e.name) return e.name + ' لفل ' + e.level; return 'حجر متوهج لفل ' + e.lvl; }

// ---------- input: keyboard / mouse / touch / gamepad ----------
addEventListener('keydown', e => { keys[e.key.toLowerCase()] = true;
  if (!me) return;
  if (e.key === 'Escape') toggleMenu();
  if (['1', '2', '3', '4'].includes(e.key)) castSkill(+e.key - 1);
  if (e.key.toLowerCase() === 'e') interact();
  if (e.key.toLowerCase() === 't') openTalents();
  if (e.key.toLowerCase() === 'c') openStats();
  if (e.key.toLowerCase() === 'h') send({ t: 'mount', kind: 'horse' });
  if (e.key.toLowerCase() === 'g') send({ t: 'horseJump' });
  if (e.key.toLowerCase() === 'r') dash();
  if (e.key.toLowerCase() === 'f') fishingKey();
  if (e.key === ' ') { e.preventDefault(); attackTarget(); }
});
addEventListener('keyup', e => keys[e.key.toLowerCase()] = false);
let fishing = false;
function fishingKey() { if (!fishing) { fishing = true; send({ t: 'fishStart' }); setTimeout(() => fishing = false, 7000); }
  else { fishing = false; send({ t: 'fishCatch' }); } }
function attackTarget() { if (target) send({ t: 'attack', target }); }
function dash() { if (!me || me.class !== 'warrior') return;
  send({ t: 'dash', target, x: me.x + lastDir.x * 300, y: me.y + lastDir.y * 300 }); }
function castSkill(i) { if (!me) return; const sk = WORLD.SKILLS[me.class][i];
  if (window.THREE3D && THREE3D.onCast) THREE3D.onCast();
  skillCdEnd[sk.id] = Date.now() + sk.cd * 1000;
  const ent = target ? findEnt(target) : null;
  send({ t: 'skill', index: i, x: ent ? ent.x : me.x + lastDir.x * 220, y: ent ? ent.y : me.y + lastDir.y * 220 }); }
let lastDir = { x: 1, y: 0 };
canvas.addEventListener('pointerdown', e => {
  if (!me || !state) return;
  const wx = me.x + (e.clientX - W / 2), wy = me.y + (e.clientY - H / 2);
  let best = null, bd = 70;
  for (const m of state.monsters) { const d = Math.hypot(m.x - wx, m.y - wy); if (d < bd) { bd = d; best = m.id; } }
  for (const s of state.stones) { const d = Math.hypot(s.x - wx, s.y - wy); if (d < bd + 30) { bd = d; best = s.id; } }
  for (const p of state.players) if (p.id !== me.id) { const d = Math.hypot(p.x - wx, p.y - wy); if (d < bd) { bd = d; best = p.id; } }
  for (const d of state.drops) if (Math.hypot(d.x - wx, d.y - wy) < 60) { send({ t: 'pickup', id: d.id }); return; }
  if (best) { target = best; attackTarget(); } else mouseTarget = { x: wx, y: wy };
});
const joyEl = $('joystick'), stick = $('stick'); let joyId = null;
joyEl.addEventListener('pointerdown', e => { joyId = e.pointerId; joyEl.setPointerCapture(joyId); });
joyEl.addEventListener('pointermove', e => { if (e.pointerId !== joyId) return;
  const r = joyEl.getBoundingClientRect(), dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
  const d = Math.min(42, Math.hypot(dx, dy)), a = Math.atan2(dy, dx);
  joy.x = Math.cos(a) * d / 42; joy.y = Math.sin(a) * d / 42;
  stick.style.left = (37 + Math.cos(a) * d) + 'px'; stick.style.top = (37 + Math.sin(a) * d) + 'px'; });
const joyEnd = () => { joyId = null; joy.x = joy.y = 0; stick.style.left = '37px'; stick.style.top = '37px'; };
joyEl.addEventListener('pointerup', joyEnd); joyEl.addEventListener('pointercancel', joyEnd);
$('atkBtn').onclick = () => { if (!target && state) { let bd = 420;
    for (const m of state.monsters) { const d = Math.hypot(m.x - me.x, m.y - me.y); if (d < bd) { bd = d; target = m.id; } } }
  attackTarget(); };
$('dashBtn').onclick = () => dash();
let padPrev = [], padAttackAt = 0;
function overlayOpen() { // steamdeck.js navigates overlays; game actions pause
  return ['panel', 'mainMenu', 'adminTool', 'adminChars'].some(id => !$(id).classList.contains('hidden'));
}
function cycleTarget() { // R3: nearest monster/stone/player, then next-nearest on repeat
  if (!state || !me) return;
  const ents = [...state.monsters, ...state.stones, ...state.players.filter(p => p.id !== me.id)]
    .map(e => ({ id: e.id, d: Math.hypot(e.x - me.x, e.y - me.y) }))
    .filter(e => e.d < 520).sort((a, b) => a.d - b.d);
  if (!ents.length) return;
  const i = ents.findIndex(e => e.id === target);
  target = ents[(i + 1) % ents.length].id;
}
function pollGamepad() {
  const gp = navigator.getGamepads && [...navigator.getGamepads()].find(g => g && g.connected);
  if (!gp || !me) return { x: 0, y: 0 };
  const btn = i => gp.buttons[i] && (gp.buttons[i].pressed || gp.buttons[i].value > 0.35); // analog LT/RT
  const pressed = i => btn(i) && !padPrev[i];
  if (overlayOpen()) { // menu/panel open: Start closes the main menu, rest is steamdeck.js nav
    if (pressed(9) && !$('mainMenu').classList.contains('hidden')) toggleMenu();
    padPrev = gp.buttons.map(b => b.pressed || b.value > 0.35);
    return { x: 0, y: 0 };
  }
  if (pressed(9) || pressed(16)) toggleMenu(); // Start/Menu (Guide where exposed)
  if (pressed(0)) $('atkBtn').click();        // A: attack / nearest target
  if (pressed(1)) interact();                 // B: interact
  if (pressed(2)) castSkill(0);               // X
  if (pressed(3)) castSkill(1);               // Y
  if (pressed(4)) castSkill(2);               // LB
  if (pressed(5)) castSkill(3);               // RB
  if (pressed(6)) dash();                     // LT: warrior dash
  if (btn(7) && performance.now() - padAttackAt > 380) { // RT: hold to attack
    padAttackAt = performance.now(); $('atkBtn').click(); }
  if (pressed(8)) $('invBtn').click();        // View/Back: inventory
  if (pressed(10)) send({ t: 'mount', kind: 'horse' }); // L3: horse
  if (pressed(11)) cycleTarget();             // R3: cycle target
  padPrev = gp.buttons.map(b => b.pressed || b.value > 0.35);
  // left stick (radial deadzone) + D-pad movement; right stick aims (lastDir)
  let x = gp.axes[0] || 0, y = gp.axes[1] || 0;
  const mag = Math.hypot(x, y);
  if (mag < 0.18) { x = 0; y = 0; }
  x += (btn(15) ? 1 : 0) - (btn(14) ? 1 : 0);
  y += (btn(13) ? 1 : 0) - (btn(12) ? 1 : 0);
  const rx = gp.axes[2] || 0, ry = gp.axes[3] || 0, rmag = Math.hypot(rx, ry);
  if (rmag > 0.35 && !(window.THREE3D && THREE3D.active)) lastDir = { x: rx / rmag, y: ry / rmag };
  return { x, y };
}
setInterval(() => { // movement send loop
  if (!me || !state) return;
  const pad = pollGamepad();
  let dx = (keys['d'] || keys['arrowright'] ? 1 : 0) - (keys['a'] || keys['arrowleft'] ? 1 : 0) + joy.x + pad.x;
  let dy = (keys['s'] || keys['arrowdown'] ? 1 : 0) - (keys['w'] || keys['arrowup'] ? 1 : 0) + joy.y + pad.y;
  if ((dx || dy) && window.THREE3D && THREE3D.active && THREE3D.cameraBasis) {
    const b = THREE3D.cameraBasis(); // screen input -> world, relative to camera
    const wx = b.rx * dx - b.fx * dy, wy = b.ry * dx - b.fy * dy;
    dx = wx; dy = wy;
  }
  if (!dx && !dy && mouseTarget) { const d = Math.hypot(mouseTarget.x - me.x, mouseTarget.y - me.y);
    if (d < 14) mouseTarget = null; else { dx = (mouseTarget.x - me.x) / d; dy = (mouseTarget.y - me.y) / d; } }
  if (!dx && !dy) return;
  const len = Math.hypot(dx, dy); dx /= len; dy /= len; lastDir = { x: dx, y: dy };
  let speed = 235 * (1 + (me.talentMove || 0) + (me.statMove || 0)); const horse = WORLD.HORSES.find(h => h.id === me.mounted);
  const fly = WORLD.FLYING_MOUNTS.find(f => f.id === me.flyingMount);
  if (horse) speed *= horse.speedMult + ((me.horseLevel || 1) - 1) * 0.03; if (fly) speed *= fly.speedMult;
  const map = WORLD.MAPS[me.map];
  me.x = Math.max(25, Math.min(map.w - 25, me.x + dx * speed * 0.1));
  me.y = Math.max(25, Math.min(map.h - 25, me.y + dy * speed * 0.1));
  { const at = WORLD.collide(map, me.x, me.y); // same walls the server enforces: slide along them
    if (at.x !== me.x || at.y !== me.y) { me.x = at.x; me.y = at.y; } }
  send({ t: 'move', x: Math.round(me.x), y: Math.round(me.y) });
}, 100);

// ---------- panels: shops / inventory / friends / cooking ----------
function openPanel(html) { $('panelBody').innerHTML = html; $('panel').classList.remove('hidden'); }
$('panelClose').onclick = () => $('panel').classList.add('hidden');
const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
function itemRow(item, buttons) {
  const name = esc(item.ar) + (item.plus ? ' +' + item.plus : '') + (item.qty > 1 ? ' ×' + item.qty : '') +
    (item.atk ? ' (هجوم ' + item.atk + ')' : '') + (item.def ? ' (دفاع ' + item.def + ')' : '') +
    ((item.kind === 'weapon' || item.kind === 'armor') ? ' (متانة ' + (item.durability == null ? 100 : item.durability) + '/' + (item.maxDurability || 100) + ')' : '');
  return `<div class="itemRow" data-kind="${item.kind || ''}" data-rarity="${item.rarity || ''}" data-ar="${esc(item.ar)}"><span style="color:${rarityColor(item.rarity)}">${name}</span><span>${buttons}</span></div>`;
}
function interact() {
  if (!me) return; const map = WORLD.MAPS[me.map];
  if (map.cave && Math.hypot(me.x - map.cave.x, me.y - map.cave.y) < 280) { send({ t: 'caveEnter' }); return; }
  const ti = (map.travel || []).findIndex(t => Math.hypot(me.x - t.x, me.y - t.y) < 260);
  if (ti >= 0) { send({ t: 'travel', index: ti }); return; }
  if (Math.hypot(me.x - map.portal.x, me.y - map.portal.y) < 240) { send({ t: 'portal' }); return; }
  const b = map.buildings.find(b => { if (b.type === 'house') return false;
    const door = WORLD.doorOf(b); return Math.hypot(me.x - door.x, me.y - door.y) < 250; });
  if (b) return openShop(b.type);
  if (map.docks.some(d => Math.hypot(me.x - d.x, me.y - d.y) < 190)) { fishingKey(); return; }
  if (map.campfires.some(f => Math.hypot(me.x - f.x, me.y - f.y) < 210)) return openCooking();
  toast('لا شيء قريب للتفاعل. اقترب من مبنى أو رصيف أو نار أو بوابة.');
}
$('interactBtn').onclick = interact;
$('mountBtn').onclick = () => send({ t: 'mount', kind: 'horse' });
$('flyBtn').onclick = () => send({ t: 'mount', kind: 'flying' });
function openShop(type) {
  const shop = WORLD.SHOPS[type]; let html = '<h2>' + shop.ar + '</h2><p class="sub">ذهبك: ' + Number(me.gold).toLocaleString('ar-EG') + ' — البيع للمتجر بسعر منخفض عمدًا لحماية قيمة الذهب، وسوق اللاعبين بالمتجر العام.</p>';
  if (shop.items) html += shop.items.map(i => `<div class="itemRow"><span>${i.ar} — ${i.price} ذهب</span><button onclick="buyItem('${type}','${i.kind}')">شراء</button></div>`).join('');
  if (type === 'armor') html += `<div class="itemRow"><span>درع عشوائي الندرة بمستواك (+ رسوم ${WORLD.ECONOMY.armorShopFeePct}٪)</span><button onclick="send({t:'buyArmor'});setTimeout(()=>openShop('armor'),400)">شراء</button></div>`;
  if (type === 'blacksmith') { const w = me.equipment.weapon, a = me.equipment.armor;
    const repair = WORLD.repairCost(w) + WORLD.repairCost(a);
    html += w ? `<p>سلاحك: <b style="color:${rarityColor(w.rarity)}">${esc(w.ar)} +${w.plus}</b> هجوم ${w.atk} — متانة ${w.durability == null ? 100 : w.durability}/${w.maxDurability || 100}</p>
      <button onclick="send({t:'upgrade'});setTimeout(()=>openShop('blacksmith'),400)">تطوير (${WORLD.upgradeCost(w).toLocaleString('ar-EG')} ذهب، حتى +9)</button>` : '<p>لا سلاح مجهز.</p>';
    html += `<p>إصلاح العتاد المجهز: ${repair.toLocaleString('ar-EG')} ذهب</p>
      <button onclick="send({t:'repair'});setTimeout(()=>openShop('blacksmith'),400)">إصلاح الكل</button>`; }
  if (type === 'warehouse') { const cap = me.warehouseCapacity || WORLD.ECONOMY.warehouseBaseSlots;
    html += `<p>السعة: ${me.warehouse.length}/${cap} خانة</p>` +
      (cap < WORLD.ECONOMY.warehouseMaxSlots
        ? `<button onclick="send({t:'expandWarehouse'});setTimeout(()=>openShop('warehouse'),400)">توسيع +10 خانات (${WORLD.warehouseExpandCost(cap).toLocaleString('ar-EG')} ذهب)</button>` : '<p>بأقصى سعة.</p>');
    html += '<h3>حقيبتك (إيداع)</h3>' + me.inventory.map(i => itemRow(i, `<button onclick="wh('deposit','${i.id}')">إيداع</button>`)).join('');
    html += '<h3>المستودع (سحب)</h3>' + me.warehouse.map(i => itemRow(i, `<button onclick="wh('withdraw','${i.id}')">سحب</button>`)).join(''); }
  if (type === 'general') {
    const tax = state.settings.marketTaxPct, fee = state.settings.marketListingFeePct;
    html += `<h3>🏪 سوق اللاعبين</h3><p class="sub">ضريبة بيع ${tax}٪ تُحرق من الاقتصاد، رسوم عرض ${fee}٪، العرض يبقى ${WORLD.ECONOMY.marketDays} أيام ثم يرجع لصاحبه.</p>`;
    html += (state.market || []).map(l => itemRow(l.item,
      `<span>${Number(l.price).toLocaleString('ar-EG')} ذهب — ${esc(l.sellerName)}</span> ` +
      (l.sellerId === me.id
        ? `<button onclick="marketCancel('${l.id}')">إلغاء العرض</button>`
        : `<button onclick="marketBuy('${l.id}')">شراء</button>`))).join('') || '<p>لا عروض بالسوق الآن.</p>';
    html += '<h3>اعرض من حقيبتك بالسوق</h3>' + me.inventory.map(i => itemRow(i,
      `<button onclick="marketSell('${i.id}')">عرض بالسوق</button>`)).join('');
  }
  if (type === 'stable') {
    html += '<h3>الخيول (مهارات تتطور مع الركوب — قفزة G)</h3>' + WORLD.HORSES.map(h => `<div class="itemRow"><span>🐴 ${h.ar} — سرعة ×${h.speedMult} — مهارة: ${h.skillAr} — ${h.price} ذهب ${me.horse === h.id ? '(عندك، لفل ' + ((me.horseProg || {}).level || 1) + ')' : ''}</span><button onclick="buyMount('${h.id}')">شراء</button></div>`).join('');
    html += '<h3>المخلوقات الطائرة</h3>' + WORLD.FLYING_MOUNTS.map(f => `<div class="itemRow"><span>🕊️ ${f.ar} — سرعة ×${f.speedMult} — ${f.price} ذهب ${me.flyingOwned === f.id ? '(عندك)' : ''}</span><button onclick="buyMount('${f.id}')">شراء</button></div>`).join('');
    html += '<h3>مخلوقات الكتف (بف + هجوم معك)</h3>' + WORLD.PETS.map(p => `<div class="itemRow"><span>🐾 ${p.ar} — ${p.price} ذهب ${me.pet === p.id ? '(معك)' : ''}</span><button onclick="buyMount('${p.id}')">شراء</button></div>`).join(''); }
  html += '<h3>بيع فوري للمتجر (سعر منخفض)</h3>' + me.inventory.map(i => itemRow(i, `<button onclick="sellItem('${i.id}')">بيع ${WORLD.npcSellValue(i).toLocaleString('ar-EG')}</button>`)).join('');
  openPanel(html);
}
window.buyItem = (shop, kind) => { send({ t: 'buy', shop, kind }); setTimeout(() => openShop(shop), 350); };
window.buyMount = id => { send({ t: 'buyMount', id }); setTimeout(() => openShop('stable'), 350); };
window.sellItem = id => { send({ t: 'sell', id }); setTimeout(() => $('panel').classList.add('hidden'), 300); };
window.marketSell = id => { const price = prompt('سعر العرض بالذهب (ضريبة بيع ' + state.settings.marketTaxPct + '٪ ورسوم عرض ' + state.settings.marketListingFeePct + '٪):');
  if (price == null) return; send({ t: 'marketSell', id, price: +price }); setTimeout(() => openShop('general'), 450); };
window.marketBuy = id => { send({ t: 'marketBuy', id }); setTimeout(() => openShop('general'), 450); };
window.marketCancel = id => { send({ t: 'marketCancel', id }); setTimeout(() => openShop('general'), 450); };
window.wh = (dir, id) => { send({ t: 'warehouse', dir, id }); setTimeout(() => openShop('warehouse'), 350); };
function openCooking() {
  openPanel('<h2>🔥 الطبخ</h2>' + WORLD.RECIPES.map(r =>
    `<div class="itemRow"><span>${r.ar} — يحتاج: ${Object.entries(r.needs).map(([k, v]) => (k === 'fish_any' ? 'سمك' : k === 'meat' ? 'لحم' : 'أعشاب') + '×' + v).join('، ')} — بف ${r.buff} ×${r.mult}</span><button onclick="cook('${r.id}')">طبخ</button></div>`).join(''));
}
window.cook = id => { send({ t: 'cook', recipe: id }); setTimeout(openCooking, 350); };
$('invBtn').onclick = () => {
  const w = me.equipment.weapon, a = me.equipment.armor;
  openPanel('<h2>🎒 الحقيبة</h2><p>السلاح: ' + (w ? `<b style="color:${rarityColor(w.rarity)}">${w.ar} +${w.plus}</b> هجوم ${w.atk} <button onclick="unequipItem('weapon')">نزع 👊</button>`
      : '👊 بدون سلاح — هجوم قبضتك ' + (me.fistAtk || 0) + (me.class === 'warrior' ? ' (المحارب يتفوق بالملاكمة: صد وحرج وركلة ختامية)' : ' (مهاراتك بيديك بضرر أقل)')) +
    '<br>الدرع: ' + (a ? `<b style="color:${rarityColor(a.rarity)}">${a.ar}</b> دفاع ${a.def} <button onclick="unequipItem('armor')">نزع</button>` : 'لا شيء') + '</p>' +
    me.inventory.map(i => itemRow(i,
      (i.kind === 'weapon' || i.kind === 'armor' ? `<button onclick="equipItem('${i.id}')">تجهيز</button>` : '') +
      (['potion_hp', 'potion_hp_l', 'potion_mp', 'food'].includes(i.kind) ? `<button onclick="useItem('${i.id}')">استخدام</button>` : '') +
      `<button onclick="sellItem('${i.id}')">بيع للمتجر ${WORLD.npcSellValue(i).toLocaleString('ar-EG')}</button>`)).join('') +
    '<p class="sub">البيع الفوري عند متاجر القرية، وسوق اللاعبين عند المتجر العام.</p>');
};
window.equipItem = id => { send({ t: 'equip', id }); setTimeout(() => $('invBtn').click(), 350); };
window.unequipItem = slot => { send({ t: 'unequip', slot }); setTimeout(() => $('invBtn').click(), 350); };
window.useItem = id => { send({ t: 'use', id }); setTimeout(() => $('invBtn').click(), 350); };
$('friendsBtn').onclick = () => {
  const online = state.players.map(p => p.name);
  openPanel('<h2>👥 الأصدقاء</h2>' +
    (me.friends.map(f => `<div class="itemRow"><span>${online.includes(f) ? '🟢' : '⚪'} ${f}</span><span>
      <button onclick="whisperTo('${f}')">رسالة</button><button onclick="inviteParty('${f}')">دعوة مجموعة</button></span></div>`).join('') || '<p>لا أصدقاء بعد.</p>') +
    '<h3>لاعبون بالخريطة</h3>' + state.players.filter(p => p.id !== me.id).map(p =>
      `<div class="itemRow"><span>${p.name} لفل ${p.level}</span><button onclick="addFriend('${p.name}')">إضافة صديق</button></div>`).join(''));
};
window.addFriend = name => { send({ t: 'friendAdd', name }); setTimeout(() => $('friendsBtn').click(), 350); };
window.inviteParty = name => send({ t: 'partyInvite', name });
window.whisperTo = name => { const text = prompt('رسالة إلى ' + name); if (text) send({ t: 'chat', channel: 'whisper', to: name, text }); };


// ---------- talent tree ----------
function openTalents() {
  if (!me) return;
  const branches = WORLD.TALENTS[me.class] || [];
  const ranks = me.talents || {};
  const pts = me.talentPoints || 0;
  let html = '<h2>🌳 شجرة المواهب — ' + (WORLD.CLASSES[me.class] || {}).ar + '</h2>' +
    '<p class="sub">نقاط متاحة: <b>' + pts + '</b> (نقطة كل لفل من لفل 2) — مستخدمة: ' + (me.talentSpent || 0) +
    ' — لفلّك ' + me.level + '</p><div class="talentGrid">';
  for (const b of branches) {
    html += '<div class="talentBranch"><h3>' + b.icon + ' ' + b.ar + '</h3>';
    for (const n of b.nodes) {
      const rank = ranks[n.id] || 0;
      const reqOk = !n.req || (ranks[n.req] || 0) >= 1;
      const canLearn = pts > 0 && rank < n.max && reqOk;
      const reqNode = n.req ? WORLD.talentNode(me.class, n.req) : null;
      const pips = '●'.repeat(rank) + '○'.repeat(n.max - rank);
      html += '<div class="talentNode' + (rank >= n.max ? ' maxed' : rank > 0 ? ' learned' : reqOk ? '' : ' locked') +
        '" title="' + n.desc + (reqNode ? ' — يتطلب: ' + reqNode.ar : '') + '">' +
        '<div class="tnHead"><span>' + n.icon + ' <b>' + n.ar + '</b></span><span class="tnPips">' + pips + '</span></div>' +
        '<p>' + n.desc + '</p>' +
        (reqNode && !reqOk ? '<p class="tnReq">🔒 يتطلب: ' + reqNode.ar + '</p>' : '') +
        '<button ' + (canLearn ? '' : 'disabled') + ' onclick="learnTalent(\'' + n.id + '\')">' +
        (rank >= n.max ? 'مكتملة' : 'تعلم (' + rank + '/' + n.max + ')') + '</button></div>';
    }
    html += '</div>';
  }
  html += '</div>';
  if ((me.talentSpent || 0) > 0)
    html += '<button class="alt" onclick="resetTalents()">♻️ إعادة تعيين المواهب (' + (me.talentResetCost || 0) + ' ذهب)</button>';
  openPanel(html);
}
$('talentBtn').onclick = openTalents;

// ---------- distributable attributes window ----------
function statEffectText(def, scale) {
  const m = scale[def.id] || 1, parts = [];
  if (def.hp) parts.push('+' + Math.round(def.hp * m) + ' حياة');
  if (def.def) parts.push('+' + (def.def * m).toFixed(2) + ' دفاع');
  if (def.atk) parts.push('+' + (def.atk * m).toFixed(1) + ' هجوم جسدي');
  if (def.matk) parts.push('+' + (def.matk * m).toFixed(1) + ' هجوم سحري');
  if (def.mp) parts.push('+' + Math.round(def.mp * m) + ' مانا');
  if (def.heal) parts.push('+' + (def.heal * m * 100).toFixed(1) + '% علاج');
  if (def.crit) parts.push('+' + (def.crit * m * 100).toFixed(2) + '% حرج');
  if (def.move) parts.push('+' + (def.move * m * 100).toFixed(2) + '% سرعة');
  return parts.join('، ');
}
function openStats() {
  if (!me) return;
  const cls = WORLD.CLASSES[me.class] || {};
  const scale = cls.statScale || { vit: 1, str: 1, int: 1, agi: 1 };
  const attrs = me.attrs || {}, pts = me.statPoints || 0, st = me.stats || {};
  let html = '<h2>📊 خصائص ' + esc(me.name) + ' — ' + (cls.icon || '') + ' ' + (cls.ar || '') + ' لفل ' + me.level + '</h2>' +
    '<p class="sub">نقاط متاحة: <b>' + pts + '</b> (' + WORLD.STATS.pointsPerLevel + ' نقاط كل لفل) — موزعة: ' + (me.attrSpent || 0) +
    '<br>ميل كلاسك: ' + (me.class === 'warrior' ? 'الحيوية والقوة تعطيانك أكثر من غيرك' :
      me.class === 'mage' ? 'الذكاء يعطيك أكثر من غيرك' :
      me.class === 'assassin' ? 'الرشاقة تعطيك أكثر من غيرك' :
      me.class === 'archer' ? 'الرشاقة والقوة تعطيانك أكثر' : 'الذكاء والحيوية يعطيانك أكثر') + '</p>';
  for (const def of WORLD.STATS.attrs) {
    html += '<div class="itemRow"><span>' + def.icon + ' <b>' + def.ar + '</b>: ' + (attrs[def.id] || 0) +
      ' <span class="sub">(' + def.desc + ' — كل نقطة لك: ' + statEffectText(def, scale) + ')</span></span>' +
      '<span><button ' + (pts > 0 ? '' : 'disabled') + ' onclick="allocStat(\'' + def.id + '\',1)">+1</button> ' +
      '<button ' + (pts > 1 ? '' : 'disabled') + ' onclick="allocStat(\'' + def.id + '\',5)">+5</button></span></div>';
  }
  html += '<p>❤️ الحياة: ' + me.hp + '/' + me.maxHp + ' — 🔷 المانا: ' + me.mp + '/' + me.maxMp +
    '<br>⚔️ هجوم جسدي: ' + (st.physAtk != null ? st.physAtk : st.atk) + ' — 🔮 هجوم سحري: ' + (st.matk != null ? st.matk : '-') +
    ' — 🛡️ دفاع: ' + st.def + '<br>💥 فرصة الحرج: ' + (st.crit != null ? st.crit : '-') + '% — 🍃 سرعة إضافية من الرشاقة: ' + (st.move != null ? st.move : 0) + '%</p>';
  if ((me.attrSpent || 0) > 0)
    html += '<button class="alt" onclick="resetStats()">♻️ إعادة توزيع الخصائص (' + (me.statResetCost || 0) + ' ذهب)</button>';
  openPanel(html);
}
$('statBtn').onclick = openStats;
window.allocStat = (id, amount) => { send({ t: 'statAlloc', stat: id, amount }); setTimeout(openStats, 350); };
window.resetStats = () => { if (confirm('إعادة توزيع كل الخصائص مقابل ' + (me.statResetCost || 0) + ' ذهب؟')) {
  send({ t: 'statReset' }); setTimeout(openStats, 350); } };
window.learnTalent = id => { send({ t: 'talentLearn', node: id }); setTimeout(openTalents, 350); };
window.resetTalents = () => { if (confirm('إعادة تعيين كل المواهب مقابل ' + (me.talentResetCost || 0) + ' ذهب؟')) {
  send({ t: 'talentReset' }); setTimeout(openTalents, 350); } };

// ---------- main menu + admin + voice ----------
function toggleMenu() { $('mainMenu').classList.toggle('hidden'); }
$('menuBtn').onclick = toggleMenu;
$('menuClose').onclick = toggleMenu;
$('adminApply').onclick = () => send({ t: 'admin', action: 'settings', hunger: $('adminHunger').checked, xpRate: +$('adminXp').value, dropRate: +$('adminDrop').value, goldRate: +$('adminGoldRate').value, marketTaxPct: +$('adminMarketTax').value, marketListingFeePct: +$('adminListingFee').value });
$('adminGold').onclick = () => send({ t: 'admin', action: 'gold' });
$('adminStone').onclick = () => send({ t: 'admin', action: 'spawnStone' });
$('adminLevel').onclick = () => send({ t: 'admin', action: 'level' });
document.querySelectorAll('.adminTp').forEach(b => b.onclick = () => send({ t: 'admin', action: 'teleport', map: b.dataset.map }));
$('adminWarStart').onclick = () => send({ t: 'admin', action: 'warStart', minutes: 15 });
$('adminWarStop').onclick = () => send({ t: 'admin', action: 'warStop' });

let voiceOn = false, localStream = null; const peers = {}; // charId -> {pc, audio}
$('voiceToggle').onchange = async e => { voiceOn = e.target.checked;
  if (voiceOn) { try { localStream = await navigator.mediaDevices.getUserMedia({ audio: true }); toast('الصوت القربي شغال'); connectVoicePeers(); }
    catch (err) { toast('تعذر فتح المايك: ' + err.message); e.target.checked = false; voiceOn = false; } }
  else { if (localStream) localStream.getTracks().forEach(t => t.stop()); localStream = null;
    Object.values(peers).forEach(p => { p.pc.close(); p.audio.remove(); }); for (const k in peers) delete peers[k]; toast('الصوت مفصول'); } };
$('micMute').onchange = e => { if (localStream) localStream.getAudioTracks().forEach(t => t.enabled = !e.target.checked); };
function makePeer(id, initiator) {
  const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
  const audio = document.createElement('audio'); audio.autoplay = true; document.body.appendChild(audio);
  peers[id] = { pc, audio };
  if (localStream) localStream.getTracks().forEach(t => pc.addTrack(t, localStream));
  pc.ontrack = ev => audio.srcObject = ev.streams[0];
  pc.onicecandidate = ev => { if (ev.candidate) send({ t: 'voice', to: id, data: { ice: ev.candidate } }); };
  if (initiator) pc.createOffer().then(o => pc.setLocalDescription(o)).then(() => send({ t: 'voice', to: id, data: { sdp: pc.localDescription } }));
  return peers[id];
}
function connectVoicePeers() { if (!state || !voiceOn) return;
  for (const p of state.players) if (p.id !== me.id && !peers[p.id] && me.id < p.id) makePeer(p.id, true); }
async function onVoiceSignal(m) { if (!voiceOn) return;
  const peer = peers[m.from] || makePeer(m.from, false);
  if (m.data.sdp) { await peer.pc.setRemoteDescription(m.data.sdp);
    if (m.data.sdp.type === 'offer') { const a = await peer.pc.createAnswer(); await peer.pc.setLocalDescription(a);
      send({ t: 'voice', to: m.from, data: { sdp: peer.pc.localDescription } }); } }
  if (m.data.ice) try { await peer.pc.addIceCandidate(m.data.ice); } catch (e) {} }
function updateVoiceVolumes() { if (!voiceOn || !state) return; connectVoicePeers();
  for (const p of state.players) { const peer = peers[p.id]; if (!peer) continue;
    const d = Math.hypot(p.x - me.x, p.y - me.y);
    peer.audio.volume = $('spkMute').checked ? 0 : Math.max(0, 1 - d / 520); } }

// ---------- rendering (procedural, original) ----------
function seededTrees(map) {
  let seed = map.treeSeed; const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const trees = []; for (let i = 0; i < map.treeCount; i++) trees.push({ x: rnd() * map.w, y: rnd() * map.h, s: 0.7 + rnd() * 0.8, pine: rnd() > 0.5 });
  return trees;
}
const treeCache = {};
function draw() {
  requestAnimationFrame(draw);
  if (window.DECK_FRAME && !window.DECK_FRAME.should('game')) return; // FPS limit / battery saver
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  ctx.fillStyle = '#24351f'; ctx.fillRect(0, 0, W, H);
  if (!state || !me) { ctx.fillStyle = '#f2c14e'; ctx.font = 'bold 26px system-ui'; ctx.textAlign = 'center';
    ctx.fillText('الممالك الثلاث', W / 2, H / 2); return; }
  const map = WORLD.MAPS[me.map];
  const king = WORLD.KINGDOMS[map.kingdom || 'red'];
  const PAL = {
    green: { base: '#2e4423', patch: '#35502a', village: '#8a7a5c', street: '#9c8a68', plaza: '#a8926e', water: '#2e6ea8', waterHi: 'rgba(160,210,255,.5)', fall: '#7ab8e8' },
    snow: { base: '#dfe9f0', patch: '#cfdde8', village: '#b9c4cc', street: '#c7d2da', plaza: '#d3dde4', water: '#9fc6de', waterHi: 'rgba(255,255,255,.75)', fall: '#cfe8f7' },
    desert: { base: '#dec07e', patch: '#d3af63', village: '#c8a869', street: '#d8bc82', plaza: '#e2cb96', water: '#2ea8a0', waterHi: 'rgba(170,240,230,.55)', fall: '#7ad8ce' },
    cave: { base: '#2a2733', patch: '#332f42', village: '#3d384c', street: '#453f57', plaza: '#4d4763', water: '#2e6ea8', waterHi: 'rgba(160,210,255,.5)', fall: '#7ab8e8' },
    icecave: { base: '#33465c', patch: '#3d546e', village: '#49657f', street: '#55738f', plaza: '#62829d', water: '#9fc6de', waterHi: 'rgba(255,255,255,.75)', fall: '#cfe8f7' },
    sandcave: { base: '#4a3a26', patch: '#59452c', village: '#665232', street: '#75603a', plaza: '#847044', water: '#2ea8a0', waterHi: 'rgba(170,240,230,.55)', fall: '#7ad8ce' },
  }[map.terrain || 'green'];
  shakeMag *= 0.86; if (shakeMag < 0.15) shakeMag = 0;
  const shX = shakeMag ? (Math.random() - 0.5) * 2 * shakeMag : 0;
  const shY = shakeMag ? (Math.random() - 0.5) * 2 * shakeMag : 0;
  const camX = me.x - W / 2 + shX, camY = me.y - H / 2 + shY;
  const X = x => x - camX, Y = y => y - camY;
  // ground patches
  ctx.fillStyle = PAL.base; ctx.fillRect(X(0), Y(0), map.w, map.h);
  ctx.fillStyle = PAL.patch;
  for (let i = 0; i < 40; i++) { const px = (i * 613) % map.w, py = (i * 389) % map.h; ctx.beginPath(); ctx.ellipse(X(px), Y(py), 190, 110, i, 0, 7); ctx.fill(); }
  if (map.terrain !== 'green') { ctx.strokeStyle = map.terrain === 'desert' ? 'rgba(160,120,50,.45)' : 'rgba(255,255,255,.8)'; ctx.lineWidth = 5;
    for (let i = 0; i < 46; i++) { const px = (i * 719) % map.w, py = (i * 457) % map.h;
      ctx.beginPath(); ctx.arc(X(px), Y(py), 90 + (i % 5) * 34, Math.PI * 1.08, Math.PI * 1.72); ctx.stroke(); } }
  // village ground + wide streets + plaza
  ctx.fillStyle = PAL.village; ctx.beginPath(); ctx.arc(X(map.village.x), Y(map.village.y), map.village.r, 0, 7); ctx.fill();
  ctx.fillStyle = PAL.street; ctx.fillRect(X(map.village.x - 70), Y(map.village.y - map.village.r), 140, map.village.r * 2);
  ctx.fillRect(X(map.village.x - map.village.r), Y(map.village.y - 60), map.village.r * 2, 120);
  ctx.beginPath(); ctx.arc(X(map.village.x), Y(map.village.y), 250, 0, 7); ctx.fillStyle = PAL.plaza; ctx.fill();
  // safe zone golden ring
  ctx.strokeStyle = 'rgba(242,193,78,.95)'; ctx.lineWidth = 6; ctx.setLineDash([18, 10]);
  ctx.beginPath(); ctx.arc(X(map.safe.x), Y(map.safe.y), map.safe.r, 0, 7); ctx.stroke(); ctx.setLineDash([]);
  ctx.fillStyle = 'rgba(242,193,78,.10)'; ctx.beginPath(); ctx.arc(X(map.safe.x), Y(map.safe.y), map.safe.r, 0, 7); ctx.fill();
  ctx.fillStyle = '#f2c14e'; ctx.font = 'bold 17px system-ui'; ctx.textAlign = 'center';
  ctx.fillText('🛡️ دائرة الأمان — لا قتال', X(map.safe.x), Y(map.safe.y - map.safe.r - 12));
  // water
  for (const w of map.waters) {
    if (w.type === 'river') { ctx.strokeStyle = PAL.water; ctx.lineWidth = w.width; ctx.lineCap = 'round'; ctx.beginPath();
      w.pts.forEach((p, i) => i ? ctx.lineTo(X(p[0]), Y(p[1])) : ctx.moveTo(X(p[0]), Y(p[1]))); ctx.stroke();
      ctx.strokeStyle = PAL.waterHi; ctx.lineWidth = 8; ctx.stroke(); }
    else if (w.type === 'waterfall') { ctx.fillStyle = PAL.fall; ctx.fillRect(X(w.x - 34), Y(w.y), 68, 190);
      ctx.fillStyle = 'rgba(255,255,255,.75)'; for (let i = 0; i < 6; i++) ctx.fillRect(X(w.x - 30 + i * 11), Y(w.y + ((performance.now() / 9 + i * 37) % 180)), 5, 26); }
    else { ctx.fillStyle = w.type === 'frozenlake' ? '#c4dfef' : PAL.water; ctx.beginPath(); ctx.ellipse(X(w.x), Y(w.y), w.rx, w.ry, 0, 0, 7); ctx.fill();
      ctx.fillStyle = PAL.waterHi; ctx.beginPath(); ctx.ellipse(X(w.x - w.rx * 0.25), Y(w.y - w.ry * 0.3), w.rx * 0.5, w.ry * 0.4, 0, 0, 7); ctx.fill();
      if (w.type === 'frozenlake') { ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.lineWidth = 2.5;
        for (let i = 0; i < 7; i++) { ctx.beginPath(); ctx.moveTo(X(w.x - w.rx * 0.7 + i * w.rx * 0.22), Y(w.y - w.ry * 0.4));
          ctx.lineTo(X(w.x - w.rx * 0.5 + i * w.rx * 0.2), Y(w.y + w.ry * 0.45)); ctx.stroke(); }
        ctx.font = '20px system-ui'; ctx.fillText('🧊', X(w.x), Y(w.y - w.ry - 14)); }
      if (w.type === 'oasis') { ctx.font = '22px system-ui'; ctx.fillText('🌴', X(w.x - w.rx * 0.8), Y(w.y - w.ry * 0.5)); ctx.fillText('🌴', X(w.x + w.rx * 0.82), Y(w.y + w.ry * 0.4)); } }
  }
  for (const b of map.bridges) { ctx.fillStyle = '#7a5a38'; ctx.fillRect(X(b.x - b.w / 2), Y(b.y - b.h / 2), b.w, b.h);
    ctx.strokeStyle = '#5a3f24'; for (let i = 0; i < 7; i++) { ctx.beginPath(); ctx.moveTo(X(b.x - b.w / 2), Y(b.y - b.h / 2 + i * b.h / 6)); ctx.lineTo(X(b.x + b.w / 2), Y(b.y - b.h / 2 + i * b.h / 6)); ctx.stroke(); } }
  for (const d of map.docks) { ctx.fillStyle = '#8a6a42'; ctx.fillRect(X(d.x - 55), Y(d.y - 14), 110, 28);
    ctx.font = '20px system-ui'; ctx.fillText('🎣', X(d.x), Y(d.y - 24)); }
  for (const f of map.campfires) { ctx.font = '30px system-ui'; ctx.fillText('🔥', X(f.x), Y(f.y));
    ctx.fillStyle = '#f5ead2'; ctx.font = '13px system-ui'; ctx.fillText('نار طبخ', X(f.x), Y(f.y + 24)); }
  // gates + portal + cave
  for (const g of map.gates) { ctx.fillStyle = king.roofDark; ctx.fillRect(X(g.x - 95), Y(g.y - 16), 42, 90); ctx.fillRect(X(g.x + 53), Y(g.y - 16), 42, 90);
    ctx.fillStyle = king.roof; ctx.beginPath(); ctx.moveTo(X(g.x - 115), Y(g.y - 16)); ctx.lineTo(X(g.x), Y(g.y - 72)); ctx.lineTo(X(g.x + 115), Y(g.y - 16)); ctx.fill();
    ctx.fillStyle = king.banner; ctx.fillRect(X(g.x - 34), Y(g.y - 58), 68, 26);
    ctx.fillStyle = '#fff'; ctx.font = 'bold 15px system-ui'; ctx.fillText(g.ar, X(g.x), Y(g.y - 82)); }
  ctx.font = '42px system-ui'; ctx.fillText('🌀', X(map.portal.x), Y(map.portal.y));
  ctx.fillStyle = '#cfe6ff'; ctx.font = 'bold 15px system-ui'; ctx.fillText(map.portal.ar + ' (E)', X(map.portal.x), Y(map.portal.y - 42));
  if (map.cave) { ctx.fillStyle = '#22222a'; ctx.beginPath(); ctx.ellipse(X(map.cave.x), Y(map.cave.y), 95, 70, 0, 0, 7); ctx.fill();
    ctx.fillStyle = '#ddd'; ctx.font = 'bold 16px system-ui'; ctx.fillText('🕳️ ' + map.cave.ar + ' (E) — ' + WORLD.caveFee(me.level) + ' ذهب', X(map.cave.x), Y(map.cave.y - 86)); }
  for (const t of map.travel || []) { ctx.font = '40px system-ui'; ctx.fillText('🌀', X(t.x), Y(t.y));
    ctx.fillStyle = '#ffe9b0'; ctx.font = 'bold 15px system-ui'; ctx.fillText(t.ar + ' (E) — ' + WORLD.travelFee(me.level, t.to) + ' ذهب', X(t.x), Y(t.y - 42)); }
  for (const cp of map.controlPoints || []) { const owner = state.war && state.war.points[cp.id];
    ctx.strokeStyle = owner ? WORLD.KINGDOMS[owner].color : 'rgba(255,255,255,.7)'; ctx.lineWidth = 6; ctx.setLineDash([16, 10]);
    ctx.beginPath(); ctx.arc(X(cp.x), Y(cp.y), cp.r, 0, 7); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(255,255,255,.08)'; ctx.beginPath(); ctx.arc(X(cp.x), Y(cp.y), cp.r, 0, 7); ctx.fill();
    ctx.font = '44px system-ui'; ctx.fillText('🚩', X(cp.x), Y(cp.y));
    ctx.fillStyle = '#fff'; ctx.font = 'bold 16px system-ui';
    ctx.fillText(cp.ar + (owner ? ' — ' + WORLD.KINGDOMS[owner].ar : ' — بلا سيطرة'), X(cp.x), Y(cp.y - cp.r - 14)); }
  // plaza tree + fountain
  ctx.fillStyle = '#3f7ac2'; ctx.beginPath(); ctx.arc(X(map.village.x + 90), Y(map.village.y + 80), 42, 0, 7); ctx.fill();
  drawTree(X(map.village.x - 90), Y(map.village.y - 60), 2.1, map.terrain === 'snow', map.terrain);
  // buildings
  for (const b of map.buildings) drawBuilding(b, X, Y, king);
  // trees
  if (!treeCache[map.id]) treeCache[map.id] = seededTrees(map);
  for (const t of treeCache[map.id]) { if (Math.hypot(t.x - map.village.x, t.y - map.village.y) < map.village.r * 0.92) continue;
    if (t.x < camX - 80 || t.x > camX + W + 80 || t.y < camY - 80 || t.y > camY + H + 80) continue;
    drawTree(X(t.x), Y(t.y), t.s, map.terrain === 'snow' ? true : t.pine, map.terrain); }
  // drops
  for (const d of state.drops) { ctx.font = '21px system-ui'; ctx.fillText('✨', X(d.x), Y(d.y));
    ctx.fillStyle = rarityColor(d.rarity); ctx.font = 'bold 12px system-ui'; ctx.fillText(d.ar, X(d.x), Y(d.y - 18)); }
  // stones
  for (const s of state.stones) drawStone(s, X, Y);
  // monsters sorted by y with players
  const ents = [];
  for (const m of state.monsters) ents.push({ y: m.y, draw: () => drawMonster(m, X, Y) });
  for (const p of state.players) ents.push({ y: p.y, draw: () => drawPlayer(p, X, Y) });
  ents.sort((a, b) => a.y - b.y).forEach(e => e.draw());
  // fx
  const now = performance.now();
  fx = fx.filter(f => now - f.born < (f.kind === 'bosswarn' ? 1300 : 650));
  for (const f of fx) { const life = f.kind === 'bosswarn' ? 1300 : 650, k = (now - f.born) / life;
    if (f.kind === 'bosswarn') { // telegraph: pulsing red circle = move out!
      ctx.fillStyle = 'rgba(255,60,40,' + (0.13 + 0.1 * Math.sin(now / 90)) + ')';
      ctx.beginPath(); ctx.arc(X(f.x), Y(f.y), f.r, 0, 7); ctx.fill();
      ctx.strokeStyle = '#ff3c28'; ctx.lineWidth = 4; ctx.setLineDash([14, 9]);
      ctx.beginPath(); ctx.arc(X(f.x), Y(f.y), f.r, 0, 7); ctx.stroke(); ctx.setLineDash([]);
      ctx.font = '34px system-ui'; ctx.fillText('⚠️', X(f.x), Y(f.y)); continue; }
    ctx.globalAlpha = 1 - k; ctx.font = (30 + k * 26) + 'px system-ui';
    const icon = f.icon || ({ attack: '💥', stonewave: '🌋', levelup: '🎉', buff: '✨', blink: '✨', monsterhit: '💢' }[f.kind] || '');
    if (icon) ctx.fillText(icon, X(f.x), Y(f.y - 30 - k * 30));
    if (f.kind === 'attack') { ctx.strokeStyle = 'rgba(255,240,200,' + (0.85 * (1 - k)) + ')'; ctx.lineWidth = 5;
      ctx.beginPath(); ctx.arc(X(f.x), Y(f.y - 20), 34 + k * 30, -2.4 + k * 2.2, -1.2 + k * 2.2); ctx.stroke(); }
    if (f.r) { ctx.strokeStyle = f.color || '#ffb52e'; ctx.lineWidth = 5;
      ctx.beginPath(); ctx.arc(X(f.x), Y(f.y), f.r * (0.25 + 0.75 * k), 0, 7); ctx.stroke();
      ctx.fillStyle = (f.color || '#ffb52e') + '22';
      ctx.beginPath(); ctx.arc(X(f.x), Y(f.y), f.r * (0.25 + 0.75 * k), 0, 7); ctx.fill(); }
    ctx.globalAlpha = 1; }
  particles = particles.filter(pt => now - pt.born < pt.life);
  for (const pt of particles) { const age = (now - pt.born) / 1000;
    ctx.globalAlpha = 1 - (now - pt.born) / pt.life; ctx.fillStyle = pt.color;
    ctx.beginPath(); ctx.arc(X(pt.x + pt.vx * age), Y(pt.y + pt.vy * age + 190 * age * age), pt.r, 0, 7); ctx.fill(); }
  ctx.globalAlpha = 1;
  dmgNums = dmgNums.filter(d => now - d.born < 950);
  for (const d of dmgNums) { const k = (now - d.born) / 950; ctx.globalAlpha = 1 - k;
    const pop = d.crit ? 1 + Math.max(0, 0.9 - k * 3.2) : 1;
    ctx.font = 'bold ' + Math.round((d.crit ? 30 : 19) * pop) + 'px system-ui';
    ctx.strokeStyle = 'rgba(0,0,0,.75)'; ctx.lineWidth = 4;
    const label = d.crit ? '💥' + d.dmg + '!' : d.dmg;
    ctx.strokeText(label, X(d.x), Y(d.y - k * 52));
    ctx.fillStyle = d.crit ? '#ffb52e' : d.pvp ? '#ff5a5a' : '#ffe27a';
    ctx.fillText(label, X(d.x), Y(d.y - k * 52)); ctx.globalAlpha = 1; }
  if (comboShow && now - comboShow.born < 1100) { const k = (now - comboShow.born) / 1100;
    ctx.globalAlpha = 1 - k * k; ctx.font = 'bold ' + (30 + comboShow.combo * 5) + 'px system-ui';
    ctx.strokeStyle = 'rgba(0,0,0,.8)'; ctx.lineWidth = 5;
    const txt = '🔥 كومبو ×' + comboShow.combo + (comboShow.combo >= 4 ? ' ضربة ختامية!' : '');
    ctx.strokeText(txt, W / 2, H * 0.24); ctx.fillStyle = '#ffd76a'; ctx.fillText(txt, W / 2, H * 0.24);
    ctx.globalAlpha = 1; }
  drawMinimap(map);
}
function drawTree(x, y, s, pine, terrain) {
  if (terrain === 'desert') { // palm / cactus
    if (s > 1.05) { ctx.strokeStyle = '#2f7a4a'; ctx.lineWidth = 6 * s;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.quadraticCurveTo(x + 8 * s, y - 34 * s, x + 16 * s, y - 52 * s); ctx.stroke();
      ctx.lineWidth = 4 * s; for (let i = 0; i < 6; i++) { const a = -0.4 - i * 0.45;
        ctx.beginPath(); ctx.moveTo(x + 16 * s, y - 52 * s);
        ctx.quadraticCurveTo(x + (16 + Math.cos(a) * 30) * s, y + (-52 + Math.sin(a) * 22 - 8) * s, x + (16 + Math.cos(a) * 44) * s, y + (-52 + Math.sin(a) * 30 + 12) * s); ctx.stroke(); }
    } else { ctx.fillStyle = '#3d7a44'; ctx.fillRect(x - 6 * s, y - 44 * s, 12 * s, 46 * s);
      ctx.fillRect(x - 20 * s, y - 34 * s, 8 * s, 20 * s); ctx.fillRect(x + 12 * s, y - 40 * s, 8 * s, 24 * s); }
    return; }
  ctx.fillStyle = '#5a3f24'; ctx.fillRect(x - 4 * s, y - 16 * s, 8 * s, 20 * s);
  if (pine) { ctx.fillStyle = '#1f4a2a'; for (let i = 0; i < 3; i++) { ctx.beginPath();
      ctx.moveTo(x - (30 - i * 7) * s, y - (14 + i * 20) * s); ctx.lineTo(x, y - (52 + i * 20) * s); ctx.lineTo(x + (30 - i * 7) * s, y - (14 + i * 20) * s); ctx.fill(); }
    if (terrain === 'snow') { ctx.fillStyle = 'rgba(255,255,255,.92)';
      ctx.beginPath(); ctx.moveTo(x - 11 * s, y - 84 * s); ctx.lineTo(x, y - 98 * s); ctx.lineTo(x + 11 * s, y - 84 * s); ctx.fill();
      ctx.beginPath(); ctx.ellipse(x, y + 3 * s, 26 * s, 7 * s, 0, 0, 7); ctx.fill(); } }
  else { ctx.fillStyle = '#2f6b33'; ctx.beginPath(); ctx.arc(x, y - 38 * s, 30 * s, 0, 7); ctx.fill();
    ctx.fillStyle = '#3d8542'; ctx.beginPath(); ctx.arc(x - 16 * s, y - 26 * s, 20 * s, 0, 7); ctx.arc(x + 17 * s, y - 28 * s, 21 * s, 0, 7); ctx.fill(); }
}
function drawBuilding(b, X, Y, king) { king = king || WORLD.KINGDOMS.red;
  const x = X(b.x - b.w / 2), y = Y(b.y - b.h / 2);
  ctx.fillStyle = 'rgba(0,0,0,.3)'; ctx.fillRect(x + 8, y + b.h - 6, b.w, 14);
  ctx.fillStyle = '#e6d3ae'; ctx.fillRect(x, y + 26, b.w, b.h - 26);
  ctx.fillStyle = '#8a6a42'; ctx.fillRect(x + b.w / 2 - 17, y + b.h - 52, 34, 52);
  ctx.fillStyle = king.roof; ctx.beginPath(); ctx.moveTo(x - 14, y + 34); ctx.lineTo(x + b.w / 2, y - 30); ctx.lineTo(x + b.w + 14, y + 34); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = king.roofDark; ctx.lineWidth = 3; ctx.stroke();
  ctx.fillStyle = king.banner; ctx.fillRect(x + b.w / 2 - 26, y + 38, 52, 18);
  const label = b.type === 'house' ? 'بيت' : WORLD.SHOPS[b.type].ar + ' (E)';
  const icon = { blacksmith: '⚒️', warehouse: '📦', general: '🏪', stable: '🐴', potions: '🧪', armor: '🛡️', house: '🏠' }[b.type];
  ctx.font = '24px system-ui'; ctx.textAlign = 'center'; ctx.fillText(icon, X(b.x), y + 8);
  ctx.fillStyle = '#fff'; ctx.font = 'bold 15px system-ui'; ctx.shadowColor = '#000'; ctx.shadowBlur = 4;
  ctx.fillText(label, X(b.x), Y(b.y + b.h / 2 + 22)); ctx.shadowBlur = 0;
}
function drawStone(s, X, Y) {
  const x = X(s.x), y = Y(s.y), pulse = 1 + Math.sin(performance.now() / 300) * 0.06;
  ctx.fillStyle = 'rgba(150,80,255,.28)'; ctx.beginPath(); ctx.arc(x, y - 26, 58 * pulse, 0, 7); ctx.fill();
  ctx.fillStyle = '#7a3fd1'; ctx.beginPath(); ctx.moveTo(x, y - 86); ctx.lineTo(x + 30, y - 26); ctx.lineTo(x + 16, y + 8); ctx.lineTo(x - 16, y + 8); ctx.lineTo(x - 30, y - 26); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#c9a7ff'; ctx.beginPath(); ctx.moveTo(x, y - 86); ctx.lineTo(x + 13, y - 30); ctx.lineTo(x, y + 4); ctx.lineTo(x - 13, y - 30); ctx.closePath(); ctx.fill();
  hpBar(x, y - 102, 74, s.hp / s.maxHp, '#b45cff');
  ctx.fillStyle = '#e6d6ff'; ctx.font = 'bold 13px system-ui'; ctx.textAlign = 'center';
  ctx.fillText('حجر متوهج لفل ' + s.lvl, x, y + 28);
  if (target === s.id) ring(x, y, 52);
}
function hpBar(x, y, w, frac, color) { ctx.fillStyle = 'rgba(0,0,0,.65)'; ctx.fillRect(x - w / 2, y, w, 8);
  ctx.fillStyle = color; ctx.fillRect(x - w / 2 + 1, y + 1, (w - 2) * Math.max(0, Math.min(1, frac)), 6); }
function ring(x, y, r) { ctx.strokeStyle = '#ffe27a'; ctx.lineWidth = 3; ctx.beginPath(); ctx.ellipse(x, y + 6, r, r * 0.42, 0, 0, 7); ctx.stroke(); }
function drawMonster(m, X, Y) {
  const t = WORLD.MONSTERS[m.type]; const bob = m.flying ? Math.sin(performance.now() / 240 + m.x) * 9 - 42 : 0;
  const x = X(m.x), y = Y(m.y) + bob, s = t.size;
  ctx.fillStyle = 'rgba(0,0,0,.3)'; ctx.beginPath(); ctx.ellipse(X(m.x), Y(m.y) + 8, s, s * 0.38, 0, 0, 7); ctx.fill();
  if (target === m.id) ring(X(m.x), Y(m.y), s + 18);
  ctx.fillStyle = performance.now() - (hitFlash[m.id] || 0) < 130 ? '#ffffff' : t.color;
  if (m.flying) { const flap = Math.sin(performance.now() / 130) * 16;
    ctx.beginPath(); ctx.ellipse(x - s - 8, y - 6 - flap, s + 8, 10, -0.5, 0, 7); ctx.ellipse(x + s + 8, y - 6 - flap, s + 8, 10, 0.5, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.ellipse(x, y, s * 0.8, s * 0.55, 0, 0, 7); ctx.fill();
    ctx.fillStyle = '#f2c14e'; ctx.beginPath(); ctx.moveTo(x + s * 0.8, y - 4); ctx.lineTo(x + s * 1.25, y); ctx.lineTo(x + s * 0.8, y + 5); ctx.fill(); }
  else if (['bandit','darkbandit','frostbandit','frostlord','desertbandit','dunelord'].includes(m.type)) {
    ctx.fillRect(x - 10, y - 34, 20, 36); ctx.beginPath(); ctx.arc(x, y - 44, 11, 0, 7); ctx.fill();
    ctx.fillStyle = '#d9b48f'; ctx.beginPath(); ctx.arc(x, y - 44, 8, 0, 7); ctx.fill();
    ctx.strokeStyle = '#ccc'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(x + 12, y - 26); ctx.lineTo(x + 30, y - 44); ctx.stroke(); }
  else { ctx.beginPath(); ctx.ellipse(x, y - s * 0.5, s * 1.15, s * 0.72, 0, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.arc(x + s * 1.05, y - s * 0.85, s * 0.55, 0, 7); ctx.fill();
    ctx.fillRect(x - s * 0.8, y - 6, 7, 14); ctx.fillRect(x + s * 0.55, y - 6, 7, 14);
    ctx.fillStyle = '#ffdf6b'; ctx.beginPath(); ctx.arc(x + s * 1.2, y - s * 0.95, 2.6, 0, 7); ctx.fill();
    if (m.type === 'boar') { ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.moveTo(x + s * 1.45, y - s * 0.6); ctx.lineTo(x + s * 1.7, y - s * 0.95); ctx.lineTo(x + s * 1.3, y - s * 0.45); ctx.fill(); } }
  hpBar(x, y - s - 30, 58, m.hp / m.maxHp, '#e03a3a');
  ctx.fillStyle = '#fff'; ctx.font = 'bold 12px system-ui'; ctx.textAlign = 'center'; ctx.shadowColor = '#000'; ctx.shadowBlur = 3;
  ctx.fillText((m.aggro ? '❗' : '') + (m.boss ? '👑 ' : '') + t.ar + ' ' + m.lvl + (m.phase ? ' مرحلة ' + (m.phase + 1) : ''), x, y - s - 36); ctx.shadowBlur = 0;
}
function drawPlayer(p, X, Y) {
  const isMe = p.id === me.id; const fly = p.flyingMount ? -58 + Math.sin(performance.now() / 300) * 7 : 0;
  const x = X(p.x), y = Y(p.y) + fly;
  ctx.fillStyle = 'rgba(0,0,0,.3)'; ctx.beginPath(); ctx.ellipse(X(p.x), Y(p.y) + 8, 24, 9, 0, 0, 7); ctx.fill();
  if (target === p.id) ring(X(p.x), Y(p.y), 34);
  const horse = WORLD.HORSES.find(h => h.id === p.mounted);
  const flyM = WORLD.FLYING_MOUNTS.find(f => f.id === p.flyingMount);
  if (horse) { ctx.fillStyle = horse.color; ctx.beginPath(); ctx.ellipse(x, y - 18, 38, 19, 0, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.ellipse(x + 40, y - 38, 15, 10, -0.6, 0, 7); ctx.fill();
    ctx.fillRect(x - 30, y - 8, 8, 24); ctx.fillRect(x + 22, y - 8, 8, 24);
    ctx.fillStyle = '#3a2a1a'; ctx.fillRect(x - 48, y - 30, 9, 30); }
  if (flyM) { const flap = Math.sin(performance.now() / 150) * 20; ctx.fillStyle = flyM.color;
    ctx.beginPath(); ctx.ellipse(x - 52, y - 24 - flap, 52, 15, -0.45, 0, 7); ctx.ellipse(x + 52, y - 24 - flap, 52, 15, 0.45, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.ellipse(x, y - 14, 40, 17, 0, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.arc(x + 44, y - 28, 11, 0, 7); ctx.fill();
    ctx.fillStyle = '#f2c14e'; ctx.beginPath(); ctx.moveTo(x + 54, y - 30); ctx.lineTo(x + 72, y - 25); ctx.lineTo(x + 54, y - 21); ctx.fill(); }
  const baseY = y - (horse || flyM ? 34 : 0);
  if (p.stealth) ctx.globalAlpha = 0.45; if (p.dead) ctx.globalAlpha = 0.55;
  const armor = (WORLD.CLASSES[p.class] || {}).color || '#5a4632', trim = (WORLD.KINGDOMS[p.kingdom || 'red'] || {}).color || '#f2c14e';
  ctx.fillStyle = armor; ctx.beginPath(); ctx.moveTo(x - 15, baseY); ctx.lineTo(x - 10, baseY - 42); ctx.lineTo(x + 10, baseY - 42); ctx.lineTo(x + 15, baseY); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = trim; ctx.lineWidth = 3; ctx.stroke();
  ctx.fillStyle = '#e8b98f'; ctx.beginPath(); ctx.arc(x, baseY - 54, 12, 0, 7); ctx.fill();
  ctx.fillStyle = p.gender === 'female' ? '#3a2318' : '#1c1410';
  ctx.beginPath(); ctx.arc(x, baseY - 59, 12, Math.PI, 0); ctx.fill();
  if (p.gender === 'female') ctx.fillRect(x - 13, baseY - 59, 7, 30);
  if (p.unarmed) { // bare fists, guard pose (warrior fists bigger, gold wraps)
    const fr = p.class === 'warrior' ? 9 : 7, bob = Math.sin(performance.now() / 180) * 2;
    ctx.fillStyle = p.class === 'warrior' ? '#c9972f' : '#e8b98f';
    ctx.beginPath(); ctx.arc(x + 19, baseY - 40 + bob, fr, 0, 7); ctx.arc(x - 19, baseY - 34 - bob, fr, 0, 7); ctx.fill();
    ctx.strokeStyle = '#8a5a2a'; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.arc(x + 19, baseY - 40 + bob, fr, 0, 7); ctx.arc(x - 19, baseY - 34 - bob, fr, 0, 7); ctx.stroke(); }
  else if (p.class === 'warrior' || p.class === 'assassin') { ctx.strokeStyle = '#dfe6ee'; ctx.lineWidth = p.class === 'assassin' ? 3.5 : 5;
    ctx.beginPath(); ctx.moveTo(x + 14, baseY - 34); ctx.lineTo(x + (p.class === 'assassin' ? 34 : 42), baseY - 66); ctx.stroke();
    if (p.class === 'assassin') { ctx.beginPath(); ctx.moveTo(x - 14, baseY - 34); ctx.lineTo(x - 34, baseY - 60); ctx.stroke(); } }
  else if (p.class === 'archer') { ctx.strokeStyle = '#8a5a2a'; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.arc(x + 24, baseY - 42, 30, -1.25, 1.25); ctx.stroke();
    ctx.strokeStyle = '#eee'; ctx.lineWidth = 1.5; ctx.beginPath();
    ctx.moveTo(x + 24 + Math.cos(-1.25) * 30, baseY - 42 + Math.sin(-1.25) * 30);
    ctx.lineTo(x + 24 + Math.cos(1.25) * 30, baseY - 42 + Math.sin(1.25) * 30); ctx.stroke(); }
  else { ctx.strokeStyle = '#6e4a2a'; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(x + 16, baseY); ctx.lineTo(x + 24, baseY - 72); ctx.stroke();
    ctx.fillStyle = p.class === 'shaman' ? '#ff9ad5' : '#7ab8ff';
    ctx.beginPath(); ctx.arc(x + 24, baseY - 78, 8 + Math.sin(performance.now() / 220) * 2, 0, 7); ctx.fill(); }
  ctx.globalAlpha = 1;
  const pet = WORLD.PETS.find(q => q.id === p.pet);
  if (pet) { const px = x - 24, py = baseY - 66 + Math.sin(performance.now() / 260) * 4;
    ctx.fillStyle = 'rgba(242,193,78,.35)'; ctx.beginPath(); ctx.arc(px, py, 19, 0, 7); ctx.fill();
    ctx.fillStyle = pet.color; ctx.beginPath(); ctx.arc(px, py, 10, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.ellipse(px - 13, py - 5, 10, 5, -0.6, 0, 7); ctx.ellipse(px + 13, py - 5, 10, 5, 0.6, 0, 7); ctx.fill(); }
  hpBar(x, baseY - 88, 62, p.hp / p.maxHp, isMe ? '#57d977' : '#e03a3a');
  ctx.fillStyle = isMe ? '#ffe27a' : '#fff'; ctx.font = 'bold 14px system-ui'; ctx.textAlign = 'center';
  ctx.shadowColor = '#000'; ctx.shadowBlur = 4; ctx.fillText((p.dead ? '💀 ' : '') + p.name + ' (' + p.level + ')', x, baseY - 96); ctx.shadowBlur = 0;
}
function drawMinimap(map) {
  const mm = $('minimap'), c2 = mm.getContext('2d'), s = mm.width / map.w;
  c2.clearRect(0, 0, mm.width, mm.height);
  c2.fillStyle = { green: '#2e4423', snow: '#dfe9f0', desert: '#dec07e', cave: '#2a2733', icecave: '#33465c', sandcave: '#4a3a26' }[map.terrain || 'green']; c2.fillRect(0, 0, mm.width, mm.height);
  c2.fillStyle = '#8a7a5c'; c2.beginPath(); c2.arc(map.village.x * s, map.village.y * s, map.village.r * s, 0, 7); c2.fill();
  c2.strokeStyle = '#f2c14e'; c2.beginPath(); c2.arc(map.safe.x * s, map.safe.y * s, map.safe.r * s, 0, 7); c2.stroke();
  c2.fillStyle = map.terrain === 'snow' ? '#9fc6de' : map.terrain === 'desert' ? '#2ea8a0' : '#2e6ea8'; for (const w of map.waters) if (w.x) { c2.beginPath(); c2.ellipse(w.x * s, w.y * s, w.rx * s, w.ry * s, 0, 0, 7); c2.fill(); }
  c2.fillStyle = '#b45cff'; for (const st of state.stones) { c2.beginPath(); c2.arc(st.x * s, st.y * s, 3.5, 0, 7); c2.fill(); }
  c2.fillStyle = '#ff5a5a'; for (const m of state.monsters) c2.fillRect(m.x * s - 1.5, m.y * s - 1.5, 3, 3);
  for (const p of state.players) { c2.fillStyle = p.id === me.id ? '#ffe27a' : '#7ab8ff';
    c2.beginPath(); c2.arc(p.x * s, p.y * s, p.id === me.id ? 4.5 : 3.5, 0, 7); c2.fill(); }
}
draw();

// ---------- updates + install (PWA) ----------
const CLIENT_VERSION = window.GAME_VERSION || '0.0.0';
let swReg = null, serverUpdate = null, reloadingForUpdate = false;
function cmpVersion(a, b) { const pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) { if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0); } return 0; }
function showUpdateBanner(version, notes) {
  if (!$('forceUpdate').classList.contains('hidden')) return; // forced screen wins
  if (sessionStorage.getItem('rk_update_dismissed') === version) return;
  $('updateTitle').textContent = '🔄 تحديث جديد ' + version + ' (إصدارك ' + CLIENT_VERSION + ')';
  $('updateNotes').textContent = notes || '';
  $('updateBanner').classList.remove('hidden');
}
function showForceUpdate(version, notes) { // below minVersion: no entry, no "later"
  $('updateBanner').classList.add('hidden');
  $('forceUpdateText').textContent = 'إصدارك ' + CLIENT_VERSION + ' أقدم من الحد الأدنى، حدّث إلى ' + version + ' عشان تدخل اللعبة.';
  $('forceUpdateNotes').textContent = notes || '';
  $('forceUpdate').classList.remove('hidden');
}
async function checkForUpdate(force) {
  try {
    const r = await fetch('/api/version', { cache: 'no-store' });
    if (!r.ok) return;
    serverUpdate = await r.json();
    const label = 'إصدار اللعبة ' + CLIENT_VERSION + (cmpVersion(serverUpdate.version, CLIENT_VERSION) > 0 ? ' — يتوفر ' + serverUpdate.version : '');
    $('versionLabel').textContent = label; $('versionLabel2').textContent = label;
    $('adminVersionNow').textContent = 'الإصدار المنشور الحالي: ' + serverUpdate.version +
      (serverUpdate.minVersion ? ' — الحد الأدنى (إجباري): ' + serverUpdate.minVersion : ' — بدون حد أدنى إجباري');
    if (serverUpdate.minVersion && cmpVersion(CLIENT_VERSION, serverUpdate.minVersion) < 0) {
      if (swReg) swReg.update().catch(() => {});
      showForceUpdate(serverUpdate.version, serverUpdate.notes);
    } else if (cmpVersion(serverUpdate.version, CLIENT_VERSION) > 0) {
      if (swReg) swReg.update().catch(() => {});
      showUpdateBanner(serverUpdate.version, serverUpdate.notes);
    } else if (force && serverUpdate.notes && localStorage.getItem('rk_seen_notes') !== serverUpdate.version) {
      localStorage.setItem('rk_seen_notes', serverUpdate.version);
      toast('🔄 ' + serverUpdate.version + ': ' + serverUpdate.notes);
    }
  } catch (e) { /* offline / server down: keep playing cached version */ }
}
$('updateLater').onclick = () => { $('updateBanner').classList.add('hidden');
  if (serverUpdate) sessionStorage.setItem('rk_update_dismissed', serverUpdate.version); };
async function applyUpdate(btn) {
  btn.textContent = 'جارٍ التحديث…';
  try {
    if (swReg) { await swReg.update().catch(() => {});
      const waiting = swReg.waiting || swReg.installing;
      if (waiting) { waiting.postMessage({ type: 'SKIP_WAITING' }); return; } } // controllerchange reloads
    if (window.caches) { const keys = await caches.keys(); await Promise.all(keys.map(k => caches.delete(k))); }
  } catch (e) {}
  location.reload();
}
$('updateApply').onclick = () => applyUpdate($('updateApply'));
$('forceUpdateApply').onclick = () => applyUpdate($('forceUpdateApply'));
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloadingForUpdate) return; reloadingForUpdate = true; location.reload(); });
  navigator.serviceWorker.register('/sw.js').then(reg => {
    swReg = reg; reg.update().catch(() => {});
    reg.addEventListener('updatefound', () => { const nw = reg.installing; if (!nw) return;
      nw.addEventListener('statechange', () => {
        if (nw.state === 'installed' && navigator.serviceWorker.controller)
          showUpdateBanner(serverUpdate ? serverUpdate.version : 'جديد', serverUpdate ? serverUpdate.notes : ''); }); });
    setInterval(() => { reg.update().catch(() => {}); checkForUpdate(); }, 5 * 60 * 1000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) { reg.update().catch(() => {}); checkForUpdate(); } });
  }).catch(() => {});
}
checkForUpdate();
// install prompt (Android/Windows Chrome & Edge)
let deferredInstall = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferredInstall = e;
  $('installBtn').classList.remove('hidden'); $('installBtn2').classList.remove('hidden'); });
async function doInstall() { if (!deferredInstall) return; deferredInstall.prompt();
  await deferredInstall.userChoice.catch(() => {}); deferredInstall = null;
  $('installBtn').classList.add('hidden'); $('installBtn2').classList.add('hidden'); }
$('installBtn').onclick = doInstall; $('installBtn2').onclick = doInstall;
addEventListener('appinstalled', () => toast('✅ ثبتت اللعبة على الجهاز'));
// ---------- admin tool: independent admin account ----------
async function refreshAdminTool() {
  $('adminToolMsg').textContent = '';
  try { const st = await api('/api/admin/status');
    if (adminToken && !st.authed) { adminToken = ''; sessionStorage.removeItem('rk_admin_token'); }
    $('adminSetupBox').classList.toggle('hidden', st.configured);
    $('adminLoginBox').classList.toggle('hidden', !st.configured || st.authed);
    $('adminLoggedBox').classList.toggle('hidden', !st.authed);
    $('adminToolStatus').textContent = !st.configured
      ? 'ما أنشئ حساب المدير بعد — أنشئ اسم مستخدم وكلمة مرور خاصين فيك.'
      : st.authed ? 'مسجل دخولك كمدير. لوحة المدير ونشر التحديثات مفتوحة لك.'
      : 'حساب المدير موجود — سجل دخولك عشان تفتح لوحة المدير ونشر التحديثات.';
    if (st.authed) $('adminLoggedAs').textContent = '👑 مدير السيرفر' + (adminUser ? ': ' + adminUser : '');
  } catch (e) { $('adminToolStatus').textContent = 'تعذر الاتصال بالسيرفر.'; }
}
function openAdminTool() { $('adminTool').classList.remove('hidden'); refreshAdminTool(); }
$('adminToolBtn').onclick = openAdminTool;
$('adminToolBtn2').onclick = openAdminTool;
$('adminToolClose').onclick = () => $('adminTool').classList.add('hidden');
function adminSessionStarted(j) { adminToken = j.adminToken; adminUser = j.user || adminUser;
  sessionStorage.setItem('rk_admin_token', adminToken);
  if (ws && ws.readyState === 1) send({ t: 'adminAuth', adminToken }); // unlock panel in-game
  refreshAdminTool(); }
$('adminSetupBtn').onclick = async () => {
  if ($('adminSetupPass').value !== $('adminSetupPass2').value) {
    $('adminToolMsg').textContent = 'كلمتا المرور ما تطابقتا.'; return; }
  try { const j = await api('/api/admin/setup', { user: $('adminSetupUser').value.trim(),
      pass: $('adminSetupPass').value, setupCode: $('adminSetupCode').value.trim() });
    $('adminSetupPass').value = $('adminSetupPass2').value = $('adminSetupCode').value = '';
    adminSessionStarted(j); toast('✅ أنشئ حساب المدير وسجل دخولك');
  } catch (e) { $('adminToolMsg').textContent = e.message; } };
$('adminLoginBtn').onclick = async () => {
  try { const j = await api('/api/admin/login', { user: $('adminLoginUser').value.trim(),
      pass: $('adminLoginPass').value });
    $('adminLoginPass').value = ''; adminSessionStarted(j); toast('✅ دخول المدير ناجح');
  } catch (e) { $('adminToolMsg').textContent = e.message; } };
$('adminChangePassBtn').onclick = async () => {
  try { const j = await api('/api/admin/change-password',
      { currentPass: $('adminCurPass').value, newPass: $('adminNewPass').value });
    $('adminCurPass').value = $('adminNewPass').value = '';
    adminSessionStarted(j); toast('✅ تغيرت كلمة مرور المدير، وأُنهيت كل الجلسات الأخرى');
  } catch (e) { $('adminToolMsg').textContent = e.message; } };
$('adminLogoutBtn').onclick = async () => {
  try { await api('/api/admin/logout', {}); } catch (e) {}
  adminToken = ''; adminUser = ''; sessionStorage.removeItem('rk_admin_token');
  if (ws && ws.readyState === 1) send({ t: 'adminLogout' }); else isAdmin = false;
  $('adminBox').classList.add('hidden'); refreshAdminTool(); toast('خرجت من حساب المدير'); };
// admin: publish update
$('adminPublish').onclick = async () => {
  try { const j = await api('/api/admin/publish-update',
      { version: $('adminNewVersion').value.trim(), notes: $('adminUpdateNotes').value.trim(),
        minVersion: $('adminMinVersion').value.trim() || undefined });
    $('adminPublishMsg').textContent = '✅ نُشر التحديث ' + j.update.version + ' ووصل إشعار للاعبين المتصلين.' +
      (j.update.minVersion ? ' الحد الأدنى الإجباري: ' + j.update.minVersion : '');
    checkForUpdate(true);
  } catch (e) { $('adminPublishMsg').textContent = '⚠️ ' + e.message; }
};
// ---------- admin character management (requires admin login) ----------
let acCatalog = null, acCurrent = null;
const acEsc = s => String(s == null ? '' : s).replace(/[&<>"']/g,
  ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
async function acApi(path, body) {
  const r = await fetch(path, { method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', 'x-token': token, 'x-admin-token': adminToken },
    body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(j.error || 'خطأ'); e.needsConfirm = !!j.needsConfirm; throw e; }
  return j;
}
// server asks for explicit confirmation on big/destructive edits; retry once
async function acApiConfirm(path, body) {
  try { return await acApi(path, body); }
  catch (e) { if (e.needsConfirm && confirm(e.message + '\n\nمتأكد؟'))
      return acApi(path, Object.assign({}, body, { confirm: true }));
    throw e; }
}
function acMsg(t, ok) { const el = $('acMsg'); el.textContent = t || '';
  el.style.color = ok ? '#7dffb0' : ''; }
function acFillSelect(el, rows, keepFirst) {
  const first = keepFirst ? el.querySelector('option').outerHTML : '';
  el.innerHTML = first + rows.map(r =>
    `<option value="${acEsc(r.id)}">${acEsc(r.label)}</option>`).join('');
}
async function acLoadCatalog() {
  if (acCatalog) return acCatalog;
  acCatalog = (await acApi('/api/admin/catalog')).catalog;
  acFillSelect($('acClass'), acCatalog.classes.map(c => ({ id: c.id, label: c.icon + ' ' + c.ar })), true);
  acFillSelect($('acKingdom'), acCatalog.kingdoms.map(k => ({ id: k.id, label: k.ar })), true);
  acFillSelect($('acMap'), acCatalog.maps.map(m => ({ id: m.id, label: m.ar })), true);
  acFillSelect($('acEditClass'), acCatalog.classes.map(c => ({ id: c.id, label: c.icon + ' ' + c.ar })));
  acFillSelect($('acEditKingdom'), acCatalog.kingdoms.map(k => ({ id: k.id, label: k.ar })));
  acFillSelect($('acEditMap'), acCatalog.maps.map(m => ({ id: m.id, label: m.ar })));
  acFillSelect($('acHorse'), [{ id: '', label: 'بدون حصان' }]
    .concat(acCatalog.horses.map(h => ({ id: h.id, label: h.ar }))));
  acFillSelect($('acFlying'), [{ id: '', label: 'بدون مخلوق طائر' }]
    .concat(acCatalog.flyingMounts.map(f => ({ id: f.id, label: f.ar }))));
  acFillSelect($('acPet'), [{ id: '', label: 'بدون حيوان كتف' }]
    .concat(acCatalog.pets.map(p => ({ id: p.id, label: p.ar }))));
  acFillSelect($('acItemTemplate'), acCatalog.templates.map(t => ({ id: t.id, label: t.ar })));
  acFillSelect($('acItemRarity'), acCatalog.rarities.map(r => ({ id: r.id, label: r.ar })));
  return acCatalog;
}
async function acSearch() {
  acMsg('');
  const qs = new URLSearchParams();
  if ($('acQ').value.trim()) qs.set('q', $('acQ').value.trim());
  if ($('acClass').value) qs.set('class', $('acClass').value);
  if ($('acKingdom').value) qs.set('kingdom', $('acKingdom').value);
  if ($('acMap').value) qs.set('map', $('acMap').value);
  if ($('acLvlMin').value) qs.set('levelMin', $('acLvlMin').value);
  if ($('acLvlMax').value) qs.set('levelMax', $('acLvlMax').value);
  if ($('acOnline').checked) qs.set('online', '1');
  try {
    const j = await acApi('/api/admin/characters?' + qs.toString());
    $('acListInfo').textContent = 'النتيجة: ' + j.total + ' شخصية';
    $('acList').innerHTML = j.characters.map(c => {
      const cls = WORLD.CLASSES[c.class] || {}, king = WORLD.KINGDOMS[c.kingdom] || {};
      return `<div class="acRow"><span>${c.online ? '🟢' : '⚪'} ${acEsc(cls.icon || '')} <b>${acEsc(c.name)}</b>
        — حساب ${acEsc(c.account)} — ${acEsc(cls.ar || c.class)} — لفل ${c.level}
        — <span style="color:${king.color || '#ddd'}">${acEsc(king.ar || c.kingdom)}</span>
        — ${acEsc(c.mapAr)} — 💰${c.gold}${c.bannedUntil ? ' — 🚫محظور' : ''}${c.mutedUntil ? ' — 🔇مكتوم' : ''}</span>
        <button data-ac-open="${acEsc(c.id)}">إدارة</button></div>`;
    }).join('') || '<p class="sub">لا شخصيات مطابقة.</p>';
    $('acList').querySelectorAll('[data-ac-open]').forEach(b =>
      b.onclick = () => acOpen(b.dataset.acOpen));
  } catch (e) { acMsg(e.message); }
}
function acItemLabel(i) {
  const r = WORLD.RARITIES.find(x => x.id === i.rarity);
  return `<span style="color:${r ? r.color : '#f5ead2'}">${acEsc(i.ar)}${i.plus ? ' +' + i.plus : ''}</span>` +
    (r ? ' (' + acEsc(r.ar) + ')' : '') +
    (i.atk ? ' — هجوم ' + i.atk : '') + (i.def ? ' — دفاع ' + i.def : '') +
    ((i.qty || 1) > 1 ? ' ×' + i.qty : '') + ' — قيمة ' + (i.price || 0) + ' ذهب';
}
function acRenderItems(c) {
  const eq = c.equipment || {};
  $('acEquipment').innerHTML = ['weapon', 'armor'].map(slot => {
    const i = eq[slot];
    return `<div class="acRow"><span>${slot === 'weapon' ? '⚔️ السلاح' : '🛡️ الدرع'}: ` +
      (i ? acItemLabel(i) : 'لا شيء (قتال بدون ' + (slot === 'weapon' ? 'سلاح' : 'درع') + ')') + '</span>' +
      (i ? `<span><button data-ac-unequip="${slot}">نزع</button>
        <button data-ac-del-eq="${slot}">حذف</button></span>` : '') + '</div>';
  }).join('');
  const rows = (list, where) => list.length ? list.map(i =>
    `<div class="acRow"><span>${acItemLabel(i)}</span><span>` +
    ((i.kind === 'weapon' || i.kind === 'armor') && where === 'inventory'
      ? `<button data-ac-equip="${acEsc(i.id)}">تجهيز</button> ` : '') +
    `<button data-ac-del="${where}:${acEsc(i.id)}">حذف</button></span></div>`).join('')
    : '<p class="sub">فارغة.</p>';
  $('acInventory').innerHTML = rows(c.inventory || [], 'inventory');
  $('acWarehouse').innerHTML = rows(c.warehouse || [], 'warehouse');
  $('acDetail').querySelectorAll('[data-ac-equip]').forEach(b => b.onclick = async () => {
    try { const j = await acApi(`/api/admin/characters/${c.id}/equip`, { itemId: b.dataset.acEquip });
      acRenderDetail(j.character); acMsg('✅ جُهز الغرض.', true); acAudit(); }
    catch (e) { acMsg(e.message); } });
  $('acDetail').querySelectorAll('[data-ac-unequip]').forEach(b => b.onclick = async () => {
    try { const j = await acApi(`/api/admin/characters/${c.id}/unequip`, { slot: b.dataset.acUnequip });
      acRenderDetail(j.character); acMsg('✅ نُزع العتاد للحقيبة.', true); acAudit(); }
    catch (e) { acMsg(e.message); } });
  $('acDetail').querySelectorAll('[data-ac-del]').forEach(b => b.onclick = async () => {
    if (!confirm('حذف هذا الغرض نهائيًا من الشخصية؟')) return;
    const [where, itemId] = b.dataset.acDel.split(':');
    try { const j = await acApi(`/api/admin/characters/${c.id}/items/delete`,
        { where, itemId, confirm: true });
      acRenderDetail(j.character); acMsg('✅ حُذف الغرض.', true); acAudit(); }
    catch (e) { acMsg(e.message); } });
  $('acDetail').querySelectorAll('[data-ac-del-eq]').forEach(b => b.onclick = async () => {
    if (!confirm('حذف العتاد المجهز نهائيًا؟')) return;
    try { const j = await acApi(`/api/admin/characters/${c.id}/items/delete`,
        { where: 'equipment', slot: b.dataset.acDelEq, confirm: true });
      acRenderDetail(j.character); acMsg('✅ حُذف العتاد.', true); acAudit(); }
    catch (e) { acMsg(e.message); } });
}
function acRenderDetail(c) {
  acCurrent = c;
  $('acDetail').classList.remove('hidden');
  const cls = WORLD.CLASSES[c.class] || {};
  $('acTitle').textContent = (cls.icon || '') + ' ' + c.name + ' — لفل ' + c.level;
  $('acMeta').textContent = 'حساب: ' + c.account + ' — ' + (c.online ? '🟢 متصل الآن' : '⚪ غير متصل') +
    ' — هجوم ' + c.stats.atk + ' / دفاع ' + c.stats.def +
    ' — حياة قصوى ' + c.stats.maxHp + ' / مانا قصوى ' + c.stats.maxMp +
    (c.bannedUntil ? ' — 🚫 محظور حتى ' + new Date(c.bannedUntil).toLocaleString('ar-SA') : '') +
    (c.mutedUntil ? ' — 🔇 مكتوم حتى ' + new Date(c.mutedUntil).toLocaleString('ar-SA') : '');
  $('acName').value = c.name; $('acEditClass').value = c.class; $('acGender').value = c.gender;
  $('acEditKingdom').value = c.kingdom; $('acLevel').value = c.level; $('acXp').value = c.xp;
  $('acGold').value = c.gold; $('acHp').value = Math.round(c.hp); $('acMp').value = Math.round(c.mp);
  $('acHunger').value = Math.round(c.hunger); $('acEditMap').value = c.map;
  $('acX').value = Math.round(c.x); $('acY').value = Math.round(c.y);
  $('acHorse').value = c.horse || ''; $('acFlying').value = c.flyingOwned || '';
  $('acPet').value = c.pet || ''; $('acWarehouseCap').value = c.warehouseCapacity;
  $('acBan').value = c.bannedUntil ? Math.max(0, Math.round((c.bannedUntil - Date.now()) / 60000)) : 0;
  $('acMute').value = c.mutedUntil ? Math.max(0, Math.round((c.mutedUntil - Date.now()) / 60000)) : 0;
  $('acItemLevel').value = c.level;
  $('acAttrInfo').textContent = '(نقاط لفل ' + c.level + ': ' + c.statPointsTotal + ')';
  $('acAttrs').innerHTML = WORLD.STATS.attrs.map(a =>
    `<label>${a.icon} ${acEsc(a.ar)} <input type="number" min="0" data-ac-attr="${a.id}"
      value="${(c.attrs || {})[a.id] || 0}"></label>`).join('');
  $('acTalentInfo').textContent = '(نقاط لفل ' + c.level + ': ' + c.talentPointsTotal + ')';
  $('acTalents').innerHTML = (WORLD.TALENTS[c.class] || []).map(branch =>
    `<h4>${acEsc(branch.icon)} ${acEsc(branch.ar)}</h4><div class="acGrid">` +
    branch.nodes.map(n =>
      `<label title="${acEsc(n.desc)}">${acEsc(n.icon)} ${acEsc(n.ar)} (0-${n.max})
        <input type="number" min="0" max="${n.max}" data-ac-talent="${n.id}"
        value="${(c.talents || {})[n.id] || 0}"></label>`).join('') + '</div>').join('');
  acRenderItems(c);
}
async function acOpen(id) {
  acMsg('');
  try { acRenderDetail((await acApi('/api/admin/characters/' + id)).character); }
  catch (e) { acMsg(e.message); }
}
async function acAudit() {
  try {
    const j = await acApi('/api/admin/audit?limit=50');
    $('acAudit').innerHTML = j.audit.map(a =>
      `<div>${acEsc(new Date(a.at).toLocaleString('ar-SA'))} — <b>${acEsc(a.admin)}</b> — ` +
      `${acEsc(a.action)}${a.charName ? ' — ' + acEsc(a.charName) : ''}` +
      `${a.account ? ' (' + acEsc(a.account) + ')' : ''}</div>`).join('')
      || '<div>لا تعديلات مسجلة بعد.</div>';
  } catch (e) { acMsg(e.message); }
}
async function openAdminChars() {
  $('adminChars').classList.remove('hidden'); acMsg('');
  try { await acLoadCatalog(); await acSearch(); await acAudit(); }
  catch (e) { acMsg(e.message); }
}
$('adminCharsBtn').onclick = openAdminChars;
$('adminCharsBtn2').onclick = openAdminChars;
$('adminCharsClose').onclick = () => $('adminChars').classList.add('hidden');
$('acSearch').onclick = acSearch;
$('acQ').addEventListener('keydown', e => { if (e.key === 'Enter') acSearch(); });
$('acAuditBtn').onclick = acAudit;
$('acSave').onclick = async () => {
  if (!acCurrent) return;
  const attrs = {}, talents = {};
  $('acAttrs').querySelectorAll('[data-ac-attr]').forEach(i => attrs[i.dataset.acAttr] = +i.value);
  $('acTalents').querySelectorAll('[data-ac-talent]').forEach(i => talents[i.dataset.acTalent] = +i.value);
  const body = { name: $('acName').value.trim(), class: $('acEditClass').value,
    gender: $('acGender').value, kingdom: $('acEditKingdom').value,
    level: +$('acLevel').value, xp: +$('acXp').value, gold: +$('acGold').value,
    hp: +$('acHp').value, mp: +$('acMp').value, hunger: +$('acHunger').value,
    map: $('acEditMap').value, x: +$('acX').value, y: +$('acY').value,
    horse: $('acHorse').value || null, flyingOwned: $('acFlying').value || null,
    pet: $('acPet').value || null, warehouseCapacity: +$('acWarehouseCap').value,
    banMinutes: +$('acBan').value, muteMinutes: +$('acMute').value, attrs, talents };
  if (body.class !== acCurrent.class) delete body.talents; // server resets old-class talents
  if (body.map !== acCurrent.map) { delete body.x; delete body.y; } // spawn point of new map
  try {
    const j = await acApiConfirm(`/api/admin/characters/${acCurrent.id}/update`, body);
    acRenderDetail(j.character); acMsg('✅ حُفظت إعدادات الشخصية وتسجلت بالتدقيق.', true);
    acSearch(); acAudit();
  } catch (e) { acMsg(e.message); }
};
$('acAddItem').onclick = async () => {
  if (!acCurrent) return;
  const body = { template: $('acItemTemplate').value, rarity: $('acItemRarity').value,
    plus: +$('acItemPlus').value, itemLevel: +$('acItemLevel').value, qty: +$('acItemQty').value };
  try {
    const j = await acApiConfirm(`/api/admin/characters/${acCurrent.id}/items`, body);
    acRenderDetail(j.character);
    acMsg('✅ أُضيف: ' + j.added.map(i => i.ar).join('، '), true); acAudit();
  } catch (e) { acMsg(e.message); }
};
