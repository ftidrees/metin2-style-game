// Automated smoke test: boots the real server, plays via HTTP + WebSocket.
const { spawn, execFileSync } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path');
const PORT = 18080, BASE = 'http://127.0.0.1:' + PORT;
const dbFile = path.join(os.tmpdir(), 'rk-test-' + Date.now() + '.json');
let server, failures = 0;
const ok = (name, cond) => { console.log((cond ? 'PASS' : 'FAIL') + ' ' + name); if (!cond) failures++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
function startServer(extra) { server = spawn('node', [path.join(__dirname, '..', 'server', 'server.js')],
  { env: Object.assign({}, process.env, { PORT, DB_FILE: dbFile, WS_AUTH_TIMEOUT_MS: 700, ADMIN_SETUP_CODE: 'smoke-setup-code' }, extra || {}), stdio: ['ignore', 'pipe', 'pipe'] });
  server.stderr.on('data', d => process.stderr.write('[server] ' + d)); }
async function api(p, body, token, adminToken, adminToken2) { const r = await fetch(BASE + p, { method: body ? 'POST' : 'GET',
  headers: { 'Content-Type': 'application/json', 'x-token': token || '', 'x-admin-token': adminToken2 || adminToken || '' }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, j: await r.json().catch(() => ({})) }; }
const { GAME_VERSION } = require('../shared/version.js');
// Places on the full-scale Red Kingdom map, read from the map itself.
const WORLD = require('../shared/world.js'), RED = WORLD.MAPS.map1;
const doorOf = type => WORLD.doorOf(RED.buildings.find(b => b.type === type));
const PLAZA = RED.spawn, OUTSIDE = { x: RED.safe.x, y: RED.safe.y + RED.safe.r + 150 }; // on the south road, just past the safe ring
const to = (x, y, map = 'map1') => ({ t: 'admin', action: 'teleport', map, x, y });
const nearest = (list, c) => list.slice().sort((p, q) => Math.hypot(p.x - c.x, p.y - c.y) - Math.hypot(q.x - c.x, q.y - c.y))[0];
class Client { constructor() { this.msgs = []; this.waiters = []; }
  connect(token, charId, clientVersion, adminToken) { return new Promise((res, rej) => { this.ws = new WebSocket('ws://127.0.0.1:' + PORT);
    this.ws.onopen = () => this.send({ t: 'join', token, charId, adminToken: adminToken || '', clientVersion: clientVersion || GAME_VERSION });
    this.ws.onmessage = ev => { const m = JSON.parse(ev.data); this.msgs.push(m);
      this.waiters = this.waiters.filter(w => !w(m)); if (m.t === 'joined' || m.t === 'forceUpdate') res(m); };
    this.ws.onerror = rej; setTimeout(() => rej(new Error('join timeout')), 5000); }); }
  send(o) { this.ws.send(JSON.stringify(o)); }
  waitFor(pred, ms = 6000) { const found = this.msgs.find(pred); if (found) return Promise.resolve(found);
    return new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('waitFor timeout')), ms);
      this.waiters.push(m => { if (pred(m)) { clearTimeout(t); res(m); return true; } return false; }); }); }
  lastState() { return [...this.msgs].reverse().find(m => m.t === 'state'); }
  async moveTo(x, y) { for (let i = 0; i < 90; i++) { const st = this.lastState(); if (!st) { await sleep(150); continue; }
      const dx = x - st.you.x, dy = y - st.you.y, d = Math.hypot(dx, dy); if (d < 30) return;
      const step = Math.min(140, d); this.send({ t: 'move', x: Math.round(st.you.x + dx / d * step), y: Math.round(st.you.y + dy / d * step) });
      await sleep(520); } }
}
(async () => {
  startServer(); await sleep(700);
  const home = await fetch(BASE + '/'); ok('HTTP client served', home.status === 200 && (await home.text()).includes('الممالك الثلاث'));
  const weak = await api('/api/register', { user: 'weakuser', pass: 'short' });
  ok('weak password (<10) rejected', weak.status === 400);
  const huge = await api('/api/register', { user: 'hugeuser', pass: 'x'.repeat(20000) });
  ok('oversized HTTP body rejected 413', huge.status === 413);
  const trav = await fetch(BASE + '/client/%2e%2e/server/server.js');
  ok('static path traversal blocked', trav.status === 404);
  const a = await api('/api/register', { user: 'admin1', pass: 'pass123456' });
  ok('register admin (first account)', !!a.j.token && a.j.admin === true);
  const b = await api('/api/register', { user: 'player2', pass: 'pass123456' });
  ok('register second account', !!b.j.token);
  const ca = await api('/api/characters', { name: 'محارب_الاختبار', cls: 'warrior', gender: 'male' }, a.j.token);
  const cb = await api('/api/characters', { name: 'ساحرة_الاختبار', cls: 'mage', gender: 'female' }, b.j.token);
  ok('create warrior + mage characters', !!ca.j.character && !!cb.j.character);
  ok('default kingdom is red', ca.j.character.kingdom === 'red');
  const badKing = await api('/api/characters', { name: 'شخصية_خاطئة', cls: 'warrior', gender: 'male', kingdom: 'green' }, a.j.token);
  ok('invalid kingdom rejected', badKing.status === 400);
  const cAcct = await api('/api/register', { user: 'blueplayer', pass: 'pass123456' });
  const dAcct = await api('/api/register', { user: 'yellowplayer', pass: 'pass123456' });
  const cc = await api('/api/characters', { name: 'محارب_الزرقاء', cls: 'warrior', gender: 'male', kingdom: 'blue' }, cAcct.j.token);
  const cd = await api('/api/characters', { name: 'ساحرة_الصفراء', cls: 'mage', gender: 'female', kingdom: 'yellow' }, dAcct.j.token);
  ok('create blue + yellow characters', cc.j.character.kingdom === 'blue' && cd.j.character.kingdom === 'yellow');
  const C = new Client(), D = new Client();
  await C.connect(cAcct.j.token, cc.j.character.id); await D.connect(dAcct.j.token, cd.j.character.id);
  const stBlue = await C.waitFor(m => m.t === 'state' && m.you.map === 'blue1');
  ok('blue spawns blue1 with snow monsters+stones', stBlue.you.kingdom === 'blue' && stBlue.monsters.length > 20 &&
    stBlue.monsters.some(m => m.type === 'snowwolf') && stBlue.monsters.some(m => m.type === 'snowowl') && stBlue.stones.length >= 5);
  const stYel = await D.waitFor(m => m.t === 'state' && m.you.map === 'yellow1');
  ok('yellow spawns yellow1 with desert monsters+stones', stYel.you.kingdom === 'yellow' && stYel.monsters.length > 20 &&
    stYel.monsters.some(m => m.type === 'scorpion') && stYel.monsters.some(m => m.type === 'falcon') && stYel.stones.length >= 5);
  // kingdom chat reaches same kingdom only (A/B red, C blue): send after A/B join below via marker checked later
  await Promise.all([C.moveTo(1300, 240), D.moveTo(1300, 240)]);
  C.send({ t: 'portal' }); D.send({ t: 'portal' }); await sleep(600);
  ok('blue portal to blue2 (ice cave monsters)', C.lastState().you.map === 'blue2' &&
    C.lastState().monsters.some(m => m.type === 'whitetiger') && C.lastState().monsters.some(m => m.type === 'icegolem'));
  ok('yellow portal to yellow2 (dune monsters)', D.lastState().you.map === 'yellow2' &&
    D.lastState().monsters.some(m => m.type === 'lion') && D.lastState().monsters.some(m => m.type === 'sandgolem'));
  await Promise.all([C.moveTo(1300, 2420), D.moveTo(1300, 2420)]);
  C.send({ t: 'portal' }); D.send({ t: 'portal' }); await sleep(600);
  ok('portals return to blue1/yellow1', C.lastState().you.map === 'blue1' && D.lastState().you.map === 'yellow1');
  const stale = new Client(), staleJoin = await stale.connect(a.j.token, ca.j.character.id, '3.2.0');
  ok('a cached client from before the new map is asked to update', staleJoin.t === 'forceUpdate' && staleJoin.version === GAME_VERSION);
  const A = new Client(), B = new Client();
  await A.connect(a.j.token, ca.j.character.id); await B.connect(b.j.token, cb.j.character.id);
  const st = await A.waitFor(m => m.t === 'state' && m.players.length === 2);
  ok('state: map1, monsters, stones, both players', st.you.map === 'map1' && st.monsters.length > 20 && st.stones.length >= 5 && st.players.length === 2);
  A.send({ t: 'chat', channel: 'global', text: 'سلام يا شباب' });
  const chat = await B.waitFor(m => m.t === 'chat' && m.text === 'سلام يا شباب');
  ok('global chat reaches other player', chat.from === 'محارب_الاختبار');
  A.send({ t: 'chat', channel: 'kingdom', text: 'رسالة الحمراء فقط' });
  const kchat = await B.waitFor(m => m.t === 'chat' && m.text === 'رسالة الحمراء فقط');
  await sleep(400);
  ok('kingdom chat same-kingdom only', !!kchat && !C.msgs.some(m => m.t === 'chat' && m.text === 'رسالة الحمراء فقط'));
  A.send({ t: 'friendAdd', name: 'ساحرة_الاختبار' }); await sleep(300);
  ok('friend added', A.lastState().you.friends.includes('ساحرة_الاختبار'));
  // PvP blocked in safe zone
  A.send({ t: 'attack', target: cb.j.character.id });
  const safeMsg = await A.waitFor(m => m.t === 'event' && /دائرة الأمان/.test(m.text || ''));
  ok('PvP blocked inside safe ring', !!safeMsg);
  // ---- full-scale Red Kingdom map (3.1.0) ----
  ok('red map is real size: 250 m wide, halls several times taller than a character',
    RED.w === 16000 && RED.scaled && RED.buildings.every(b => b.w >= 12 * WORLD.UNIT && b.door) &&
    RED.solids.some(x => x.tall > 115 * 4) && WORLD.MAPS.blue1.w === 2600);
  const reach = [RED.spawn, RED.portal, ...RED.travel, ...RED.docks, ...RED.campfires, ...RED.stones,
    ...RED.buildings.map(WORLD.doorOf), ...RED.roads.flatMap(x => x.pts.map(([x2, y2]) => ({ x: x2, y: y2 })))];
  ok('every door, dock, portal and road is free of walls',
    reach.every(q => { const at = WORLD.collide(RED, q.x, q.y); return Math.hypot(at.x - q.x, at.y - q.y) < 1; }));
  ok('each service can be used from its own door', ['blacksmith', 'warehouse', 'general', 'armor', 'potions', 'stable']
    .every(type => RED.buildings.filter(b => Math.hypot(WORLD.doorOf(b).x - doorOf(type).x, WORLD.doorOf(b).y - doorOf(type).y) < 250).length === 1));
  const smith = RED.buildings.find(b => b.type === 'blacksmith'), smithDoor = WORLD.doorOf(smith);
  A.send(to(smithDoor.x + 60, smithDoor.y)); await sleep(350);
  for (let i = 0; i < 9; i++) { const y = A.lastState().you; A.send({ t: 'move', x: y.x - 120, y: y.y }); await sleep(420); }
  ok('server stops a player who walks into a wall', A.lastState().you.x >= smith.x + smith.h / 2 + 20 && A.lastState().you.x < smithDoor.x);
  A.send(to(smith.x, smith.y)); await sleep(350);
  const thrown = WORLD.collide(RED, A.lastState().you.x, A.lastState().you.y);
  ok('nobody can be placed inside a building', Math.hypot(A.lastState().you.x - smith.x, A.lastState().you.y - smith.y) > 200 &&
    Math.hypot(thrown.x - A.lastState().you.x, thrown.y - A.lastState().you.y) < 2);
  A.send(to(PLAZA.x, PLAZA.y)); await sleep(350);
  const seen = A.lastState().monsters, total = RED.spawns.reduce((n, sp) => n + sp.count, 0);
  ok('only nearby monsters are sent on the big map (' + seen.length + ' of ' + total + ')', seen.length > 20 && seen.length < total &&
    seen.every(m => m.aggro || (Math.abs(m.x - PLAZA.x) <= RED.view + 60 && Math.abs(m.y - PLAZA.y) <= RED.view + 60)));
  ok('village square is clear of monsters', seen.every(m => Math.hypot(m.x - RED.village.x, m.y - RED.village.y) > RED.safe.r));
  // admin toggles hunger off/on + rates
  A.send({ t: 'admin', action: 'settings', hunger: false, xpRate: 2, dropRate: 2 }); await sleep(350);
  ok('admin hunger toggle + rates', A.lastState().settings.hunger === false && A.lastState().settings.xpRate === 2);
  A.send({ t: 'admin', action: 'settings', hunger: true, xpRate: 1, dropRate: 1 }); await sleep(300);
  // fight a monster outside village
  const m0 = nearest(A.lastState().monsters, PLAZA);
  A.send(to(m0.x + 260, m0.y)); await sleep(350); // the packs are a long walk from the village now
  let hurt = false;
  for (let i = 0; i < 25 && !hurt; i++) { const cur = A.lastState().monsters.find(m => m.id === m0.id);
    if (!cur) { hurt = true; break; }
    await A.moveTo(cur.x, cur.y); A.send({ t: 'attack', target: m0.id }); await sleep(750);
    const after = A.lastState().monsters.find(m => m.id === m0.id);
    if (!after || after.hp < m0.hp) hurt = true; }
  ok('monster damaged/killed by attacks', hurt);
  A.send({ t: 'skill', index: 0, x: A.lastState().you.x, y: A.lastState().you.y }); await sleep(400);
  ok('warrior skill cast accepted (mp spent or fx)', A.msgs.some(m => m.t === 'fx' && m.kind === 'skill'));
  // fishing at the village pond
  A.send(to(RED.docks[0].x, RED.docks[0].y)); await sleep(350); A.send({ t: 'fishStart' });
  await A.waitFor(m => m.t === 'event' && m.kind === 'fishBite', 8000);
  A.send({ t: 'fishCatch' }); await sleep(500);
  ok('fishing catch gives fish', A.lastState().you.inventory.some(i => i.kind === 'fish'));
  // portal to map2 and back via admin teleport
  A.send(to(RED.portal.x + 90, RED.portal.y)); await sleep(350); A.send({ t: 'portal' }); await sleep(500);
  ok('portal to map2', A.lastState().you.map === 'map2' && A.lastState().monsters.length > 10);
  A.send({ t: 'admin', action: 'teleport', map: 'map1' }); await sleep(400);
  ok('admin teleport back to map1', A.lastState().you.map === 'map1');
  A.send({ t: 'admin', action: 'teleport', map: 'blue2' }); await sleep(400);
  ok('admin teleport to blue2', A.lastState().you.map === 'blue2');
  A.send({ t: 'admin', action: 'teleport', map: 'yellow1' }); await sleep(400);
  ok('admin teleport to yellow1', A.lastState().you.map === 'yellow1');
  A.send({ t: 'admin', action: 'teleport', map: 'map1' }); await sleep(400);

  // ---- stage: classes assassin/archer/shaman ----
  const classClients = {};
  for (const [cls, gender, name] of [['assassin','female','سفاحة_الاختبار'],['archer','male','رامي_الاختبار'],['shaman','female','شامان_الاختبار']]) {
    const acct = await api('/api/register', { user: cls + 'player', pass: 'pass123456' });
    const ch = await api('/api/characters', { name, cls, gender }, acct.j.token);
    const cl = new Client(); await cl.connect(acct.j.token, ch.j.character.id); await cl.waitFor(m => m.t === 'state');
    classClients[cls] = cl;
    ok('create+join ' + cls + ' (' + gender + ')', ch.j.character.class === cls && cl.lastState().you.class === cls);
  }
  classClients.assassin.send({ t: 'skill', index: 0, x: 0, y: 0 });
  const vanish = await classClients.assassin.waitFor(m => m.t === 'event' && /اختفيت/.test(m.text || ''));
  await sleep(400);
  ok('assassin vanish stealth', !!vanish && classClients.assassin.lastState().you.stealth === true);
  const mageMpBefore = B.lastState().you.mp;
  B.send({ t: 'skill', index: 0, x: B.lastState().you.x + 2000, y: B.lastState().you.y });
  const rangeMsg = await B.waitFor(m => m.t === 'event' && /خارج مدى/.test(m.text || ''));
  ok('AoE skill remote center rejected (no mp spent)', !!rangeMsg && B.lastState().you.mp >= mageMpBefore - 1);
  classClients.archer.send({ t: 'skill', index: 1, x: classClients.archer.lastState().you.x + 200, y: classClients.archer.lastState().you.y });
  await sleep(450);
  ok('archer fire arrow cast', classClients.archer.msgs.some(m => m.t === 'fx' && m.kind === 'skill'));
  classClients.shaman.send({ t: 'skill', index: 0, x: 0, y: 0 });
  await sleep(450);
  ok('shaman heal cast', classClients.shaman.msgs.some(m => m.t === 'fx' && m.kind === 'buff'));
  // speed hack: flood move messages, displacement must stay time-bounded
  const sx = classClients.assassin.lastState().you.x, sy = classClients.assassin.lastState().you.y;
  for (let i = 0; i < 40; i++) classClients.assassin.send({ t: 'move', x: sx + 2000, y: sy });
  await sleep(600);
  const movedDist = Math.hypot(classClients.assassin.lastState().you.x - sx, classClients.assassin.lastState().you.y - sy);
  ok('speed hack flood bounded by time budget (' + Math.round(movedDist) + 'px)', movedDist < 450);
  // voice proximity: far/other-map target gets nothing, nearby gets signal
  A.send({ t: 'admin', action: 'teleport', map: 'map1', x: PLAZA.x, y: PLAZA.y }); await sleep(350);
  A.send({ t: 'voice', to: cc.j.character.id, data: { sdp: 'far' } });
  A.send({ t: 'voice', to: cb.j.character.id, data: { sdp: 'near' } });
  const voiceNear = await B.waitFor(m => m.t === 'voice' && m.data && m.data.sdp === 'near');
  await sleep(350);
  ok('voice proximity relay only', !!voiceNear && !C.msgs.some(m => m.t === 'voice'));
  // ---- stage: caves with bosses ----
  for (const [from, cave, boss] of [['map2','cave_red','red_cave_boss'],['blue2','cave_blue','ice_cave_boss'],['yellow2','cave_yellow','dune_cave_boss']]) {
    A.send({ t: 'admin', action: 'teleport', map: from, x: 1300, y: 330 }); await sleep(350);
    A.send({ t: 'caveEnter' }); await sleep(500);
    ok('cave interior ' + cave + ' with boss', A.lastState().you.map === cave &&
      A.lastState().monsters.some(m => m.type === boss) && A.lastState().monsters.length > 15);
    await A.moveTo(1000, 1930); A.send({ t: 'portal' }); await sleep(500);
    ok('cave exit back to ' + from, A.lastState().you.map === from);
  }
  // ---- stage: kingdom travel + war ----
  A.send({ t: 'admin', action: 'teleport', map: 'map1', x: RED.travel[0].x, y: RED.travel[0].y }); await sleep(350);
  A.send({ t: 'travel', index: 0 }); await sleep(500);
  ok('direct travel red -> blue', A.lastState().you.map === 'blue1');
  A.send({ t: 'admin', action: 'teleport', map: 'map1', x: RED.travel[2].x, y: RED.travel[2].y }); await sleep(350);
  A.send({ t: 'admin', action: 'warStart', minutes: 15 }); await sleep(300);
  A.send({ t: 'travel', index: 2 }); await sleep(500);
  ok('travel to war ground, war active', A.lastState().you.map === 'war' && A.lastState().war.active === true);
  await A.moveTo(450, 1300); await sleep(1600);
  ok('war control point captured + score', A.lastState().war.points.cp2 === 'red' && A.lastState().war.scores.red > 0);
  A.send({ t: 'admin', action: 'warStop' }); await sleep(450);
  ok('war ended with winner red', A.lastState().war.active === false && A.lastState().war.winner === 'red');
  await A.moveTo(1300, 2500); A.send({ t: 'portal' }); await sleep(500);
  ok('war portal returns home kingdom', A.lastState().you.map === 'map1');
  // ---- stage: horse skills ----
  A.send({ t: 'admin', action: 'gold' }); await sleep(250);
  A.send({ t: 'admin', action: 'teleport', map: 'map1', x: doorOf('stable').x, y: doorOf('stable').y }); await sleep(350);
  A.send({ t: 'buyMount', id: 'brown' }); await sleep(400);
  ok('buy horse with skill', A.lastState().you.horse === 'brown' && !!A.lastState().you.horseProg);
  A.send({ t: 'mount', kind: 'horse' }); await sleep(350);
  const hx = A.lastState().you.x, hy = A.lastState().you.y;
  A.send({ t: 'horseJump' }); await sleep(450);
  ok('horse jump moves rider', Math.hypot(A.lastState().you.x - hx, A.lastState().you.y - hy) > 120);
  await A.moveTo(A.lastState().you.x + 500, A.lastState().you.y); await sleep(400);
  ok('horse gains xp from riding', (A.lastState().you.horseProg.xp > 0 || A.lastState().you.horseProg.level > 1));
  // ---- stage: login lockout + ws auth timeout ----
  await api('/api/register', { user: 'lockuser', pass: 'pass123456' });
  for (let i = 0; i < 5; i++) await api('/api/login', { user: 'lockuser', pass: 'wrongpass123' });
  const locked = await api('/api/login', { user: 'lockuser', pass: 'pass123456' });
  ok('login lockout after 5 failures', locked.status === 429);
  const wsClosed = await new Promise(res => { const w = new WebSocket('ws://127.0.0.1:' + PORT);
    const t = setTimeout(() => res(false), 4000); w.onclose = () => { clearTimeout(t); res(true); }; });
  ok('unauthenticated WS closed by auth timeout', wsClosed === true);
  // ---- stage: combat feel (combo/crit/pack/boss telegraph/pvp/war reward) ----
  A.send({ t: 'mount', kind: 'horse' }); await sleep(300); // dismount if mounted
  A.send({ t: 'admin', action: 'teleport', map: 'map1', x: PLAZA.x, y: PLAZA.y }); await sleep(400);
  const wolves = RED.spawns.find(sp => sp.type === 'wolf').area;
  A.send(to(wolves[0], wolves[1])); await sleep(400);
  const prey = nearest(A.lastState().monsters.filter(m => ['wolf','bear','boar'].includes(m.type)), A.lastState().you);
  const fxMark = A.msgs.length;
  let aggroCount = 0; // counted during the fight: a whole pack can bring a low level character down
  for (let i = 0; i < 4; i++) { const cur = A.lastState().monsters.find(m => m.id === prey.id);
    if (!cur) break; await A.moveTo(cur.x, cur.y); A.send({ t: 'attack', target: prey.id }); await sleep(700);
    aggroCount = Math.max(aggroCount, A.lastState().monsters.filter(m => m.aggro).length); }
  const comboFx = A.msgs.slice(fxMark).filter(m => m.t === 'fx' && m.kind === 'dmg' && m.id === prey.id);
  ok('combo chain grows on same target (max x' + Math.max(0, ...comboFx.map(m => m.combo || 0)) + ')',
    comboFx.length >= 2 && Math.max(...comboFx.map(m => m.combo || 0)) >= 2 &&
    comboFx.every(m => typeof m.crit === 'boolean'));
  await sleep(500);
  ok('pack call-help aggros nearby monsters (' + aggroCount + ')', aggroCount >= 2);
  // boss telegraphed cast: enter red cave, hit boss, warning circle must appear
  A.send({ t: 'admin', action: 'teleport', map: 'cave_red', x: 1000, y: 420 }); await sleep(450);
  const boss = A.lastState().monsters.find(m => m.type === 'red_cave_boss');
  ok('boss exposed with phase in state', !!boss && boss.boss === true && boss.phase === 0);
  if (boss) { await A.moveTo(boss.x, boss.y); A.send({ t: 'attack', target: boss.id }); }
  const warn = await A.waitFor(m => m.t === 'fx' && m.kind === 'bosswarn' && m.r > 0, 14000).catch(() => null);
  ok('boss telegraph warning before blast', !!warn);
  A.send({ t: 'admin', action: 'teleport', map: 'map1', x: OUTSIDE.x, y: OUTSIDE.y }); await sleep(400);
  // PvP scaling + newbie protection outside safe ring / war
  for (let i = 0; i < 6; i++) A.send({ t: 'admin', action: 'level' });
  await sleep(350);
  await B.moveTo(OUTSIDE.x, OUTSIDE.y); await sleep(400);
  // heal both in safe ring first (pack/boss may have hurt A), then step out together
  A.send({ t: 'admin', action: 'teleport', map: 'map1', x: PLAZA.x, y: PLAZA.y });
  await B.moveTo(PLAZA.x, PLAZA.y);
  for (let i = 0; i < 30 && A.lastState().you.dead; i++) await sleep(500); // respawn wait
  A.send({ t: 'admin', action: 'teleport', map: 'map1', x: PLAZA.x, y: PLAZA.y }); await sleep(3000); // safe regen
  await B.moveTo(OUTSIDE.x, OUTSIDE.y);
  const bp0 = A.lastState().players.find(p2 => p2.id === cb.j.character.id);
  if (bp0) A.send({ t: 'admin', action: 'teleport', map: 'map1', x: bp0.x, y: bp0.y });
  await sleep(450);
  console.log('pvp diag A', A.lastState().you.hp, A.lastState().you.dead, A.lastState().you.x, A.lastState().you.y,
    'B', B.lastState().you.hp, B.lastState().you.dead, B.lastState().you.x, B.lastState().you.y, B.lastState().you.map);
  const bHpBefore = B.lastState().you.hp, pvpMark = A.msgs.length, bMark = B.msgs.length;
  A.send({ t: 'attack', target: cb.j.character.id }); await sleep(700);
  const pvpFx = A.msgs.slice(pvpMark).find(m => m.t === 'fx' && m.kind === 'dmg' && m.pvp);
  ok('PvP scaled + newbie protected (dmg ' + (pvpFx && pvpFx.dmg) + ')',
    !!pvpFx && pvpFx.dmg > 0 && pvpFx.dmg < 45 && !B.lastState().you.dead &&
    B.msgs.slice(bMark).some(m => m.t === 'state' && m.you.hp < bHpBefore)); // regeneration can refill a small hit within the wait
  // war kill reward: high level, opt-in war ground, kill pays gold+xp+score
  for (let i = 0; i < 24; i++) A.send({ t: 'admin', action: 'level' });
  await sleep(350);
  A.send({ t: 'admin', action: 'warStart', minutes: 15 }); await sleep(300);
  A.send({ t: 'admin', action: 'teleport', map: 'war', x: 450, y: 1300 }); await sleep(400);
  await C.moveTo(1300, 900); C.send({ t: 'travel', index: 2 }); await sleep(600);
  await C.moveTo(450, 1300);
  console.log('war diag A', A.lastState().you.map, A.lastState().you.hp, A.lastState().you.dead,
    'C', C.lastState().you.map, C.lastState().you.hp, C.lastState().you.dead, C.lastState().you.x, C.lastState().you.y);
  const goldBeforeWar = A.lastState().you.gold, warMark = A.msgs.length;
  for (let i = 0; i < 30 && !C.lastState().you.dead; i++) {
    const bp = A.lastState().players.find(p2 => p2.id === cc.j.character.id);
    if (bp) await A.moveTo(bp.x, bp.y);
    A.send({ t: 'attack', target: cc.j.character.id }); await sleep(720); }
  await sleep(600);
  ok('war kill reward gold+score', C.lastState().you.dead === true &&
    A.lastState().you.gold > goldBeforeWar && A.lastState().war.scores.red >= 25 &&
    A.msgs.slice(warMark).some(m => m.t === 'event' && /مكافأة قتل بالحرب/.test(m.text || '')));
  A.send({ t: 'admin', action: 'warStop' }); await sleep(400);
  A.send({ t: 'admin', action: 'teleport', map: 'map1', x: PLAZA.x, y: PLAZA.y }); await sleep(400);
  // ---- talent trees ----
  const W = require('../shared/world.js');
  const treeOk = ['warrior', 'mage', 'assassin', 'archer', 'shaman'].every(cls => {
    const bs = W.TALENTS[cls];
    return bs && bs.length === 2 && bs.every(b => b.nodes.length === 5 &&
      b.nodes.every((n, i) => n.max >= 1 && (i === 0 ? !n.req : n.req === b.nodes[i - 1].id)) &&
      b.nodes[4].max === 1);
  });
  ok('talent data: 5 classes x 2 branches x 5 chained nodes, capstone max 1', treeOk);
  A.send({ t: 'admin', action: 'gold' }); A.send({ t: 'admin', action: 'gold' }); await sleep(500);
  const t0 = A.lastState().you;
  ok('talent points = level-1 minus spent', t0.talentPoints === t0.level - 1 - t0.talentSpent && t0.talentPoints > 10);
  const tMark = A.msgs.length;
  A.send({ t: 'talentLearn', node: 'w_def2' }); await sleep(500); // prereq w_def1 not learned
  ok('talent prereq enforced', !(A.lastState().you.talents.w_def2) &&
    A.msgs.slice(tMark).some(m => m.t === 'event' && /يتطلب/.test(m.text || '')));
  A.send({ t: 'talentLearn', node: 'm_fire1' }); await sleep(400); // mage node for a warrior
  ok('other-class talent rejected', !(A.lastState().you.talents.m_fire1));
  const maxHpBefore = A.lastState().you.maxHp, spentBefore = A.lastState().you.talentSpent;
  A.send({ t: 'talentLearn', node: 'w_def1' }); await sleep(300);
  A.send({ t: 'talentLearn', node: 'w_def1' }); await sleep(300);
  A.send({ t: 'talentLearn', node: 'w_def1' }); await sleep(300);
  A.send({ t: 'talentLearn', node: 'w_def1' }); await sleep(400); // 4th exceeds max rank 3
  ok('talent ranks cap at node max', A.lastState().you.talents.w_def1 === 3);
  A.send({ t: 'talentLearn', node: 'w_def2' }); await sleep(500);
  ok('talent hp effect raises maxHp + points spent', A.lastState().you.talents.w_def2 === 1 &&
    A.lastState().you.maxHp > maxHpBefore && A.lastState().you.talentSpent === spentBefore + 4);
  const goldBeforeReset = A.lastState().you.gold, resetCost = A.lastState().you.talentResetCost;
  A.send({ t: 'talentReset' }); await sleep(600);
  ok('talent reset burns gold + refunds points', resetCost > 0 &&
    A.lastState().you.talentSpent === 0 && Object.keys(A.lastState().you.talents).length === 0 &&
    A.lastState().you.gold === goldBeforeReset - resetCost &&
    A.lastState().you.talentPoints === A.lastState().you.level - 1);
  // ---- distributable attributes: warrior vit/str, mage int ----
  const s0 = A.lastState().you;
  ok('stat points = 3 per level minus spent', s0.statPoints === s0.level * 3 - s0.attrSpent && s0.statPoints > 10);
  const hpB4 = s0.maxHp, physB4 = s0.stats.physAtk;
  A.send({ t: 'statAlloc', stat: 'vit', amount: 5 }); await sleep(400);
  A.send({ t: 'statAlloc', stat: 'str', amount: 5 }); await sleep(500);
  ok('warrior vitality+strength scale x1.5 (hp/atk up)',
    A.lastState().you.attrs.vit === 5 && A.lastState().you.attrs.str === 5 &&
    A.lastState().you.maxHp >= hpB4 + 85 && A.lastState().you.stats.physAtk >= physB4 + 11);
  const critB4 = A.lastState().you.stats.crit;
  A.send({ t: 'statAlloc', stat: 'agi', amount: 5 }); await sleep(500);
  ok('agility raises crit + move', A.lastState().you.stats.crit > critB4 && A.lastState().you.statMove > 0);
  A.send({ t: 'statAlloc', stat: 'luck', amount: 1 }); await sleep(400);
  ok('invalid attribute rejected', !('luck' in A.lastState().you.attrs) && A.lastState().you.attrSpent === 15);
  const b0 = B.lastState().you, bMatk = b0.stats.matk, bMp = b0.maxMp;
  B.send({ t: 'statAlloc', stat: 'int', amount: 3 }); await sleep(600);
  ok('mage intelligence scales x1.6 (matk/mp up)',
    B.lastState().you.attrs.int === 3 && B.lastState().you.stats.matk >= bMatk + 8 &&
    B.lastState().you.maxMp >= bMp + 28 && B.lastState().you.stats.atk === B.lastState().you.stats.matk);
  const goldB4StatReset = A.lastState().you.gold, statResetCost = A.lastState().you.statResetCost;
  A.send({ t: 'statReset' }); await sleep(600);
  ok('stat reset burns gold + refunds points', statResetCost > 0 &&
    A.lastState().you.attrSpent === 0 && A.lastState().you.gold === goldB4StatReset - statResetCost &&
    A.lastState().you.statPoints === A.lastState().you.level * 3);
  A.send({ t: 'statAlloc', stat: 'vit', amount: 2 }); await sleep(500); // left allocated for persistence check
  ok('re-allocate after reset', A.lastState().you.attrs.vit === 2);
  // ---- unarmed combat: warrior excels bare-handed, mage casts by hand weaker ----
  const U = W.UNARMED;
  ok('unarmed data: warrior fist/skill/block beat mage', U.classes.warrior.fistBase > U.classes.mage.fistBase * 3 &&
    U.classes.warrior.fistPerLevel > U.classes.mage.fistPerLevel * 3 &&
    U.classes.warrior.skillMult > 1 && U.classes.mage.skillMult < 1 &&
    U.classes.warrior.blockChance > 0 && U.classes.mage.blockChance === 0 &&
    U.comboNames.length === 4 && U.warriorSkills.spin.ar.includes('القبضات'));
  A.send({ t: 'unequip', slot: 'weapon' }); await sleep(500);
  ok('warrior unequips weapon to inventory, unarmed state+fistAtk',
    A.lastState().you.unarmed === true && !A.lastState().you.equipment.weapon &&
    A.lastState().you.inventory.some(i => i.kind === 'weapon') && A.lastState().you.fistAtk > 40);
  const um = nearest(A.lastState().monsters, A.lastState().you);
  A.send(to(um.x + 200, um.y)); await sleep(350);
  const uMark = A.msgs.length; let punchFx = null, punchDmg = null;
  for (let i = 0; i < 12 && !punchDmg; i++) { const cur = A.lastState().monsters.find(m => m.id === um.id);
    if (!cur) break; await A.moveTo(cur.x, cur.y); A.send({ t: 'attack', target: um.id }); await sleep(650);
    punchFx = A.msgs.slice(uMark).find(m => m.t === 'fx' && m.kind === 'attack' && m.unarmed);
    punchDmg = A.msgs.slice(uMark).find(m => m.t === 'fx' && m.kind === 'dmg' && m.id === um.id && m.dmg > 0); }
  ok('warrior punches monster unarmed (fx 👊 + damage)', !!punchFx && punchFx.icon === '👊' && !!punchDmg);
  const boxMark = A.msgs.length;
  A.send({ t: 'skill', index: 0, x: A.lastState().you.x, y: A.lastState().you.y }); await sleep(500);
  ok('warrior unarmed skill is boxing move', A.msgs.slice(boxMark)
    .some(m => m.t === 'fx' && m.kind === 'skill' && m.unarmed && m.move === 'دوران القبضات'));
  for (let i = 0; i < 40 && B.lastState().you.dead; i++) await sleep(500); // wait respawn after war
  B.send({ t: 'unequip', slot: 'weapon' }); await sleep(500);
  ok('mage unequips, fist much weaker than warrior', B.lastState().you.unarmed === true &&
    B.lastState().you.fistAtk < A.lastState().you.fistAtk / 3);
  const mageMark = B.msgs.length;
  B.send({ t: 'skill', index: 0, x: B.lastState().you.x, y: B.lastState().you.y }); await sleep(600);
  ok('mage casts by hand unarmed (fx flagged, weaker skillMult)', B.msgs.slice(mageMark)
    .some(m => m.t === 'fx' && m.kind === 'skill' && m.unarmed === true));
  // re-equip warrior weapon for later sections
  const wItem = A.lastState().you.inventory.find(i => i.kind === 'weapon');
  if (wItem) { A.send({ t: 'equip', id: wItem.id }); await sleep(400); }
  ok('warrior re-equips weapon', A.lastState().you.unarmed === false && !!A.lastState().you.equipment.weapon);

  // ---- range balance PvP: unarmed mage wins at distance, warrior wins close ----
  ok('range data: mage hand-cast range >> unarmed melee, dash long cd',
    W.SKILLS.mage[0].range > U.range * 3 && U.dash.distance > U.range && U.dash.cdMs >= 10000);
  A.send({ t: 'unequip', slot: 'weapon' }); await sleep(400);
  A.send({ t: 'admin', action: 'teleport', map: 'map1', x: OUTSIDE.x - 300, y: OUTSIDE.y }); await sleep(400);
  await B.moveTo(OUTSIDE.x, OUTSIDE.y); await sleep(400);
  const farDist = Math.hypot(A.lastState().you.x - B.lastState().you.x, A.lastState().you.y - B.lastState().you.y);
  const farMark = A.msgs.length;
  A.send({ t: 'attack', target: cb.j.character.id }); await sleep(550);
  const warriorFarDmg = A.msgs.slice(farMark).find(m => m.t === 'fx' && m.kind === 'dmg' && m.pvp && m.id === cb.j.character.id);
  ok('unarmed warrior cannot hit far mage (dist ' + Math.round(farDist) + ')',
    farDist > U.range && !warriorFarDmg &&
    A.msgs.slice(farMark).some(m => m.t === 'event' && /بعيد عن قبضتيك/.test(m.text || '')));
  const mageFarMark = B.msgs.length;
  B.send({ t: 'skill', index: 1, x: A.lastState().you.x, y: A.lastState().you.y }); await sleep(650);
  const mageFarDmg = B.msgs.slice(mageFarMark).find(m => m.t === 'fx' && m.kind === 'dmg' && m.pvp && m.id === ca.j.character.id && m.skill === 'freeze');
  ok('unarmed mage hand-cast hits far warrior at full range (dmg ' + (mageFarDmg && mageFarDmg.dmg) + ')',
    !!mageFarDmg && mageFarDmg.dmg > 0 && B.lastState().you.unarmed === true);
  const dashFrom = { x: A.lastState().you.x, y: A.lastState().you.y };
  A.send({ t: 'dash', target: cb.j.character.id }); await sleep(550);
  const dashDist = Math.hypot(A.lastState().you.x - B.lastState().you.x, A.lastState().you.y - B.lastState().you.y);
  ok('warrior dash closes gap to melee range + cooldown in state',
    dashDist <= U.range && Math.hypot(A.lastState().you.x - dashFrom.x, A.lastState().you.y - dashFrom.y) > 180 &&
    A.lastState().you.dashCdMs > 10000 &&
    A.msgs.some(m => m.t === 'fx' && m.kind === 'dash'));
  const dashPos = { x: A.lastState().you.x, y: A.lastState().you.y }, dashMark = A.msgs.length;
  A.send({ t: 'dash', target: cb.j.character.id }); await sleep(450);
  ok('second dash rejected by long cooldown',
    A.lastState().you.x === dashPos.x && A.lastState().you.y === dashPos.y &&
    A.msgs.slice(dashMark).some(m => m.t === 'event' && /الاندفاع بالانتظار/.test(m.text || '')));
  const closeMark = A.msgs.length;
  A.send({ t: 'attack', target: cb.j.character.id }); await sleep(600);
  const warriorPunch = A.msgs.slice(closeMark).find(m => m.t === 'fx' && m.kind === 'dmg' && m.pvp && m.id === cb.j.character.id);
  const magePunchMark = B.msgs.length;
  B.send({ t: 'attack', target: ca.j.character.id }); await sleep(600);
  const magePunch = B.msgs.slice(magePunchMark).find(m => m.t === 'fx' && m.kind === 'dmg' && m.pvp && m.id === ca.j.character.id);
  ok('close range warrior boxing beats mage fists (' + (warriorPunch && warriorPunch.dmg) + ' > ' + (magePunch && magePunch.dmg) + ')',
    !!warriorPunch && !!magePunch && warriorPunch.dmg > magePunch.dmg);
  const mageDashMark = B.msgs.length;
  B.send({ t: 'dash', target: ca.j.character.id }); await sleep(450);
  ok('mage cannot dash (warrior-only gap closer)',
    B.msgs.slice(mageDashMark).some(m => m.t === 'event' && /الاندفاع للمحارب فقط/.test(m.text || '')));
  const wItem2 = A.lastState().you.inventory.find(i => i.kind === 'weapon');
  if (wItem2) { A.send({ t: 'equip', id: wItem2.id }); await sleep(400); }
  ok('warrior re-equips after range PvP', A.lastState().you.unarmed === false && !!A.lastState().you.equipment.weapon);
  // ---- economy: scarce gold, market tax/fees, canonical NPC sell, sinks ----
  A.send({ t: 'admin', action: 'settings', goldRate: 1.5, marketTaxPct: 10, marketListingFeePct: 2 }); await sleep(350);
  B.send({ t: 'admin', action: 'settings', goldRate: 3, marketTaxPct: 0 }); await sleep(350);
  ok('admin economy settings + non-admin cannot change them',
    A.lastState().settings.goldRate === 1.5 && A.lastState().settings.marketTaxPct === 10 &&
    A.lastState().settings.marketListingFeePct === 2 && !!A.lastState().economyStats &&
    B.lastState().economyStats === null);
  A.send({ t: 'admin', action: 'teleport', map: 'map1', x: doorOf('general').x, y: doorOf('general').y }); await sleep(400);
  await B.moveTo(doorOf('general').x, doorOf('general').y); await sleep(400);
  const goldBeforeMarket = A.lastState().you.gold;
  A.send({ t: 'buy', shop: 'general', kind: 'potion_hp' }); await sleep(400);
  const potionStack = A.lastState().you.inventory.find(i => i.kind === 'potion_hp');
  A.send({ t: 'marketSell', id: potionStack.id, price: 60 }); await sleep(500);
  const listing = A.lastState().market.find(l => l.sellerId === A.lastState().you.id && l.price === 60);
  ok('market listing escrows item + burns listing fee',
    !!listing && A.lastState().you.gold === goldBeforeMarket - 30 - 2 &&
    !A.lastState().you.inventory.some(i => i.id === potionStack.id));
  const sellerGoldBeforeBuy = A.lastState().you.gold, buyerGoldBeforeBuy = B.lastState().you.gold;
  B.send({ t: 'marketBuy', id: listing.id }); await sleep(600);
  ok('market buy transfers item, seller net after 10% tax burned',
    B.lastState().you.gold === buyerGoldBeforeBuy - 60 &&
    A.lastState().you.gold === sellerGoldBeforeBuy + 54 &&
    !A.lastState().market.some(l => l.id === listing.id) &&
    B.lastState().you.inventory.some(i => i.kind === 'potion_hp' && i.qty >= 7) &&
    A.lastState().economyStats.taxBurned >= 6 && A.lastState().economyStats.feesBurned >= 2 &&
    A.lastState().economyStats.totalGold > 0 && A.lastState().economyStats.averageGold > 0);
  const rod = A.lastState().you.inventory.find(i => i.kind === 'rod');
  A.send({ t: 'marketSell', id: rod.id, price: 999999 }); await sleep(450);
  ok('market absurd price rejected by canonical cap',
    !A.lastState().market.some(l => l.item.id === rod.id) &&
    A.lastState().you.inventory.some(i => i.id === rod.id));
  const goldBeforeNpcSell = A.lastState().you.gold, rodSellValue = W.npcSellValue(rod);
  A.send({ t: 'sell', id: rod.id }); await sleep(450);
  ok('NPC sell uses canonical low buyback value',
    rodSellValue === 37 && A.lastState().you.gold === goldBeforeNpcSell + rodSellValue &&
    !A.lastState().you.inventory.some(i => i.id === rod.id));
  A.send({ t: 'admin', action: 'teleport', map: 'map1', x: doorOf('blacksmith').x, y: doorOf('blacksmith').y }); await sleep(400);
  const weaponBeforeUpgrade = A.lastState().you.equipment.weapon;
  const upgradeCost = W.upgradeCost(weaponBeforeUpgrade), goldBeforeUpgrade = A.lastState().you.gold;
  A.send({ t: 'upgrade' }); await sleep(500);
  ok('blacksmith upgrade exponential sink charged server-side',
    A.lastState().you.gold === goldBeforeUpgrade - upgradeCost);
  const repairCost = W.repairCost(A.lastState().you.equipment.weapon) + W.repairCost(A.lastState().you.equipment.armor);
  const goldBeforeRepair = A.lastState().you.gold;
  A.send({ t: 'repair' }); await sleep(500);
  ok('repair sink restores durability',
    A.lastState().you.gold === goldBeforeRepair - repairCost &&
    A.lastState().you.equipment.weapon.durability === A.lastState().you.equipment.weapon.maxDurability);
  A.send({ t: 'admin', action: 'teleport', map: 'map1', x: doorOf('warehouse').x, y: doorOf('warehouse').y }); await sleep(400);
  const goldBeforeExpand = A.lastState().you.gold;
  A.send({ t: 'expandWarehouse' }); await sleep(500);
  ok('warehouse expansion sink + capacity',
    A.lastState().you.warehouseCapacity === 40 && A.lastState().you.gold === goldBeforeExpand - 250);
  // ---- update system ----
  const v0 = await api('/api/version');
  ok('version endpoint public + asset hashes', v0.status === 200 && v0.j.version === '3.3.0' && !!v0.j.assets['/game.js']);
  // ---- Steam Deck support ----
  ok('steam deck assets in version hashes', !!v0.j.assets['/steamdeck.js'] && !!v0.j.assets['/steamdeck.css']);
  const deckJs = await (await fetch(BASE + '/steamdeck.js')).text();
  const deckCss = await (await fetch(BASE + '/steamdeck.css')).text();
  const homeHtml = await (await fetch(BASE + '/')).text();
  ok('steam deck layer served + wired in index', deckJs.includes('STEAM_DECK') && deckJs.includes('1280') &&
    deckJs.includes('DECK_FRAME') && deckCss.includes('1280px') && deckCss.includes('820px') &&
    deckCss.includes('deck-mode') && deckCss.includes('tv-mode') &&
    homeHtml.includes('steamdeck.js') && homeHtml.includes('steamdeck.css'));
  const gameJs = await (await fetch(BASE + '/game.js')).text();
  const detailsJs = await (await fetch(BASE + '/details.js')).text();
  ok('deck gamepad mapping + fps/battery settings in client',
    gameJs.includes('cycleTarget') && gameJs.includes('DECK_FRAME') &&
    detailsJs.includes('fpsLimit') && detailsJs.includes('batterySaver') && detailsJs.includes('deckMode'));
  const deckPkg = path.join(__dirname, '..', 'client-packages', 'steam-deck');
  const launchSh = fs.readFileSync(path.join(deckPkg, 'launch.sh'), 'utf8');
  const desktopFile = fs.readFileSync(path.join(deckPkg, 'three-kingdoms.desktop'), 'utf8');
  ok('steam deck package: launcher + desktop + install + zip',
    launchSh.includes('1280,800') && launchSh.includes('deck=1') &&
    desktopFile.includes('[Desktop Entry]') && desktopFile.includes('launch.sh') &&
    fs.existsSync(path.join(deckPkg, 'install.sh')) && fs.existsSync(path.join(deckPkg, 'config.txt')) &&
    (fs.statSync(path.join(deckPkg, 'launch.sh')).mode & 0o111) !== 0 &&
    fs.existsSync(path.join(__dirname, '..', 'dist', 'three-kingdoms-steam-deck-client.zip')));
  // ---- OLED display mode ----
  ok('oled assets in version hashes', !!v0.j.assets['/oled.js'] && !!v0.j.assets['/oled.css']);
  const oledJs = await (await fetch(BASE + '/oled.js')).text();
  const oledCss = await (await fetch(BASE + '/oled.css')).text();
  ok('oled layer served + wired in index', oledJs.includes('OLED_DISPLAY') &&
    oledJs.includes('dynamic-range: high') && oledJs.includes('color-gamut') &&
    oledJs.includes('oledGamma') && oledJs.includes('oledBurnIn') &&
    oledJs.includes('F8') && oledCss.includes('oled-mode') &&
    oledCss.includes('oled-idle') && oledCss.includes('oled-hide-hud') &&
    oledCss.includes('oled-tv-4k') && oledCss.includes('oled-handheld') &&
    oledCss.includes('oled-phone') && oledCss.includes('#000') &&
    homeHtml.includes('oled.js') && homeHtml.includes('oled.css'));
  ok('oled true-black lights + resolution classes in client',
    oledJs.includes('caveInterior') && oledJs.includes('campfires') &&
    oledJs.includes('state.stones') && oledJs.includes('destination-out') &&
    oledJs.includes('tv-4k') && oledJs.includes('1280') && oledJs.includes('800'));
  // ---- graphics overhaul (3.1.0) ----
  ok('graphics assets in version hashes', !!v0.j.assets['/graphics.js'] && !!v0.j.assets['/graphics.css']);
  const gfxJs = await (await fetch(BASE + '/graphics.js')).text();
  const gfxCss = await (await fetch(BASE + '/graphics.css')).text();
  ok('graphics layer served + wired in index', gfxJs.includes('GRAPHICS') && gfxJs.includes('isoDepth') &&
    gfxJs.includes('groundPattern') && gfxJs.includes('drawBuildingG') && gfxJs.includes('drawPlayerG') &&
    gfxJs.includes('drawMonsterG') && gfxJs.includes('drawStoneG') && gfxJs.includes('drawWaterG') &&
    gfxJs.includes('decorations') && gfxJs.includes('lantern') && gfxJs.includes('flag') &&
    homeHtml.includes('graphics.js') && homeHtml.includes('graphics.css'));
  ok('graphics: zoom camera + quality scaling + TV HUD css', gfxJs.includes('zoom: 1.32') &&
    gfxJs.includes('batterySaver') && gfxJs.includes('quality()') &&
    gfxCss.includes('min-width:1600px') && gfxCss.includes('#sideBtns') && gfxCss.includes('.orb'));
  ok('details/oled overlays aligned to zoom camera',
    detailsJs.includes('GRAPHICS') && detailsJs.includes('zoom') && oledJs.includes('GRAPHICS'));
  // ---- real 3D client (3.1.0) ----
  ok('3d assets in version hashes', !!v0.j.assets['/three.min.js'] &&
    !!v0.j.assets['/three3d.js'] && !!v0.j.assets['/three3d.css']);
  const worldFiles = ['village.glb', 'nature.glb', 'bark-oak.webp', 'bark-pine.webp', 'leaf-oak.webp', 'leaf-pine.webp'];
  const worldRes = await Promise.all(worldFiles.map(f => fetch(BASE + '/assets/world/' + f)));
  const worldBytes = await Promise.all(worldRes.map(x => x.arrayBuffer()));
  ok('3d world: models + textures served, hashed and light (' + (worldBytes.reduce((n, b2) => n + b2.byteLength, 0) / 1e6).toFixed(1) + ' MB)',
    worldRes.every(x => x.status === 200) && Buffer.from(worldBytes[0]).toString('latin1', 0, 4) === 'glTF' &&
    worldRes[2].headers.get('content-type').startsWith('image/webp') && worldFiles.every(f => !!v0.j.assets['/assets/world/' + f]) &&
    worldBytes.reduce((n, b2) => n + b2.byteLength, 0) < 6e6);
  const world3dJs = await (await fetch(BASE + '/world3d.js')).text();
  ok('3d world: full-scale builder wired, same walls as the server, code-drawn fallback', homeHtml.includes('world3d.js') &&
    homeHtml.indexOf('world3d.js') < homeHtml.indexOf('"three3d.js"') && gameJs.includes('WORLD.collide') &&
    world3dJs.includes("api.state === 'failed'") && world3dJs.includes('groundY') && !/https?:\/\//.test(world3dJs));
  const threeJs = await (await fetch(BASE + '/three.min.js')).text();
  const three3dJs = await (await fetch(BASE + '/three3d.js')).text();
  const three3dCss = await (await fetch(BASE + '/three3d.css')).text();
  ok('3d engine vendored locally (no CDN) + layer wired in index',
    threeJs.includes('REVISION') && three3dJs.includes('THREE3D') &&
    three3dJs.includes('WebGLRenderer') && !three3dJs.includes('https://') &&
    homeHtml.includes('three.min.js') && homeHtml.includes('three3d.js') &&
    homeHtml.includes('three3d.css'));
  ok('3d: orbit camera + zoom + camera-relative movement + gamepad camera',
    three3dJs.includes('camYaw') && three3dJs.includes('camPitch') &&
    three3dJs.includes('camDist') && three3dJs.includes('cameraBasis') &&
    three3dJs.includes('pollCameraPad') && three3dJs.includes('pickAt') &&
    gameJs.includes('cameraBasis') && gameJs.includes('THREE3D.active'));
  ok('3d: village/buildings/fountain/safe ring + sky/day-night/shadows/water',
    three3dJs.includes('buildBuilding') && three3dJs.includes('hipRoof') &&
    three3dJs.includes('buildFountain') && three3dJs.includes('safeRing') &&
    three3dJs.includes('lanternPost') && three3dJs.includes('makeFlag') &&
    three3dJs.includes('skyUniforms') && three3dJs.includes('moonLight') &&
    three3dJs.includes('shadow') && three3dJs.includes('riverRibbon'));
  ok('3d: characters/monsters/stones/skill fx + labels/damage numbers',
    three3dJs.includes('makeHumanoid') && three3dJs.includes('makeMonster') &&
    three3dJs.includes('makeStone') && three3dJs.includes('makeHorse') &&
    three3dJs.includes('animateHumanoid') && three3dJs.includes('handleFx') &&
    three3dJs.includes('meteor') && three3dJs.includes('label3d') &&
    three3dCss.includes('.dmg3d') && three3dCss.includes('min-width:1600px'));
  ok('3d: quality tiers + battery + 2d fallback toggle',
    three3dJs.includes('applyQuality') && three3dJs.includes('batterySaver') &&
    three3dJs.includes('render3d') && three3dJs.includes('setEnabled') &&
    three3dJs.includes("params.get('3d')") && gfxJs.includes('THREE3D.active') &&
    detailsJs.includes('mode3d') && oledJs.includes('THREE3D.active'));
  ok('3d upscale: ultra preset + supersampling budget + grade pass + sharper textures',
    three3dJs.includes("'ultra'") && three3dJs.includes('maxPixels') &&
    three3dJs.includes('renderScale') && three3dJs.includes('gradePass') &&
    three3dJs.includes('bumpMap') && three3dJs.includes('Math.min(16') &&
    three3dJs.includes("makeTex('ground:' + terrain, 2048") &&
    three3dJs.includes('shadow: 4096'));
  // ---- expanded villages (3.2.0) ----
  const WV = require('../shared/world.js'), DV = require('../shared/details.js');
  const inBuilding = (m, x, y) => m.buildings.some(b => Math.abs(x - b.x) < b.w / 2 && Math.abs(y - b.y) < b.h / 2);
  const starterIds = ['blue1', 'yellow1'] /* the red one is the full-scale map */, secondIds = ['map2', 'blue2', 'yellow2'];
  ok('expanded starter villages: r860 safe360, 18 buildings, in-bounds, stones outside',
    starterIds.every(id => { const m = WV.MAPS[id];
      return m.village.r === 860 && m.safe.r === 360 && m.buildings.length === 18 &&
        m.buildings.filter(b => b.type === 'house').length === 12 &&
        m.buildings.every(b => b.x - b.w / 2 >= 0 && b.x + b.w / 2 <= m.w && b.y - b.h / 2 >= 0 && b.y + b.h / 2 <= m.h) &&
        m.stones.every(st => Math.hypot(st.x - m.village.x, st.y - m.village.y) > m.village.r) &&
        Math.hypot(m.spawn.x - m.safe.x, m.spawn.y - m.safe.y) < m.safe.r && !inBuilding(m, m.spawn.x, m.spawn.y) &&
        m.gates.length === 2 && m.gates.every(g => !inBuilding(m, g.x, g.y)); }));
  ok('expanded second villages fit map: r705 safe295, 18 buildings, stones outside',
    secondIds.every(id => { const m = WV.MAPS[id];
      return m.village.r === 705 && m.safe.r === 295 && m.buildings.length === 18 &&
        m.buildings.every(b => b.x - b.w / 2 >= 0 && b.x + b.w / 2 <= m.w && b.y - b.h / 2 >= 0 && b.y + b.h / 2 <= m.h) &&
        m.stones.every(st => Math.hypot(st.x - m.village.x, st.y - m.village.y) > m.village.r) &&
        !inBuilding(m, m.spawn.x, m.spawn.y) && !inBuilding(m, m.portal.x, m.portal.y); }));
  ok('village NPCs reachable: none inside a building footprint',
    starterIds.concat(secondIds).every(id => { const m = WV.MAPS[id];
      return DV.npcsForMap(m).length >= 8 && DV.npcsForMap(m).every(n => !inBuilding(m, n.x, n.y)); }) &&
    // the full-scale red village has turned buildings: ask its real walls instead
    DV.npcsForMap(RED).length >= 8 && DV.npcsForMap(RED).every(n => { const at = WV.collide(RED, n.x, n.y, 20); return Math.hypot(at.x - n.x, at.y - n.y) < 1; }));
  ok('extra upscale: districts builder + wider avenues + 1.45/1.9 render scale',
    three3dJs.includes('buildVillageDistricts') && three3dJs.includes('ss: 1.45') &&
    three3dJs.includes('ss: 1.9') && three3dJs.includes('maxPixels: 10500000') &&
    gfxJs.includes('224') && gfxJs.includes('map.safe.r'));
  const pubNoAuth = await api('/api/admin/publish-update', { version: '3.4.0', notes: 'x' });
  ok('publish without login rejected', pubNoAuth.status === 401);
  const pubNonAdmin = await api('/api/admin/publish-update', { version: '3.4.0', notes: 'x' }, b.j.token);
  ok('publish by non-admin rejected', pubNonAdmin.status === 403);
  const pubBad = await api('/api/admin/publish-update', { version: 'banana', notes: 'x' }, a.j.token);
  const pubSame = await api('/api/admin/publish-update', { version: '3.3.0', notes: 'x' }, a.j.token);
  ok('publish invalid/not-higher version rejected', pubBad.status === 400 && pubSame.status === 400);
  const pub = await api('/api/admin/publish-update', { version: '3.4.0', notes: 'تحديث اختبار' }, a.j.token);
  ok('admin publishes update 3.4.0', pub.status === 200 && pub.j.update.version === '3.4.0');
  const updMsg = await B.waitFor(m => m.t === 'update' && m.version === '3.4.0');
  ok('connected players notified of update via WS', updMsg.notes === 'تحديث اختبار');
  const v1 = await api('/api/version');
  ok('version endpoint shows published update', v1.j.version === '3.4.0' && v1.j.notes === 'تحديث اختبار' && !!v1.j.publishedAt);
  const sw = await fetch(BASE + '/sw.js'); const swText = await sw.text();
  ok('service worker served with published version injected', sw.status === 200 &&
    swText.includes("three-kingdoms-' + VERSION") && swText.includes("'3.4.0'") && !swText.includes('__GAME_VERSION__'));
  const icon = await fetch(BASE + '/icon-192.png');
  const man = await (await fetch(BASE + '/manifest.webmanifest')).json();
  ok('PWA manifest + PNG icons served', icon.status === 200 && man.icons.some(i => i.sizes === '512x512'));
  // ---- forced update (minVersion) ----
  const updAcct = await api('/api/register', { user: 'updplayer', pass: 'pass123456' });
  const updChar = await api('/api/characters', { name: 'لاعب_التحديث', cls: 'warrior', gender: 'male' }, updAcct.j.token);
  const optClient = new Client();
  const optJoin = await optClient.connect(updAcct.j.token, updChar.j.character.id, '3.3.0');
  ok('optional update: client above floor (none) still enters', optJoin.t === 'joined' && v1.j.minVersion === null);
  optClient.ws.close(); await sleep(250);
  const pubMinBad = await api('/api/admin/publish-update', { version: '3.5.0', notes: 'x', minVersion: 'banana' }, a.j.token);
  const pubMinHigh = await api('/api/admin/publish-update', { version: '3.5.0', notes: 'x', minVersion: '3.6.0' }, a.j.token);
  ok('publish invalid minVersion rejected', pubMinBad.status === 400 && pubMinHigh.status === 400);
  const pubForced = await api('/api/admin/publish-update', { version: '3.5.0', notes: 'تحديث إجباري اختبار', minVersion: '3.4.0' }, a.j.token);
  ok('admin publishes forced update 3.5.0 min 3.4.0', pubForced.status === 200 && pubForced.j.update.minVersion === '3.4.0');
  const forcedMsg = await B.waitFor(m => m.t === 'update' && m.version === '3.5.0');
  ok('connected players notified of forced update + minVersion', forcedMsg.minVersion === '3.4.0');
  const vForced = await api('/api/version');
  ok('version endpoint shows minVersion', vForced.j.version === '3.5.0' && vForced.j.minVersion === '3.4.0');
  const oldClient = new Client();
  const oldJoin = await oldClient.connect(updAcct.j.token, updChar.j.character.id, '3.3.0');
  ok('old client below minVersion rejected with forceUpdate', oldJoin.t === 'forceUpdate' &&
    oldJoin.version === '3.5.0' && oldJoin.minVersion === '3.4.0' && oldJoin.notes === 'تحديث إجباري اختبار' &&
    !oldClient.msgs.some(m => m.t === 'joined'));
  const noVerClient = new Client();
  const noVerJoin = await noVerClient.connect(updAcct.j.token, updChar.j.character.id, 'banana');
  ok('client without valid version rejected when forced', noVerJoin.t === 'forceUpdate');
  const newClient = new Client();
  const newJoin = await newClient.connect(updAcct.j.token, updChar.j.character.id, '3.5.0');
  ok('updated client enters after forced update', newJoin.t === 'joined');
  newClient.ws.close(); await sleep(250);
  // details layer: NPCs, starter quests, titles, stats, clear errors
  const detAcct = await api('/api/register', { user: 'detailplayer', pass: 'pass123456' });
  const detChar = await api('/api/characters', { name: 'بطل_التفاصيل', cls: 'archer', gender: 'male' }, detAcct.j.token);
  const DC = new Client(); await DC.connect(detAcct.j.token, detChar.j.character.id, '3.5.0'); // at forced version published above (floor 3.4.0)
  const stDet = await DC.waitFor(m => m.t === 'state' && m.you.quest);
  ok('details: state has quest/title/lifetime/stats/serverTime',
    stDet.you.quest.current.id === 'talk_guide' && !!stDet.you.title &&
    !!stDet.you.lifetime && stDet.you.stats.atk > 0 && !!stDet.serverTime &&
    !!stDet.players[0].title && 'weaponRarity' in stDet.players[0]);
  const detGold0 = stDet.you.gold;
  DC.send({ t: 'npcTalk', npc: 'guide' });
  const questDone = await DC.waitFor(m => m.t === 'event' && /أكملت مهمة/.test(m.text || ''));
  await sleep(350);
  ok('details: talking to guide completes quest 1 + reward + advances',
    !!questDone && DC.lastState().you.quest.current.id === 'kill_5' && DC.lastState().you.gold > detGold0);
  DC.send({ t: 'npcTalk', npc: 'fisher' });
  const npcFar = await DC.waitFor(m => m.t === 'event' && /اقترب من الشخصية/.test(m.text || ''));
  ok('details: npcTalk from far rejected with clear message', !!npcFar);
  DC.send({ t: 'mount', kind: 'horse' });
  ok('details: mount without horse clear error',
    !!(await DC.waitFor(m => /لا حصان عندك/.test(m.text || ''))));
  const detJs = await fetch(BASE + '/details.js');
  const detShared = await fetch(BASE + '/shared/details.js');
  const detCss = await fetch(BASE + '/details.css');
  ok('details: client+shared+css assets served',
    detJs.status === 200 && detShared.status === 200 && detCss.status === 200);
  const homeDet = await (await fetch(BASE + '/')).text();
  ok('details: index loads details, no duplicate adminWarStart',
    homeDet.includes('details.js') && homeDet.includes('details.css') &&
    (homeDet.match(/id="adminWarStart"/g) || []).length === 1);
  DC.ws.close(); await sleep(250);
  // persistence across restart
  const goldBefore = A.lastState().you.gold;
  A.ws.close(); B.ws.close(); C.ws.close(); D.ws.close(); Object.values(classClients).forEach(c => c.ws.close()); server.kill(); await sleep(600);
  // a save from before the map was redrawn: positions belong to the old, smaller map
  const oldSave = JSON.parse(fs.readFileSync(dbFile, 'utf8')); delete oldSave.mapRev;
  const moved = oldSave.characters[ca.j.character.id], blueOld = oldSave.characters[cc.j.character.id];
  Object.assign(moved, { map: 'map1', x: 1300, y: 1420 }); Object.assign(blueOld, { map: 'blue1', x: 1200, y: 1500 });
  fs.writeFileSync(dbFile, JSON.stringify(oldSave));
  startServer(); await sleep(700);
  const relogin = await api('/api/login', { user: 'admin1', pass: 'pass123456' });
  const chars = await api('/api/characters', null, relogin.j.token);
  ok('account+character persist after restart', chars.j.characters.length === 1 && chars.j.characters[0].name === 'محارب_الاختبار');
  const reloginBlue = await api('/api/login', { user: 'blueplayer', pass: 'pass123456' });
  const charsBlue = await api('/api/characters', null, reloginBlue.j.token);
  ok('blue character+kingdom persist after restart', charsBlue.j.characters.length === 1 && charsBlue.j.characters[0].kingdom === 'blue');
  const vAfter = await api('/api/version');
  ok('published update + minVersion persist after restart', vAfter.j.version === '3.5.0' && vAfter.j.minVersion === '3.4.0');
  const pubClear = await api('/api/admin/publish-update', { version: '3.6.0', notes: 'إلغاء الإجبار', minVersion: '0.0.0' }, relogin.j.token);
  const vClear = await api('/api/version');
  ok('admin can clear forced floor with minVersion 0.0.0', pubClear.status === 200 && vClear.j.minVersion === null);
  const movedIn = new Client(), blueIn = new Client();
  await movedIn.connect(relogin.j.token, chars.j.characters[0].id, GAME_VERSION); await blueIn.connect(reloginBlue.j.token, charsBlue.j.characters[0].id, GAME_VERSION);
  const wokeUp = (await movedIn.waitFor(m => m.t === 'state')).you, stayed = (await blueIn.waitFor(m => m.t === 'state')).you;
  ok('old saves wake up at the new red village, other maps keep their place', wokeUp.map === 'map1' && wokeUp.x === PLAZA.x && wokeUp.y === PLAZA.y &&
    stayed.map === 'blue1' && stayed.x === 1200 && stayed.y === 1500);
  movedIn.ws.close(); blueIn.ws.close(); await sleep(250);
  const A2 = new Client(); await A2.connect(relogin.j.token, chars.j.characters[0].id);
  const stEconAfter = await A2.waitFor(m => m.t === 'state' && m.economyStats);
  ok('attributes persist after restart', stEconAfter.you.attrs.vit === 2 && stEconAfter.you.attrSpent === 2);
  ok('economy settings+stats persist after restart',
    stEconAfter.settings.goldRate === 1.5 && stEconAfter.settings.marketTaxPct === 10 &&
    stEconAfter.economyStats.taxBurned >= 6 && stEconAfter.you.warehouseCapacity === 40);
  A2.ws.close(); await sleep(250);
  const backupDir = path.join(path.dirname(dbFile), 'backups');
  ok('db backup created', fs.existsSync(backupDir) && fs.readdirSync(backupDir).some(f => f.startsWith('db-')));
  // ---- independent admin account (owner username/password) ----
  const admStatus0 = await api('/api/admin/status');
  ok('admin status: not configured before setup', admStatus0.j.configured === false && admStatus0.j.setupRequired === true);
  const setupNoCode = await api('/api/admin/setup', { user: 'owneradmin', pass: 'ownerpass12345' });
  const setupWrongCode = await api('/api/admin/setup', { user: 'owneradmin', pass: 'ownerpass12345', setupCode: 'wrong-code' });
  ok('admin setup without/with wrong setup code rejected', setupNoCode.status === 403 && setupWrongCode.status === 403);
  const setupWeak = await api('/api/admin/setup', { user: 'owneradmin', pass: 'short', setupCode: 'smoke-setup-code' });
  ok('admin setup weak password (<12) rejected', setupWeak.status === 400);
  // migration path: logged in as legacy first-account admin, no setup code needed
  const setup = await api('/api/admin/setup', { user: 'owneradmin', pass: 'ownerpass12345' }, relogin.j.token);
  ok('admin account created via legacy-admin migration', setup.status === 200 && !!setup.j.adminToken);
  const admStatus1 = await api('/api/admin/status', null, null, setup.j.adminToken);
  ok('admin status configured + session valid', admStatus1.j.configured === true && admStatus1.j.authed === true);
  const setupAgain = await api('/api/admin/setup', { user: 'otheradmin', pass: 'ownerpass12345', setupCode: 'smoke-setup-code' });
  ok('second admin setup rejected', setupAgain.status === 409);
  const legacyPub = await api('/api/admin/publish-update', { version: '3.6.0', notes: 'x' }, relogin.j.token);
  ok('legacy first-account admin can no longer publish', legacyPub.status === 403);
  const relogin2 = await api('/api/login', { user: 'admin1', pass: 'pass123456' });
  ok('player login no longer carries admin', relogin2.j.admin === false);
  const lateAcct = await api('/api/register', { user: 'lateplayer', pass: 'pass123456' });
  ok('new player register is never admin after setup', lateAcct.j.admin === false);
  const nameTaken = await api('/api/register', { user: 'owneradmin', pass: 'pass123456' });
  ok('player cannot register the admin username', nameTaken.status === 409);
  const admLoginWrong = await api('/api/admin/login', { user: 'owneradmin', pass: 'wrongpass12345' });
  const admLogin = await api('/api/admin/login', { user: 'owneradmin', pass: 'ownerpass12345' });
  ok('admin login wrong rejected, correct accepted', admLoginWrong.status === 401 && admLogin.status === 200 && !!admLogin.j.adminToken);
  const admPub = await api('/api/admin/publish-update', { version: '3.7.0', notes: 'نشر بحساب المدير' }, null, admLogin.j.adminToken);
  ok('publish with admin account session only', admPub.status === 200 && admPub.j.update.version === '3.7.0');
  const homeAdm = await (await fetch(BASE + '/')).text();
  ok('admin tool UI served (setup/login/change-password)',
    homeAdm.includes('id="adminTool"') && homeAdm.includes('id="adminSetupBtn"') &&
    homeAdm.includes('id="adminLoginBtn"') && homeAdm.includes('id="adminChangePassBtn"'));
  // in-game panel requires the admin session
  const waitUntil = async (fn, ms = 6000) => { const t0 = Date.now();
    while (Date.now() - t0 < ms) { if (fn()) return true; await sleep(150); } return false; };
  const A3 = new Client();
  const joinNoAdm = await A3.connect(relogin2.j.token, chars.j.characters[0].id);
  ok('join without admin session: not admin', joinNoAdm.admin === false);
  await waitUntil(() => A3.lastState());
  A3.send({ t: 'admin', action: 'settings', goldRate: 3 }); await sleep(400);
  ok('admin panel action blocked without admin session', A3.lastState().settings.goldRate === 1.5);
  A3.send({ t: 'adminAuth', adminToken: 'bogus-token' });
  ok('bogus adminAuth rejected', await waitUntil(() =>
    A3.msgs.some(m => m.t === 'adminAuth' && m.ok === false)));
  A3.send({ t: 'adminAuth', adminToken: admLogin.j.adminToken });
  ok('adminAuth unlocks panel', await waitUntil(() =>
    A3.msgs.some(m => m.t === 'adminAuth' && m.ok === true && m.admin === true)));
  A3.send({ t: 'admin', action: 'settings', goldRate: 1.6 }); await sleep(400);
  ok('admin panel action works with admin session', A3.lastState().settings.goldRate === 1.6);
  A3.send({ t: 'admin', action: 'settings', goldRate: 1.5 }); await sleep(300);
  A3.send({ t: 'adminLogout' }); await sleep(300);
  A3.send({ t: 'admin', action: 'settings', goldRate: 3 }); await sleep(400);
  ok('admin logout locks panel again', A3.lastState().settings.goldRate === 1.5);
  A3.ws.close(); await sleep(250);
  const admLoginFresh = await api('/api/admin/login', { user: 'owneradmin', pass: 'ownerpass12345' });
  const A4 = new Client();
  const joinAdm = await A4.connect(relogin2.j.token, chars.j.characters[0].id, GAME_VERSION, admLoginFresh.j.adminToken);
  ok('join with admin session: admin panel unlocked', joinAdm.admin === true);
  A4.ws.close(); await sleep(250);
  // change password: sessions invalidated, old password dead
  const chWrong = await api('/api/admin/change-password',
    { currentPass: 'wrongpass12345', newPass: 'newownerpass123' }, null, admLoginFresh.j.adminToken);
  const chWeak = await api('/api/admin/change-password',
    { currentPass: 'ownerpass12345', newPass: 'short' }, null, admLoginFresh.j.adminToken);
  const chOk = await api('/api/admin/change-password',
    { currentPass: 'ownerpass12345', newPass: 'newownerpass123' }, null, admLoginFresh.j.adminToken);
  ok('admin change-password checks current + strength', chWrong.status === 401 && chWeak.status === 400 && chOk.status === 200 && !!chOk.j.adminToken);
  const oldTokPub = await api('/api/admin/publish-update', { version: '3.6.0', notes: 'x' }, null, admLoginFresh.j.adminToken);
  ok('old admin session invalid after password change', oldTokPub.status === 403);
  const loginOldPw = await api('/api/admin/login', { user: 'owneradmin', pass: 'ownerpass12345' });
  const loginNewPw = await api('/api/admin/login', { user: 'owneradmin', pass: 'newownerpass123' });
  ok('admin login: old password dead, new works', loginOldPw.status === 401 && loginNewPw.status === 200);
  for (let i = 0; i < 5; i++) await api('/api/admin/login', { user: 'owneradmin', pass: 'wrongpass12345' });
  const admLocked = await api('/api/admin/login', { user: 'owneradmin', pass: 'newownerpass123' });
  ok('admin login lockout after 5 failures', admLocked.status === 429);
  // admin account persists across restart; legacy stays closed
  server.kill(); await sleep(500); startServer(); await sleep(700);
  const admStatus2 = await api('/api/admin/status');
  const admLogin2 = await api('/api/admin/login', { user: 'owneradmin', pass: 'newownerpass123' });
  const firstAfter = await api('/api/login', { user: 'admin1', pass: 'pass123456' });
  ok('admin account persists after restart, legacy admin stays revoked',
    admStatus2.j.configured === true && admLogin2.status === 200 && firstAfter.j.admin === false);
  // ---- admin character management panel ----
  const admTok = admLogin2.j.adminToken;
  const acNoAuth = await api('/api/admin/characters');
  const acPlayerAuth = await api('/api/admin/characters', null, firstAfter.j.token);
  ok('admin characters: no-auth and player-token rejected',
    acNoAuth.status === 401 && acPlayerAuth.status === 401);
  const acCatalog = await api('/api/admin/catalog', null, null, admTok);
  ok('admin catalog: item templates/rarities/maps',
    acCatalog.status === 200 && acCatalog.j.catalog.templates.some(t => t.id === 'weapon') &&
    acCatalog.j.catalog.templates.some(t => t.id === 'fish:spirit') &&
    acCatalog.j.catalog.rarities.length === 5 && acCatalog.j.catalog.maps.length === 10);
  const acList = await api('/api/admin/characters?q=' + encodeURIComponent('محارب_الاختبار'), null, null, admTok);
  const acFiltered = await api('/api/admin/characters?class=mage&kingdom=blue', null, null, admTok);
  ok('admin characters list + search/filter',
    acList.status === 200 && acList.j.total === 1 && acList.j.characters[0].account === 'admin1' &&
    acFiltered.j.characters.every(c => c.class === 'mage' && c.kingdom === 'blue'));
  const acId = acList.j.characters[0].id;
  const acDetail0 = await api('/api/admin/characters/' + acId, null, null, admTok);
  ok('admin character detail with inventory/equipment/stats',
    acDetail0.status === 200 && Array.isArray(acDetail0.j.character.inventory) &&
    !!acDetail0.j.character.equipment && acDetail0.j.character.stats.maxHp > 0);
  const acBadLevel = await api('/api/admin/characters/' + acId + '/update', { level: 99 }, null, null, admTok);
  const acBadAttrs = await api('/api/admin/characters/' + acId + '/update',
    { level: 5, attrs: { vit: 99, str: 0, int: 0, agi: 0 } }, null, null, admTok);
  const acBadTalent = await api('/api/admin/characters/' + acId + '/update',
    { level: 10, talents: { w_atk5: 1 } }, null, null, admTok);
  ok('admin update bounds: level/attrs/talent-prereq rejected',
    acBadLevel.status === 400 && acBadAttrs.status === 400 && acBadTalent.status === 400);
  const acGold0 = acDetail0.j.character.gold;
  const acBigGold = await api('/api/admin/characters/' + acId + '/update',
    { gold: acGold0 + 200000 }, null, null, admTok);
  ok('admin big gold edit needs confirmation', acBigGold.status === 409 && acBigGold.j.needsConfirm === true);
  const acUpdate = await api('/api/admin/characters/' + acId + '/update',
    { level: 12, xp: 100, gold: acGold0 + 5000, attrs: { vit: 10, str: 12, int: 2, agi: 4 },
      talents: { w_atk1: 3, w_atk2: 2, w_def1: 3 }, map: 'blue1', hp: 500, mp: 100, hunger: 90,
      confirm: true }, // level drop from 35 is a big edit, confirmation required
    null, null, admTok);
  ok('admin update level/xp/gold/attrs/talents/map/hp applied',
    acUpdate.status === 200 && acUpdate.j.character.level === 12 &&
    acUpdate.j.character.gold === acGold0 + 5000 && acUpdate.j.character.attrs.str === 12 &&
    acUpdate.j.character.talents.w_atk2 === 2 && acUpdate.j.character.map === 'blue1' &&
    acUpdate.j.character.hp === 500);
  const acItemNoConfirm = await api('/api/admin/characters/' + acId + '/items',
    { template: 'weapon', rarity: 'legendary', plus: 9, itemLevel: 20 }, null, null, admTok);
  const acItem = await api('/api/admin/characters/' + acId + '/items',
    { template: 'weapon', rarity: 'legendary', plus: 9, itemLevel: 20, confirm: true }, null, null, admTok);
  const acWeapon = acItem.j.added && acItem.j.added[0];
  ok('admin add legendary +9 weapon (confirm required first)',
    acItemNoConfirm.status === 409 && acItem.status === 200 && acWeapon.rarity === 'legendary' &&
    acWeapon.plus === 9 && acWeapon.atk > 100 &&
    acItem.j.character.inventory.some(i => i.id === acWeapon.id));
  const acPotions = await api('/api/admin/characters/' + acId + '/items',
    { template: 'potion_hp_l', qty: 7 }, null, null, admTok);
  ok('admin add stackable items with qty', acPotions.status === 200 &&
    acPotions.j.character.inventory.some(i => i.kind === 'potion_hp_l' && (i.qty || 1) >= 7));
  const acEquip = await api('/api/admin/characters/' + acId + '/equip',
    { itemId: acWeapon.id }, null, null, admTok);
  const acUnequip = await api('/api/admin/characters/' + acId + '/unequip',
    { slot: 'weapon' }, null, null, admTok);
  ok('admin equip then unequip gear',
    acEquip.status === 200 && acEquip.j.character.equipment.weapon.id === acWeapon.id &&
    acUnequip.status === 200 && !acUnequip.j.character.equipment.weapon &&
    acUnequip.j.character.inventory.some(i => i.id === acWeapon.id));
  const acDelNoConfirm = await api('/api/admin/characters/' + acId + '/items/delete',
    { where: 'inventory', itemId: acWeapon.id }, null, null, admTok);
  const acDel = await api('/api/admin/characters/' + acId + '/items/delete',
    { where: 'inventory', itemId: acWeapon.id, confirm: true }, null, null, admTok);
  ok('admin delete item requires confirm, then removes',
    acDelNoConfirm.status === 409 && acDel.status === 200 &&
    !acDel.j.character.inventory.some(i => i.id === acWeapon.id));
  // mute + ban enforcement on a live player
  const victimAcct = await api('/api/register', { user: 'victimplayer', pass: 'pass123456' });
  const victimChar = await api('/api/characters',
    { name: 'ضحية_الإدارة', cls: 'warrior', gender: 'male' }, victimAcct.j.token);
  const listenerAcct = await api('/api/register', { user: 'listenerplayer', pass: 'pass123456' });
  const listenerChar = await api('/api/characters',
    { name: 'مستمع_الإدارة', cls: 'mage', gender: 'female' }, listenerAcct.j.token);
  const V = new Client(), L = new Client();
  await V.connect(victimAcct.j.token, victimChar.j.character.id);
  await L.connect(listenerAcct.j.token, listenerChar.j.character.id);
  await V.waitFor(m => m.t === 'state'); await L.waitFor(m => m.t === 'state');
  const acMute = await api('/api/admin/characters/' + victimChar.j.character.id + '/update',
    { muteMinutes: 5 }, null, null, admTok);
  V.send({ t: 'chat', channel: 'global', text: 'رسالة مكتومة لا تصل' }); await sleep(600);
  ok('admin mute blocks chat (listener hears nothing, victim told)',
    acMute.status === 200 && !L.msgs.some(m => m.t === 'chat' && m.text === 'رسالة مكتومة لا تصل') &&
    V.msgs.some(m => /مكتوم/.test(m.text || '')));
  await api('/api/admin/characters/' + victimChar.j.character.id + '/update',
    { muteMinutes: 0 }, null, null, admTok);
  V.send({ t: 'chat', channel: 'global', text: 'رسالة بعد رفع الكتم' });
  ok('admin unmute restores chat',
    !!(await L.waitFor(m => m.t === 'chat' && m.text === 'رسالة بعد رفع الكتم')));
  const vClosed = new Promise(r => { V.ws.onclose = () => r(true); setTimeout(() => r(false), 4000); });
  const acBan = await api('/api/admin/characters/' + victimChar.j.character.id + '/update',
    { banMinutes: 5 }, null, null, admTok);
  ok('admin ban disconnects online player', acBan.status === 200 && (await vClosed) === true);
  const bannedJoinMsg = await new Promise(res => {
    const raw = new WebSocket('ws://127.0.0.1:' + PORT);
    const to = setTimeout(() => res(null), 4000);
    raw.onopen = () => raw.send(JSON.stringify({ t: 'join', token: victimAcct.j.token,
      charId: victimChar.j.character.id, clientVersion: GAME_VERSION }));
    raw.onmessage = ev => { clearTimeout(to); try { raw.close(); } catch (e) {} res(JSON.parse(ev.data)); };
    raw.onerror = () => { clearTimeout(to); res(null); };
  });
  ok('banned character cannot join', !!bannedJoinMsg && bannedJoinMsg.t === 'error' &&
    /محظورة/.test(bannedJoinMsg.text || ''));
  await api('/api/admin/characters/' + victimChar.j.character.id + '/update',
    { banMinutes: 0 }, null, null, admTok);
  const V2 = new Client();
  const rejoin = await V2.connect(victimAcct.j.token, victimChar.j.character.id);
  ok('admin unban lets character join again', rejoin.t === 'joined');
  V2.ws.close(); L.ws.close(); await sleep(250);
  const acAudit = await api('/api/admin/audit?limit=50', null, null, admTok);
  const auditActions = acAudit.j.audit.map(a => a.action);
  ok('admin audit log records who/when/what for edits',
    acAudit.status === 200 &&
    acAudit.j.audit.filter(a => a.action.startsWith('character_'))
      .every(a => a.admin === 'owneradmin' && !!a.at && !!a.charName) &&
    ['character_update', 'character_item_add', 'character_item_delete',
     'character_equip', 'character_unequip'].every(x => auditActions.includes(x)));
  const homeAc = await (await fetch(BASE + '/')).text();
  ok('admin character panel UI served',
    homeAc.includes('id="adminChars"') && homeAc.includes('id="acSearch"') &&
    homeAc.includes('id="acSave"') && homeAc.includes('id="acAddItem"') &&
    homeAc.includes('id="acAudit"'));
  server.kill(); await sleep(500); startServer({ TOKEN_TTL_MS: 800 }); await sleep(700);
  const shortLogin = await api('/api/login', { user: 'admin1', pass: 'pass123456' });
  const admLogin3 = await api('/api/admin/login', { user: 'owneradmin', pass: 'newownerpass123' });
  const acPersist = await api('/api/admin/characters?q=' + encodeURIComponent('محارب_الاختبار'),
    null, null, admLogin3.j.adminToken);
  const acAuditPersist = await api('/api/admin/audit?limit=5', null, null, admLogin3.j.adminToken);
  ok('admin character edits + audit persist after restart',
    acPersist.j.characters[0].level === 12 && acPersist.j.characters[0].map === 'blue1' &&
    acAuditPersist.j.audit.length > 0);
  await sleep(1000);
  const expired = await api('/api/characters', null, shortLogin.j.token);
  ok('session token expires', expired.status === 401);
  console.log('gold before restart:', goldBefore);
  server.kill(); try { fs.unlinkSync(dbFile); } catch (e) {}
  // admin-account CLI on its own db file (server stopped)
  const cliDb = path.join(os.tmpdir(), 'rk-cli-' + Date.now() + '.json');
  const cliEnv = Object.assign({}, process.env, { DB_FILE: cliDb, SERVER_URL: 'http://127.0.0.1:18097', ADMIN_PASS: 'clipassword123' });
  const cliTool = path.join(__dirname, '..', 'tools', 'admin-account.js');
  execFileSync('node', [cliTool, 'create', 'cliowner'], { env: cliEnv });
  const cliStatus = execFileSync('node', [cliTool, 'status'], { env: cliEnv }).toString();
  const cliDbJson = JSON.parse(fs.readFileSync(cliDb, 'utf8'));
  ok('admin CLI creates account (hashed, status shows it)',
    cliStatus.includes('cliowner') && cliDbJson.adminAccount.user === 'cliowner' &&
    cliDbJson.adminAccount.hash !== 'clipassword123' && cliDbJson.adminAccount.scrypt.N === 131072);
  try { fs.unlinkSync(cliDb); } catch (e) {}
  console.log(failures ? failures + ' FAILURES' : 'ALL PASS');
  process.exit(failures ? 1 : 0);
})().catch(e => { console.error('ERROR', e); if (server) server.kill(); process.exit(1); });
