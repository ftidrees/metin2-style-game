// Red Kingdom MMORPG server: HTTP API + WebSocket (no external deps).
// Run: node server/server.js   (PORT env, default 8080; host on LAN for cross-play)
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const WORLD = require('../shared/world.js');
const DETAILS = require('../shared/details.js');
const { GAME_VERSION, GAME_UPDATE_NOTES } = require('../shared/version.js');
const PORT = process.env.PORT || 8080;
const ROOT = path.join(__dirname, '..');
const DB_FILE = process.env.DB_FILE || path.join(ROOT, 'data', 'db.json');
fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
let db = { accounts: {}, adminAccount: null, adminAudit: [], characters: {}, settings: { hunger: true, xpRate: 1, dropRate: 1, goldRate: 1,
    marketTaxPct: WORLD.ECONOMY.marketTaxPct, marketListingFeePct: WORLD.ECONOMY.marketListingFeePct },
  market: [], economy: { minted: 0, burned: 0, taxBurned: 0, feesBurned: 0, bySource: {}, bySink: {}, startedAt: new Date().toISOString() },
  update: { version: GAME_VERSION, notes: GAME_UPDATE_NOTES, publishedAt: null } };
try { const loaded = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
  db = Object.assign(db, loaded);
  db.settings = Object.assign({ hunger: true, xpRate: 1, dropRate: 1, goldRate: 1,
    marketTaxPct: WORLD.ECONOMY.marketTaxPct, marketListingFeePct: WORLD.ECONOMY.marketListingFeePct }, loaded.settings || {});
  if (!Array.isArray(db.market)) db.market = [];
  db.economy = Object.assign({ minted: 0, burned: 0, taxBurned: 0, feesBurned: 0, bySource: {}, bySink: {}, startedAt: new Date().toISOString() }, loaded.economy || {});
  if (!db.economy.bySource) db.economy.bySource = {}; if (!db.economy.bySink) db.economy.bySink = {};
  if (!Array.isArray(db.adminAudit)) db.adminAudit = [];
} catch (e) {}
// A redrawn map has new coordinates: characters saved on the old drawing wake up at its village.
db.mapRev = db.mapRev || {};
for (const m of Object.values(WORLD.MAPS)) if (m.rev && (db.mapRev[m.id] || 1) < m.rev) {
  for (const c of Object.values(db.characters)) if (c.map === m.id) { c.x = m.spawn.x; c.y = m.spawn.y; }
  db.mapRev[m.id] = m.rev; }
let saveTimer = null, lastBackupAt = 0;
function backupDb(force) { const now = Date.now();
  if (!force && now - lastBackupAt < 10 * 60 * 1000) return; lastBackupAt = now;
  try { if (!fs.existsSync(DB_FILE)) return;
    const dir = path.join(path.dirname(DB_FILE), 'backups'); fs.mkdirSync(dir, { recursive: true });
    const stamp = new Date(now).toISOString().replace(/[:.]/g, '-');
    fs.copyFileSync(DB_FILE, path.join(dir, 'db-' + stamp + '.json'));
    const files = fs.readdirSync(dir).filter(f => f.startsWith('db-')).sort();
    while (files.length > 10) fs.unlinkSync(path.join(dir, files.shift()));
  } catch (e) { console.error('backup failed', e.message); } }
function saveNow() { clearTimeout(saveTimer);
  const tmp = DB_FILE + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(db, null, 1), { mode: 0o600 });
  fs.renameSync(tmp, DB_FILE); backupDb(false); } // atomic: crash mid-write cannot corrupt db
function save() { clearTimeout(saveTimer); saveTimer = setTimeout(saveNow, 300); }
backupDb(true); setInterval(() => backupDb(true), 60 * 60 * 1000);
const TOKEN_TTL_MS = +(process.env.TOKEN_TTL_MS || 7 * 24 * 3600 * 1000);
const tokens = new Map(); // token -> {user, exp}
const uid = () => crypto.randomBytes(8).toString('hex');
function issueToken(user) { const token = crypto.randomBytes(24).toString('hex');
  tokens.set(token, { user, exp: Date.now() + TOKEN_TTL_MS }); return token; }
function tokenUser(token) { const t = token && tokens.get(token); if (!t) return null;
  if (Date.now() > t.exp) { tokens.delete(token); return null; } return t.user; }
const SCRYPT = { N: 65536, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };
const hashPw = (pw, salt, params) => crypto.scryptSync(pw, salt, 32, params || SCRYPT).toString('hex');
function verifyPw(pw, acc) { try { const got = Buffer.from(hashPw(pw, acc.salt, acc.scrypt && Object.assign({ maxmem: 256 * 1024 * 1024 }, acc.scrypt)), 'hex');
  const want = Buffer.from(acc.hash, 'hex');
  return got.length === want.length && crypto.timingSafeEqual(got, want); } catch (e) { return false; } }
const loginFails = new Map(); // user|ip -> {count, lockUntil}
const LOGIN_LOCK_MS = +(process.env.LOGIN_LOCK_MS || 60 * 1000);
function clientIp(req) { return (req.socket && req.socket.remoteAddress) || 'unknown'; }
// ---------- independent server-admin account (separate from player accounts) ----------
// The owner creates their own admin username/password in the admin tool on first
// setup (setup code printed in the server console, or while logged in as the
// legacy first-account admin). Once it exists, player accounts can never be
// admin: the first-account rule is closed and legacy flags are revoked.
const ADMIN_SCRYPT = { N: 131072, r: 8, p: 1, maxmem: 256 * 1024 * 1024 }; // stronger than players
const ADMIN_TOKEN_TTL_MS = +(process.env.ADMIN_TOKEN_TTL_MS || 12 * 3600 * 1000);
const ADMIN_LOCK_MS = +(process.env.ADMIN_LOGIN_LOCK_MS || 5 * 60 * 1000);
const adminTokens = new Map(); // admin token -> {user, exp}
const adminConfigured = () => !!(db.adminAccount && db.adminAccount.user && db.adminAccount.hash);
function legacyAdmin(user) { return !adminConfigured() && !!(user && db.accounts[user] && db.accounts[user].admin); }
function revokePlayerAdmins() { let changed = false;
  for (const acc of Object.values(db.accounts)) if (acc.admin) { acc.admin = false; changed = true; }
  return changed; }
function createAdminAccount(user, pass) { const salt = crypto.randomBytes(16).toString('hex');
  db.adminAccount = { user, salt, hash: hashPw(pass, salt, ADMIN_SCRYPT),
    scrypt: { N: ADMIN_SCRYPT.N, r: ADMIN_SCRYPT.r, p: ADMIN_SCRYPT.p },
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
  revokePlayerAdmins(); saveNow(); }
function issueAdminToken() { const token = crypto.randomBytes(32).toString('hex');
  adminTokens.set(token, { user: db.adminAccount.user, exp: Date.now() + ADMIN_TOKEN_TTL_MS }); return token; }
function adminTokenValid(token) { const t = token && adminTokens.get(token); if (!t) return false;
  if (Date.now() > t.exp || !adminConfigured() || t.user !== db.adminAccount.user) { adminTokens.delete(token); return false; }
  return true; }
let adminSetupCodeHash = null; // in-memory only; printed once in the server console
function setupCodeOk(code) { if (!adminSetupCodeHash || !code) return false;
  const got = crypto.createHash('sha256').update(String(code)).digest();
  return crypto.timingSafeEqual(got, adminSetupCodeHash); }
function lockCheck(key) { const rec = loginFails.get(key);
  return !!(rec && rec.lockUntil > Date.now()); }
function lockFail(key, lockMs) { const rec = loginFails.get(key) || { count: 0, lockUntil: 0 }; rec.count++;
  if (rec.count >= 5) { rec.lockUntil = Date.now() + lockMs; rec.count = 0; }
  loginFails.set(key, rec); }
if (adminConfigured()) { if (revokePlayerAdmins()) saveNow(); } // close legacy rule on upgrade
else if (process.env.ADMIN_USERNAME && process.env.ADMIN_PASSWORD) {
  if (process.env.ADMIN_USERNAME.length >= 3 && process.env.ADMIN_USERNAME.length <= 24 &&
      process.env.ADMIN_PASSWORD.length >= 12) {
    createAdminAccount(process.env.ADMIN_USERNAME, process.env.ADMIN_PASSWORD);
    console.log('Admin account created from ADMIN_USERNAME/ADMIN_PASSWORD env.');
  } else console.error('ADMIN_USERNAME (3-24) / ADMIN_PASSWORD (12+) env invalid; admin account not created.');
} else {
  const code = process.env.ADMIN_SETUP_CODE ||
    crypto.randomBytes(9).toString('base64url').replace(/[-_]/g, 'x');
  adminSetupCodeHash = crypto.createHash('sha256').update(code).digest();
  console.log('🛠️  No admin account yet. Open the game -> admin tool -> create your admin username/password.');
  if (!process.env.ADMIN_SETUP_CODE) console.log('    First-setup code (server console only): ' + code);
  console.log('    Migration: or log in as the current first-account admin and create it from the tool without the code.');
}
const rnd = (a, b) => a + Math.random() * (b - a);
const irnd = (a, b) => Math.floor(rnd(a, b + 1));
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
function pickWeighted(list) { let t = list.reduce((s, i) => s + i.weight, 0), r = Math.random() * t; for (const i of list) { if ((r -= i.weight) <= 0) return i; } return list[0]; }
// ---------- economy (server-authoritative; every gold change goes through here) ----------
const clampNum = (v, lo, hi, fallback) => { const n = Number(v); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : fallback; };
function econDay(c) { const day = new Date().toISOString().slice(0, 10);
  if (c.econDay !== day) { c.econDay = day; c.econMintedToday = 0; } return day; }
function normalizeItem(item) { if (!item || typeof item !== 'object') return item;
  item.qty = Math.max(1, Math.min(WORLD.ECONOMY.stackCap, Math.floor(+item.qty || 1)));
  if (item.kind === 'weapon' || item.kind === 'armor') {
    item.maxDurability = Math.max(1, Math.floor(+item.maxDurability || 100));
    item.durability = Math.max(0, Math.min(item.maxDurability, item.durability == null ? item.maxDurability : Math.floor(+item.durability || 0)));
    item.plus = Math.max(0, Math.min(9, Math.floor(+item.plus || 0)));
  }
  item.price = WORLD.canonicalItemValue(item); // never trust a stored/client price
  return item; }
function normalizeCharacterEconomy(c) { econDay(c);
  c.gold = Math.max(0, Math.min(WORLD.ECONOMY.goldCap, Math.floor(+c.gold || 0)));
  c.inventory = Array.isArray(c.inventory) ? c.inventory.map(normalizeItem) : [];
  c.warehouse = Array.isArray(c.warehouse) ? c.warehouse.map(normalizeItem) : [];
  c.warehouseCapacity = Math.max(WORLD.ECONOMY.warehouseBaseSlots,
    Math.min(WORLD.ECONOMY.warehouseMaxSlots, Math.floor(+c.warehouseCapacity || WORLD.ECONOMY.warehouseBaseSlots)));
  if (c.equipment) { if (c.equipment.weapon) normalizeItem(c.equipment.weapon); if (c.equipment.armor) normalizeItem(c.equipment.armor); }
  return c; }
function faucetMult(c) { econDay(c);
  const cap = WORLD.ECONOMY.dailyFaucetSoftCapBase + Math.max(1, c.level || 1) * WORLD.ECONOMY.dailyFaucetSoftCapPerLevel;
  if ((c.econMintedToday || 0) <= cap) return 1;
  const over = (c.econMintedToday - cap) / cap;
  return Math.max(WORLD.ECONOMY.dailyFaucetFloorMult, 1 / (1 + over)); }
function mintGold(c, amount, source, opts = {}) { normalizeCharacterEconomy(c);
  let amt = Math.max(0, Math.floor(+amount || 0));
  if (opts.faucet) amt = Math.floor(amt * faucetMult(c));
  amt = Math.min(amt, Math.max(0, WORLD.ECONOMY.goldCap - c.gold));
  if (amt <= 0) return 0;
  c.gold += amt; if (opts.faucet) c.econMintedToday = (c.econMintedToday || 0) + amt;
  db.economy.minted += amt; db.economy.bySource[source] = (db.economy.bySource[source] || 0) + amt;
  save(); return amt; }
function burnGold(c, amount, sink) { normalizeCharacterEconomy(c);
  const amt = Math.max(0, Math.ceil(+amount || 0));
  if (amt === 0) return true;
  if (c.gold < amt) return false;
  c.gold -= amt; db.economy.burned += amt; db.economy.bySink[sink] = (db.economy.bySink[sink] || 0) + amt;
  if (sink === 'market_tax') db.economy.taxBurned += amt;
  if (sink === 'market_listing_fee') db.economy.feesBurned += amt;
  save(); return true; }
function transferGold(from, to, price, tax) { normalizeCharacterEconomy(from); normalizeCharacterEconomy(to);
  const amt = Math.max(0, Math.floor(+price || 0)), burnedTax = Math.max(0, Math.min(amt, Math.floor(+tax || 0)));
  if (from.gold < amt) return false;
  from.gold -= amt;
  const net = amt - burnedTax, credited = Math.min(net, Math.max(0, WORLD.ECONOMY.goldCap - to.gold));
  to.gold += credited;
  recordBurned(burnedTax + (net - credited), 'market_tax'); // tax + any seller-cap overflow leaves circulation
  save(); return true; }
function recordBurned(amount, sink) { const amt = Math.max(0, Math.floor(+amount || 0)); if (!amt) return;
  db.economy.burned += amt; db.economy.bySink[sink] = (db.economy.bySink[sink] || 0) + amt;
  if (sink === 'market_tax') db.economy.taxBurned += amt;
  if (sink === 'market_listing_fee') db.economy.feesBurned += amt; save(); }
function levelDiffMult(charLevel, targetLevel) { const diff = (charLevel || 1) - (targetLevel || 1);
  return diff <= 5 ? 1 : Math.max(0.1, 1 - (diff - 5) * 0.12); }
function economyStats() { const chars = Object.values(db.characters).map(normalizeCharacterEconomy);
  const golds = chars.map(c => c.gold).sort((a, b) => a - b);
  const total = golds.reduce((a, b) => a + b, 0);
  const median = golds.length ? (golds.length % 2 ? golds[(golds.length - 1) / 2]
    : Math.round((golds[golds.length / 2 - 1] + golds[golds.length / 2]) / 2)) : 0;
  return { characters: chars.length, totalGold: total, averageGold: chars.length ? Math.round(total / chars.length) : 0,
    medianGold: median, maxGold: golds.length ? golds[golds.length - 1] : 0,
    marketListings: db.market.length, marketValue: db.market.reduce((a, l) => a + (+l.price || 0), 0),
    minted: db.economy.minted, burned: db.economy.burned, taxBurned: db.economy.taxBurned,
    feesBurned: db.economy.feesBurned, bySource: db.economy.bySource, bySink: db.economy.bySink,
    goldRate: db.settings.goldRate, marketTaxPct: db.settings.marketTaxPct,
    marketListingFeePct: db.settings.marketListingFeePct }; }
function wearWeapon(p) { const w = p.char.equipment && p.char.equipment.weapon; if (!w) return;
  p.weaponUses = (p.weaponUses || 0) + 1;
  if (p.weaponUses >= 15) { p.weaponUses = 0; normalizeItem(w); w.durability = Math.max(0, w.durability - 1); save(); } }
function wearArmor(p) { const a = p.char.equipment && p.char.equipment.armor; if (!a) return;
  p.armorHits = (p.armorHits || 0) + 1;
  if (p.armorHits >= 10) { p.armorHits = 0; normalizeItem(a); a.durability = Math.max(0, a.durability - 1); save(); } }

// ---------- world runtime ----------
const monsters = new Map(), stones = new Map(), drops = new Map(), players = new Map(); // ws -> player
let entitySeq = 1;
if (!db.war) db.war = { scores: { red: 0, blue: 0, yellow: 0 }, lastWinner: null };
let war = { active: false, endsAt: 0, scores: { red: 0, blue: 0, yellow: 0 }, points: {}, winner: db.war.lastWinner || null };
function warPublic() { return { active: war.active, endsAt: war.endsAt,
  scores: { red: Math.round(war.scores.red), blue: Math.round(war.scores.blue), yellow: Math.round(war.scores.yellow) },
  points: Object.fromEntries((WORLD.MAPS.war.controlPoints || []).map(cp => [cp.id, war.points[cp.id] || null])),
  winner: war.winner, totals: db.war.scores }; }
function endWar() { if (!war.active) return; war.active = false;
  war.winner = Object.entries(war.scores).sort((a, b) => b[1] - a[1])[0][0];
  db.war.lastWinner = war.winner;
  for (const k of Object.keys(db.war.scores)) db.war.scores[k] += Math.round(war.scores[k]);
  broadcastAll({ t: 'chat', channel: 'system', from: 'النظام',
    text: '⚔️ انتهت حرب الممالك! الفائز: ' + WORLD.KINGDOMS[war.winner].ar +
      ' (🔴' + Math.round(war.scores.red) + ' 🔵' + Math.round(war.scores.blue) + ' 🟡' + Math.round(war.scores.yellow) + ')' });
  saveNow(); }
function outsideVillage(mapId, x, y) {
  const map = WORLD.MAPS[mapId];
  if (!map.buildings || !map.buildings.length) return { x, y };
  const dx = x - map.village.x, dy = y - map.village.y, d = Math.hypot(dx, dy);
  const min = map.village.r + 45;
  if (d >= min) return { x, y };
  const a = d > 1 ? Math.atan2(dy, dx) : 0;
  return { x: Math.max(40, Math.min(map.w - 40, map.village.x + Math.cos(a) * min)),
    y: Math.max(40, Math.min(map.h - 40, map.village.y + Math.sin(a) * min)) };
}
function spawnMonster(mapId, type, x, y, pack) {
  const pos = outsideVillage(mapId, x, y); x = pos.x; y = pos.y;
  const t = WORLD.MONSTERS[type]; const lvl = irnd(t.lvl[0], t.lvl[1]);
  const m = { id: 'm' + (entitySeq++), kind: 'monster', type, map: mapId, x, y, homeX: x, homeY: y, denX: x, denY: y, lvl,
    maxHp: Math.round(t.hp * (1 + (lvl - t.lvl[0]) * 0.12)), hp: 0, atk: t.atk, def: t.def, speed: t.speed,
    flying: !!t.flying, target: null, atkCd: 0, slowUntil: 0, slowMult: 1, wanderT: rnd(0, 3), tx: x, ty: y, contributors: {},
    pack: pack || null, kbX: 0, kbY: 0, phase: 0, bossCastAt: 0, bossCast: null, calledHelp: false };
  m.hp = m.maxHp; monsters.set(m.id, m); return m;
}
function spawnStone(mapId, x, y) {
  const s = { id: 's' + (entitySeq++), kind: 'stone', map: mapId, x, y, maxHp: 900, hp: 900, lvl: WORLD.MAPS[mapId].levels === '20-35' ? irnd(24, 33) : irnd(8, 18), waveCd: 0, contributors: {} };
  stones.set(s.id, s); return s;
}
for (const map of Object.values(WORLD.MAPS)) {
  map.spawns.forEach((sp, gi) => { const pack = map.id + ':' + sp.type + ':' + gi;
    for (let i = 0; i < sp.count; i++)
      spawnMonster(map.id, sp.type, rnd(sp.area[0], sp.area[2]), rnd(sp.area[1], sp.area[3]), pack); });
  for (const st of map.stones) spawnStone(map.id, st.x, st.y);
}
function inSafe(mapId, x, y) { const s = WORLD.MAPS[mapId].safe; return Math.hypot(x - s.x, y - s.y) < s.r; }
function horseProg(c) { if (!c.horseProg) c.horseProg = {};
  if (c.horse && !c.horseProg[c.horse]) c.horseProg[c.horse] = { xp: 0, level: 1 };
  return c.horse ? c.horseProg[c.horse] : null; }
function horseLevel(c) { const h = horseProg(c); return h ? h.level : 0; }
function horseSpeedMult(c) { const h = WORLD.HORSES.find(x => x.id === c.mounted); if (!h) return 1;
  return h.speedMult + (horseLevel(c) - 1) * 0.03 + (h.skill === 'speed' ? horseLevel(c) * 0.01 : 0); }
function gainHorseXp(p, distMoved) { const c = p.char, prog = horseProg(c); if (!prog || !c.mounted) return;
  prog.xp += distMoved / 120;
  while (prog.level < 10 && prog.xp >= prog.level * 40) { prog.xp -= prog.level * 40; prog.level++;
    const h = WORLD.HORSES.find(x => x.id === c.mounted);
    send(p.ws, { t: 'event', kind: 'system', text: '🐴 ' + (h ? h.ar : 'حصانك') + ' وصل لفل ' + prog.level + ' — مهارة: ' + (h ? h.skillAr : '') }); }
  save(); }
// ---------- talents (server-authoritative) ----------
function normalizeTalents(c) {
  const branches = WORLD.TALENTS[c.class] || [];
  const src = (c.talents && typeof c.talents === 'object') ? c.talents : {};
  const out = {}; let budget = WORLD.talentPointsForLevel(c.level);
  for (const b of branches) for (const n of b.nodes) {
    let rank = Math.max(0, Math.min(n.max, Math.floor(+src[n.id] || 0)));
    if (n.req && !(out[n.req] >= 1)) rank = 0;          // prereq chain enforced
    rank = Math.min(rank, budget); budget -= rank;      // never more points than level grants
    if (rank > 0) out[n.id] = rank;
  }
  c.talents = out; return out;
}
function talentSpent(c) { return Object.values(normalizeTalents(c)).reduce((a, v) => a + v, 0); }
function talentFx(c) {
  const fx = { atk: 0, def: 0, hp: 0, mp: 0, crit: 0, skill: 0, skills: {}, cd: 0, heal: 0,
    buffPow: 0, buffDur: 0, move: 0, xp: 0, gold: 0, lifesteal: 0, dmgTaken: 0, comboFin: 0,
    stealthDmg: 0, stealthDur: 0, poison: 0, slowDur: 0, reviveFrac: 0 };
  const ranks = normalizeTalents(c);
  for (const b of WORLD.TALENTS[c.class] || []) for (const n of b.nodes) {
    const rank = ranks[n.id] || 0; if (!rank) continue;
    for (const [k, v] of Object.entries(n.fx)) {
      if (k === 'skills') for (const [sid, sv] of Object.entries(v)) fx.skills[sid] = (fx.skills[sid] || 0) + sv * rank;
      else fx[k] = (fx[k] || 0) + v * rank;
    }
  }
  fx.cd = Math.min(0.5, fx.cd); fx.dmgTaken = Math.max(-0.5, fx.dmgTaken);
  return fx;
}
function unarmedCfg(c) { return WORLD.UNARMED.classes[c.class] || WORLD.UNARMED.classes.warrior; }
function isUnarmed(c) { return !(c.equipment && c.equipment.weapon); }
function fistAtk(c) { const u = unarmedCfg(c); return Math.round(u.fistBase + c.level * u.fistPerLevel); }
// ---------- distributable attributes (server-authoritative) ----------
function normalizeAttrs(c) {
  const src = (c.attrs && typeof c.attrs === 'object') ? c.attrs : {};
  const out = {}; let budget = WORLD.statPointsForLevel(c.level);
  for (const a of WORLD.STATS.attrs) {
    let v = Math.max(0, Math.floor(+src[a.id] || 0));
    v = Math.min(v, budget); budget -= v; // never more points than level grants
    out[a.id] = v;
  }
  c.attrs = out; return out;
}
function attrSpent(c) { return Object.values(normalizeAttrs(c)).reduce((x, v) => x + v, 0); }
function attrFx(c) {
  const cls = WORLD.CLASSES[c.class] || WORLD.CLASSES.warrior;
  const scale = cls.statScale || { vit: 1, str: 1, int: 1, agi: 1 };
  const at = normalizeAttrs(c), fx = { hp: 0, def: 0, atk: 0, matk: 0, mp: 0, heal: 0, crit: 0, move: 0 };
  for (const a of WORLD.STATS.attrs) {
    const pts = at[a.id] * (scale[a.id] || 1);
    for (const k of Object.keys(fx)) if (a[k]) fx[k] += a[k] * pts;
  }
  fx.crit = Math.min(WORLD.STATS.critCap, fx.crit);
  fx.move = Math.min(WORLD.STATS.moveCap, fx.move);
  return fx;
}
function charStats(c) {
  const w = c.equipment.weapon, a = c.equipment.armor;
  const cls = WORLD.CLASSES[c.class] || WORLD.CLASSES.warrior;
  const afx = attrFx(c);
  // bare hands: fist attack replaces weapon attack (warrior fists rival a weapon)
  let atk = cls.atk + c.level * 3 + afx.atk + (w ? w.atk * (w.durability === 0 ? 0.5 : 1) : fistAtk(c));
  let matk = cls.atk + c.level * 3 + afx.matk + (w ? w.atk * (w.durability === 0 ? 0.5 : 1) : fistAtk(c));
  let def = cls.def + c.level + afx.def + (a ? a.def * (a.durability === 0 ? 0.5 : 1) : 0);
  const now = Date.now();
  for (const b of c.buffs || []) if (b.until > now) { if (b.stat === 'atk') atk *= b.mult; if (b.stat === 'def') def *= b.mult; }
  const pet = WORLD.PETS.find(p => p.id === c.pet);
  if (pet) { if (pet.buff === 'atk') atk *= pet.mult; if (pet.buff === 'def') def *= pet.mult; }
  if (db.settings.hunger && c.hunger < 30) { atk *= 0.8; matk *= 0.8; }
  const tfx = talentFx(c);
  const phys = Math.round(atk * (1 + tfx.atk)), mag = Math.round(matk * (1 + tfx.atk));
  return { atk: cls.magic ? mag : phys, physAtk: phys, matk: mag,
    def: Math.round(def * (1 + tfx.def)),
    unarmed: isUnarmed(c), fistAtk: fistAtk(c),
    critAdd: afx.crit, moveAdd: afx.move, healAdd: afx.heal,
    maxHp: Math.round((cls.hp + c.level * 45 + afx.hp) * (1 + tfx.hp)),
    maxMp: Math.round((cls.mp + c.level * 22 + afx.mp) * (1 + tfx.mp)) };
}
function makeWeapon(level) {
  const r = pickWeighted(WORLD.RARITIES);
  const bases = ['سيف الحقول', 'نصل الفجر', 'سيف الغابة', 'نصل النهر', 'سيف الحارس', 'عصا النجوم', 'عصا اللهب', 'صولجان القمر'];
  const atk = Math.round((8 + level * 2.2) * r.mult * rnd(0.9, 1.15));
  const item = { id: uid(), kind: 'weapon', ar: bases[irnd(0, bases.length - 1)], rarity: r.id, atk, plus: 0, durability: 100, maxDurability: 100 };
  item.price = WORLD.canonicalItemValue(item); return item;
}
function makeArmor(level, kingdom) {
  const r = pickWeighted(WORLD.RARITIES);
  const def = Math.round((4 + level * 1.1) * r.mult);
  const k = WORLD.KINGDOMS[kingdom] || WORLD.KINGDOMS.red;
  const item = { id: uid(), kind: 'armor', ar: 'درع ' + k.ar, rarity: r.id, def, plus: 0, durability: 100, maxDurability: 100 };
  item.price = WORLD.canonicalItemValue(item); return item;
}
function addItem(c, item) { normalizeItem(item);
  const stackable = item.kind !== 'weapon' && item.kind !== 'armor';
  const ex = stackable && c.inventory.find(i => i.kind === item.kind && i.fishId === item.fishId && i.rarity === item.rarity && (i.qty || 1) < WORLD.ECONOMY.stackCap);
  if (ex) { const add = Math.min(item.qty || 1, WORLD.ECONOMY.stackCap - (ex.qty || 1)); ex.qty = (ex.qty || 1) + add;
    if (add < (item.qty || 1)) { item.qty -= add; c.inventory.push(item); } }
  else c.inventory.push(item); }
function gainXp(p, amount) {
  const c = p.char; amount = Math.round(amount * db.settings.xpRate * (1 + talentFx(c).xp)); c.xp += amount;
  let need = c.level * 120;
  while (c.xp >= need) { c.xp -= need; c.level++; need = c.level * 120; const st = charStats(c); c.hp = st.maxHp; c.mp = st.maxMp;
    send(p.ws, { t: 'event', kind: 'levelup', level: c.level }); broadcastMap(c.map, { t: 'fx', kind: 'levelup', x: c.x, y: c.y, name: c.name });
    send(p.ws, { t: 'event', kind: 'system', text: '🌳 نقطة موهبة جديدة (T) و+' + WORLD.STATS.pointsPerLevel + ' نقاط خصائص! افتح نافذة الخصائص (C) ووزعها.' });
    questAdvance(p, 'level', { level: c.level }); }
  send(p.ws, { t: 'event', kind: 'xp', amount });
}
// ---------- starter quests + lifetime stats (details layer) ----------
function questAdvance(p, event, data) {
  const r = DETAILS.questEvent(p.char, event, data);
  if (!r) return;
  if (r.completed) {
    const rw = r.completed.reward || {};
    const gold = rw.gold ? mintGold(p.char, rw.gold, 'quest') : 0;
    if (rw.item) addItem(p.char, { id: uid(), kind: rw.item, qty: 1,
      ar: { potion_hp: 'جرعة صحة', potion_hp_l: 'جرعة صحة كبيرة', herb: 'أعشاب' }[rw.item] || rw.item });
    send(p.ws, { t: 'event', kind: 'system',
      text: '📜 أكملت مهمة «' + r.completed.ar + '»! +' + (rw.xp || 0) + ' خبرة' +
        (gold ? ' و' + gold + ' ذهب' : '') + (rw.item ? ' وغنيمة بالحقيبة' : '') +
        (r.next ? ' — التالية: «' + r.next.ar + '»' : ' — خلصت مهام البداية كلها!') });
    if (rw.xp) gainXp(p, rw.xp);
  } else if (r.need > 1) {
    send(p.ws, { t: 'event', kind: 'system',
      text: '📜 ' + r.quest.ar + ': ' + r.progress + '/' + r.need });
  }
  save();
}
function dropLoot(mapId, x, y, lvl, killer) {
  const c = killer && killer.char;
  const put = item => drops.set(item.id, { id: item.id, map: mapId, x: x + rnd(-25, 25), y: y + rnd(-25, 25),
    item: normalizeItem(item), ownerId: c ? c.id : null, publicAt: Date.now() + 30000, expiresAt: Date.now() + 180000 });
  if (Math.random() < Math.min(0.85, WORLD.ECONOMY.weaponDropChance * db.settings.dropRate)) put(makeWeapon(lvl));
  if (Math.random() < Math.min(0.85, WORLD.ECONOMY.armorDropChance * db.settings.dropRate)) put(makeArmor(lvl, WORLD.MAPS[mapId].kingdom));
  if (Math.random() < Math.min(0.85, WORLD.ECONOMY.herbDropChance * db.settings.dropRate)) put({ id: uid(), kind: 'herb', ar: 'أعشاب', qty: 1 });
  if (c && Math.random() < 0.05) send(killer.ws, { t: 'event', kind: 'system', text: 'غنيمة نادرة سقطت قربك!' });
}
function killMonster(m, killer) {
  monsters.delete(m.id); const t = WORLD.MONSTERS[m.type];
  if (t.boss) broadcastAll({ t: 'chat', channel: 'system', from: 'النظام',
    text: '👑 سقط ' + t.ar + (killer ? ' على يد ' + killer.char.name : '') + '!' });
  if (killer) { const ks = DETAILS.statsOf(killer.char); ks.kills++; if (t.boss) ks.bossKills++;
    questAdvance(killer, 'kill');
    const chance = t.boss ? WORLD.ECONOMY.bossGoldChance : (t.meat ? WORLD.ECONOMY.monsterGoldChance : WORLD.ECONOMY.humanoidGoldChance);
    let gold = 0;
    if (Math.random() < chance) gold = mintGold(killer.char,
      irnd(t.gold[0], t.gold[1]) * (t.boss ? WORLD.ECONOMY.bossGoldMult : WORLD.ECONOMY.monsterGoldMult) *
      levelDiffMult(killer.char.level, m.lvl) * clampNum(db.settings.goldRate, 0.1, 3, 1) * (1 + talentFx(killer.char).gold),
      t.boss ? 'boss' : 'monster', { faucet: true });
    gainXp(killer, t.xp);
    if (gold > 0) send(killer.ws, { t: 'event', kind: 'gold', amount: gold });
    if (Math.random() < (t.meat || 0)) addItem(killer.char, { id: uid(), kind: 'meat', ar: 'لحم', qty: 1 });
    dropLoot(m.map, m.x, m.y, m.lvl, killer); if (t.boss) { dropLoot(m.map, m.x, m.y, m.lvl, killer); dropLoot(m.map, m.x, m.y, m.lvl, killer); } }
  setTimeout(() => { if (![...monsters.values()].some(x => x.id === m.id)) {
    const back = spawnMonster(m.map, m.type, m.denX + rnd(-120, 120), m.denY + rnd(-120, 120), m.pack); // a pack regroups at its own den
    back.denX = m.denX; back.denY = m.denY; } }, t.boss ? 10 * 60 * 1000 : 12000);
  save();
}
function damagePlayer(p, raw, sourceName) {
  const c = p.char; if (inSafe(c.map, c.x, c.y) || c.hp <= 0 || c.dead) return { died: false, dmg: 0 };
  // bare-handed block: warrior parries with fists (more while shield buff up)
  let blocked = false;
  if (isUnarmed(c)) { const u = unarmedCfg(c);
    let chance = u.blockChance || 0;
    if (c.class === 'warrior' && (c.buffs || []).some(b => b.stat === 'def' && b.until > Date.now()))
      chance += WORLD.UNARMED.shieldBlockBonus;
    if (chance > 0 && Math.random() < chance) { blocked = true; raw *= 1 - (u.blockReduce || 0);
      broadcastMap(c.map, { t: 'fx', kind: 'block', x: c.x, y: c.y, icon: '🛡️' });
      send(p.ws, { t: 'event', kind: 'system', text: '🛡️ صدت الضربة بقبضتيك!' }); } }
  const st = charStats(c); const dmg = Math.max(1, Math.round(raw * (1 + talentFx(c).dmgTaken) * rnd(0.85, 1.15) - st.def * 0.6));
  c.hp -= dmg; wearArmor(p); send(p.ws, { t: 'event', kind: 'hurt', dmg, from: sourceName });
  if (c.hp <= 0) { c.hp = 0; c.dead = true; DETAILS.statsOf(c).deaths++; c.deadAt = Date.now(); c.mounted = null; c.flyingMount = null; c.stealthUntil = 0;
    send(p.ws, { t: 'event', kind: 'death', text: 'سقطت! شامان بمجموعتك يقدر يحييك، أو ترجع للقرية بعد 12 ثانية.' });
    broadcastMap(c.map, { t: 'fx', kind: 'death', x: c.x, y: c.y }); return { died: true, dmg }; }
  return { died: false, dmg };
}
function rollCrit(opts) { return !opts.noCrit && Math.random() < WORLD.COMBAT.critChance + (opts.critAdd || 0); }
function knockback(ent, fromX, fromY, power) {
  if (!power || ent.kind !== 'monster') return;
  const t = WORLD.MONSTERS[ent.type];
  const mass = t.boss ? 0.08 : (t.size >= 30 ? 0.35 : 1); // bosses/golems barely budge
  const d = Math.hypot(ent.x - fromX, ent.y - fromY) || 1;
  ent.kbX += (ent.x - fromX) / d * power * mass; ent.kbY += (ent.y - fromY) / d * power * mass;
}
function callHelp(m, attacker) { // packmates + nearby same type join the fight
  for (const q of monsters.values()) {
    if (q === m || q.map !== m.map || q.hp <= 0) continue;
    const samePack = m.pack && q.pack === m.pack;
    if ((samePack && dist(q, m) <= WORLD.COMBAT.packAggroRadius) ||
        (q.type === m.type && dist(q, m) <= WORLD.COMBAT.callHelpRadius)) q.target = attacker;
  }
}
function damageEntity(p, ent, raw, opts = {}) {
  const c = p.char;
  const crit = rollCrit(Object.assign({}, opts, { critAdd: talentFx(c).crit + charStats(c).critAdd + (opts.critAdd || 0) }));
  if (crit) raw *= WORLD.COMBAT.critMult;
  if (ent.kind === 'player') { if (ent.char.map !== c.map) return;
    if (inSafe(c.map, c.x, c.y) || inSafe(ent.char.map, ent.char.x, ent.char.y)) return send(p.ws, { t: 'event', kind: 'system', text: 'القتال ممنوع داخل دائرة الأمان.' });
    let pvpRaw = raw * WORLD.COMBAT.pvpDamageMult;
    const newbieProtected = c.map !== 'war' && ent.char.level <= WORLD.COMBAT.newbieLevel && c.level - ent.char.level >= 5; // war ground is opt-in PvP
    if (newbieProtected) pvpRaw *= WORLD.COMBAT.newbiePvpMult;
    const res = damagePlayer(ent, pvpRaw, c.name);
    if (res.died) DETAILS.statsOf(c).pvpKills++;
    broadcastMap(c.map, { t: 'fx', kind: 'dmg', id: ent.char.id, x: ent.char.x, y: ent.char.y - 40, dmg: res.dmg, pvp: true, crit, combo: opts.combo || 0, skill: opts.skill || null });
    if (res.died && war.active && c.map === 'war' && ent.char.kingdom !== c.kingdom) {
      war.scores[c.kingdom] += WORLD.COMBAT.warKillScore;
      const warGold = mintGold(c, WORLD.COMBAT.warKillGold * clampNum(db.settings.goldRate, 0.1, 3, 1), 'war_kill', { faucet: true });
      gainXp(p, WORLD.COMBAT.warKillXp);
      send(p.ws, { t: 'event', kind: 'gold', amount: warGold });
      send(p.ws, { t: 'event', kind: 'system', text: '🏆 مكافأة قتل بالحرب: +' + warGold + ' ذهب وخبرة!' });
      broadcastAll({ t: 'chat', channel: 'system', from: 'النظام', text: '⚔️ ' + c.name + ' أسقط ' + ent.char.name + ' بساحة الحرب (+' + WORLD.COMBAT.warKillScore + ' لـ' + WORLD.KINGDOMS[c.kingdom].ar + ')' }); }
    return; }
  const dmg = Math.max(1, Math.round(raw * rnd(0.85, 1.2) - (ent.def || 0) * 0.5));
  ent.hp -= dmg; ent.contributors[c.id] = (ent.contributors[c.id] || 0) + dmg;
  broadcastMap(ent.map, { t: 'fx', kind: 'dmg', id: ent.id, x: ent.x + rnd(-15, 15), y: ent.y - 45, dmg, crit, combo: opts.combo || 0, skill: opts.skill || null });
  const ls = talentFx(c).lifesteal; if (ls > 0 && !c.dead) c.hp = Math.min(charStats(c).maxHp, c.hp + dmg * ls);
  if (ent.kind === 'monster') {
    knockback(ent, c.x, c.y, opts.knock || (crit ? 55 : 22));
    const t = WORLD.MONSTERS[ent.type];
    if (t.boss && ent.hp > 0) { // boss phases at 66% / 33%
      const frac = ent.hp / ent.maxHp;
      const phase = frac <= WORLD.COMBAT.bossPhaseHp[1] ? 2 : frac <= WORLD.COMBAT.bossPhaseHp[0] ? 1 : 0;
      if (phase > ent.phase) { ent.phase = phase; ent.atk = Math.round(ent.atk * 1.18); ent.speed *= 1.12;
        broadcastMap(ent.map, { t: 'fx', kind: 'bossphase', x: ent.x, y: ent.y, phase, icon: '👑' });
        broadcastMap(ent.map, { t: 'chat', channel: 'system', from: 'النظام',
          text: '👑 ' + t.ar + ' دخل المرحلة ' + (phase + 1) + ' — صار أسرع وأقوى، انتبه لضربته المحذرة!' }); } }
    if (!ent.calledHelp) { ent.calledHelp = true; callHelp(ent, p); }
    ent.target = p; if (ent.hp <= 0) killMonster(ent, p); }
  if (ent.kind === 'stone') {
    questAdvance(p, 'stoneHit');
    if (ent.hp <= 0) { stones.delete(ent.id); DETAILS.statsOf(c).stonesBroken++; gainXp(p, 220 + ent.lvl * 18);
      const gold = mintGold(c, (irnd(WORLD.ECONOMY.stoneGold[0], WORLD.ECONOMY.stoneGold[1]) + ent.lvl * WORLD.ECONOMY.stoneGoldPerLevel) *
        levelDiffMult(c.level, ent.lvl) * clampNum(db.settings.goldRate, 0.1, 3, 1), 'stone', { faucet: true });
      if (gold > 0) send(p.ws, { t: 'event', kind: 'gold', amount: gold });
      send(p.ws, { t: 'event', kind: 'system', text: 'كسرت الحجر المتوهج!' });
      dropLoot(ent.map, ent.x, ent.y, ent.lvl, p); dropLoot(ent.map, ent.x, ent.y, ent.lvl, p);
      setTimeout(() => spawnStone(ent.map, ent.x + rnd(-250, 250), ent.y + rnd(-250, 250)), 90000); }
    else if (Date.now() > ent.waveCd) { ent.waveCd = Date.now() + 9000;
      const types = WORLD.MAPS[ent.map].stoneWave || ['wolf', 'boar', 'blackwolf'];
      const pack = 'stone:' + ent.id + ':' + Date.now();
      for (let i = 0; i < irnd(2, 4); i++) { const m = spawnMonster(ent.map, types[irnd(0, types.length - 1)], ent.x + rnd(-130, 130), ent.y + rnd(-130, 130), pack); m.target = p; }
      broadcastMap(ent.map, { t: 'fx', kind: 'stonewave', x: ent.x, y: ent.y }); }
  }
  save();
}

// ---------- tick ----------
setInterval(() => {
  const now = Date.now();
  for (const d of [...drops.values()]) if (d.expiresAt && now > d.expiresAt) drops.delete(d.id);
  if (db.market.some(l => now > l.expiresAt)) {
    db.market = db.market.filter(l => { if (now <= l.expiresAt) return true;
      const seller = db.characters[l.sellerId]; if (seller) { normalizeCharacterEconomy(seller); addItem(seller, l.item); }
      return false; }); save(); }
  for (const m of [...monsters.values()]) if (m.poisonUntil > now) {
    m.hp -= (m.poisonDps || 0) * 0.1;
    if (m.hp <= 0) killMonster(m, m.poisonBy && players.get(m.poisonBy.ws) === m.poisonBy ? m.poisonBy : null); }
  if (war.active) { if (now >= war.endsAt) endWar();
    else { for (const cp of WORLD.MAPS.war.controlPoints) {
        const present = new Set([...players.values()].filter(q => q.char.map === 'war' && !q.char.dead &&
          Math.hypot(q.char.x - cp.x, q.char.y - cp.y) <= cp.r).map(q => q.char.kingdom));
        if (present.size === 1) { const k = [...present][0];
          if (war.points[cp.id] !== k) { war.points[cp.id] = k;
            broadcastAll({ t: 'chat', channel: 'system', from: 'النظام', text: '⚔️ ' + WORLD.KINGDOMS[k].ar + ' سيطرت على ' + cp.ar }); }
          war.scores[k] += 0.1; } } } }
  for (const m of monsters.values()) {
    const map = WORLD.MAPS[m.map];
    if (m.kbX || m.kbY) { m.x += m.kbX * 0.1; m.y += m.kbY * 0.1; m.kbX *= 0.72; m.kbY *= 0.72;
      if (Math.abs(m.kbX) < 2) m.kbX = 0; if (Math.abs(m.kbY) < 2) m.kbY = 0; }
    const mType = WORLD.MONSTERS[m.type];
    if (mType.boss && m.hp > 0) { // telegraphed AoE: warning circle, then blast
      if (m.bossCast && now >= m.bossCast.at) { const cast = m.bossCast; m.bossCast = null;
        broadcastMap(m.map, { t: 'fx', kind: 'bossblast', x: cast.x, y: cast.y, r: WORLD.COMBAT.bossCastRadius, icon: '💥' });
        for (const q of players.values()) if (q.char.map === m.map && !q.char.dead &&
          Math.hypot(q.char.x - cast.x, q.char.y - cast.y) <= WORLD.COMBAT.bossCastRadius)
          damagePlayer(q, m.atk * WORLD.COMBAT.bossCastMult, mType.ar + ' (ضربة محذرة)'); }
      else if (!m.bossCast && m.target && now >= (m.bossCastAt || 0)) {
        m.bossCastAt = now + WORLD.COMBAT.bossCastEveryMs - m.phase * 1800;
        m.bossCast = { x: m.target.char.x, y: m.target.char.y, at: now + WORLD.COMBAT.bossCastWarnMs };
        broadcastMap(m.map, { t: 'fx', kind: 'bosswarn', x: m.bossCast.x, y: m.bossCast.y, r: WORLD.COMBAT.bossCastRadius, icon: '⚠️' }); } }
    let target = m.target && players.get(m.target.ws) === m.target && m.target.char.map === m.map && m.target.char.hp > 0 && !m.target.char.dead && !(m.target.char.stealthUntil > now) ? m.target : null;
    if (!target) { let best = 320; for (const p of players.values()) { if (p.char.map !== m.map) continue; const d = dist(m, p.char); if (d < best && !p.char.dead && !(p.char.stealthUntil > now) && !inSafe(m.map, p.char.x, p.char.y)) { best = d; target = p; } } m.target = target; }
    const speed = m.speed * (now < m.slowUntil ? m.slowMult : 1) * 0.1;
    const fleeing = target && !mType.boss && WORLD.COMBAT.fleeTypes.includes(m.type) &&
      m.hp / m.maxHp <= WORLD.COMBAT.fleeHpFrac;
    if (fleeing) { const d = dist(m, target.char) || 1; // wounded prey runs, pack may cover it
      m.x -= (target.char.x - m.x) / d * speed * 1.3; m.y -= (target.char.y - m.y) / d * speed * 1.3;
      if (d > 520) { m.target = null; m.calledHelp = false; }
    } else if (target) { const d = dist(m, target.char);
      // pack surround: each monster takes its own angle around the target
      const slot = parseInt(m.id.slice(1), 10) % 8, ang = slot * Math.PI / 4;
      const gx = target.char.x + Math.cos(ang) * 54, gy = target.char.y + Math.sin(ang) * 54;
      const gd = Math.hypot(gx - m.x, gy - m.y);
      if (d > 46 && gd > 10) { m.x += (gx - m.x) / gd * speed; m.y += (gy - m.y) / gd * speed; }
      else if (now > m.atkCd) { m.atkCd = now + 1400;
        broadcastMap(m.map, { t: 'fx', kind: 'monsterhit', id: m.id, x: target.char.x, y: target.char.y });
        damagePlayer(target, m.atk, mType.ar); }
      if (inSafe(m.map, target.char.x, target.char.y)) m.target = null;
    } else { m.wanderT -= 0.1; if (m.wanderT <= 0) { m.wanderT = rnd(2, 5); m.tx = m.homeX + rnd(-180, 180); m.ty = m.homeY + rnd(-180, 180); }
      const d = Math.hypot(m.tx - m.x, m.ty - m.y); if (d > 8) { m.x += (m.tx - m.x) / d * speed * 0.35; m.y += (m.ty - m.y) / d * speed * 0.35; } }
    if (m.target && map.solids) { const at = WORLD.collide(map, m.x, m.y); m.x = at.x; m.y = at.y; }
    m.x = Math.max(30, Math.min(map.w - 30, m.x)); m.y = Math.max(30, Math.min(map.h - 30, m.y));
    if (inSafe(m.map, m.x, m.y)) { m.x = m.homeX; m.y = m.homeY; }
    if (map.buildings.length && Math.hypot(m.x - map.village.x, m.y - map.village.y) < map.village.r + 18 && !m.target) { m.x = m.homeX; m.y = m.homeY; }
  }
  for (const p of players.values()) { const c = p.char, st = charStats(c);
    if (c.dead) { if (now - (c.deadAt || now) > 12000) { const map = WORLD.MAPS[c.map];
        c.dead = false; c.hp = Math.round(st.maxHp * 0.5); c.x = map.spawn.x; c.y = map.spawn.y;
        p.moveBudget = 160; p.lastMoveAt = now;
        send(p.ws, { t: 'event', kind: 'system', text: 'رجعت لقرية الخريطة بنصف صحة.' }); }
      continue; }
    c.hp = Math.min(st.maxHp, c.hp + (inSafe(c.map, c.x, c.y) ? 6 : 1.2));
    c.mp = Math.min(st.maxMp, c.mp + 2.5);
    if (db.settings.hunger) { const h = WORLD.HORSES.find(x => x.id === c.mounted);
      c.hunger = Math.max(0, c.hunger - 0.012 * (h && h.skill === 'endurance' ? Math.max(0.4, 1 - horseLevel(c) * 0.06) : 1)); }
    c.buffs = (c.buffs || []).filter(b => b.until > now);
    // shoulder pet attacks nearest monster
    const pet = WORLD.PETS.find(x => x.id === c.pet);
    if (pet && now > (p.petCd || 0)) { let best = null, bd = 300;
      for (const m of monsters.values()) if (m.map === c.map) { const d = dist(c, m); if (d < bd) { bd = d; best = m; } }
      if (best) { p.petCd = now + 1800; damageEntity(p, best, pet.petAtk + c.level, { noCrit: true, knock: 10 }); } }
  }
  for (const p of players.values()) sendState(p);
}, 100);
function publicChar(c) { const st = charStats(c); return { id: c.id, name: c.name, class: c.class, gender: c.gender, kingdom: c.kingdom || WORLD.MAPS[c.map].kingdom, level: c.level, map: c.map, x: Math.round(c.x), y: Math.round(c.y), hp: Math.round(c.hp), maxHp: st.maxHp, mounted: c.mounted, flyingMount: c.flyingMount, pet: c.pet, party: c.party || null, dead: !!c.dead, stealth: (c.stealthUntil || 0) > Date.now(), horseLevel: horseLevel(c), unarmed: isUnarmed(c), fistAtk: fistAtk(c), title: DETAILS.titleFor(c),
    weaponRarity: c.equipment && c.equipment.weapon ? c.equipment.weapon.rarity : null,
    armorRarity: c.equipment && c.equipment.armor ? c.equipment.armor.rarity : null }; }
function sendState(p) {
  const c = p.char, view = WORLD.MAPS[c.map].view || 0;
  send(p.ws, { t: 'state', you: Object.assign(publicChar(c), { xp: c.xp, xpNeed: c.level * 120, gold: c.gold, mp: Math.round(c.mp), maxMp: charStats(c).maxMp, hunger: Math.round(c.hunger), inventory: c.inventory, equipment: c.equipment, warehouse: c.warehouse, friends: c.friends, horse: c.horse, horseProg: horseProg(c), flyingOwned: c.flyingOwned, buffs: c.buffs, dead: !!c.dead, admin: !!p.admin,
      warehouseCapacity: c.warehouseCapacity || WORLD.ECONOMY.warehouseBaseSlots,
      talents: normalizeTalents(c), talentSpent: talentSpent(c),
      talentPoints: Math.max(0, WORLD.talentPointsForLevel(c.level) - talentSpent(c)),
      talentResetCost: WORLD.talentResetCost(c.level, talentSpent(c)), talentMove: talentFx(c).move,
      attrs: normalizeAttrs(c), attrSpent: attrSpent(c),
      statPoints: Math.max(0, WORLD.statPointsForLevel(c.level) - attrSpent(c)),
      statResetCost: WORLD.statResetCost(c.level, attrSpent(c)), statMove: charStats(c).moveAdd,
      dashCdMs: Math.max(0, (p.dashCd || 0) - Date.now()),
      quest: DETAILS.questPublic(c), title: DETAILS.titleFor(c), lifetime: DETAILS.statsOf(c),
      stats: { atk: charStats(c).atk, physAtk: charStats(c).physAtk, matk: charStats(c).matk, def: charStats(c).def, crit: Math.round((WORLD.COMBAT.critChance + talentFx(c).crit + charStats(c).critAdd) * 1000) / 10, move: Math.round(charStats(c).moveAdd * 1000) / 10 } }),
    serverTime: Date.now(), war: warPublic(),
    settings: db.settings, market: db.market.slice(0, 100),
    economyStats: p.admin ? economyStats() : null,
    players: [...players.values()].filter(q => q.char.map === c.map &&
      (q === p || !(q.char.stealthUntil > Date.now()) || q.char.kingdom === c.kingdom || (c.party && q.char.party === c.party)))
      .map(q => publicChar(q.char)),
    // on a full-scale map only the monsters around the player are sent (map.view)
    monsters: [...monsters.values()].filter(m => m.map === c.map && (!view || m.target === p ||
      (Math.abs(m.x - c.x) < view && Math.abs(m.y - c.y) < view))).map(m => ({ id: m.id, type: m.type, x: Math.round(m.x), y: Math.round(m.y), hp: Math.max(0, Math.round(m.hp)), maxHp: m.maxHp, lvl: m.lvl, flying: m.flying, phase: m.phase || 0, boss: !!WORLD.MONSTERS[m.type].boss, aggro: !!m.target })),
    stones: [...stones.values()].filter(s => s.map === c.map).map(s => ({ id: s.id, x: s.x, y: s.y, hp: Math.max(0, Math.round(s.hp)), maxHp: s.maxHp, lvl: s.lvl })),
    drops: [...drops.values()].filter(d => d.map === c.map).map(d => ({ id: d.id, x: Math.round(d.x), y: Math.round(d.y), rarity: d.item.rarity || null, ar: d.item.ar })) });
}
function broadcastMap(mapId, msg) { for (const p of players.values()) if (p.char.map === mapId) send(p.ws, msg); }
function broadcastAll(msg) { for (const p of players.values()) send(p.ws, msg); }
function findEntity(p, id) { // same-map only: no cross-map attacks
  if (monsters.has(id)) { const m = monsters.get(id); return m.map === p.char.map ? m : null; }
  if (stones.has(id)) { const st = stones.get(id); return st.map === p.char.map ? st : null; }
  for (const q of players.values()) if (q.char.id === id && q !== p && q.char.map === p.char.map) return Object.assign(q, { kind: 'player' });
  return null;
}
function stopAtWalls(c) { const at = WORLD.collide(WORLD.MAPS[c.map], c.x, c.y); c.x = at.x; c.y = at.y; }
function teleportChar(p, mapId, x, y) { const c = p.char; c.map = mapId; c.x = x; c.y = y; stopAtWalls(c);
  p.moveBudget = 160; p.lastMoveAt = Date.now(); save(); }
function nearBuilding(c, type) { const map = WORLD.MAPS[c.map]; return map.buildings.some(b => { if (b.type !== type) return false;
    const door = WORLD.doorOf(b); return Math.hypot(c.x - door.x, c.y - door.y) < (b.door ? 240 : 285); }); }
function nearAnyShop(c) { return ['blacksmith','warehouse','general','stable','potions','armor'].some(t => nearBuilding(c, t)); }
function nearWater(c) { const map = WORLD.MAPS[c.map];
  return map.docks.some(d => Math.hypot(c.x - d.x, c.y - d.y) < 170) || map.waters.some(w => w.type !== 'river' && w.type !== 'waterfall' && Math.hypot(c.x - w.x, c.y - w.y) < Math.max(w.rx, w.ry) + 90); }
function nearFire(c) { return WORLD.MAPS[c.map].campfires.some(f => Math.hypot(c.x - f.x, c.y - f.y) < 200) || nearBuilding(c, 'general'); }

// ---------- actions ----------
function handle(p, msg) {
  const c = p.char, now = Date.now();
  switch (msg.t) {
    case 'move': { if (c.dead) break; const map = WORLD.MAPS[c.map];
      if (!Number.isFinite(msg.x) || !Number.isFinite(msg.y)) break;
      const fly = WORLD.FLYING_MOUNTS.find(f => f.id === c.flyingMount);
      let speed = 275 * (1 + talentFx(c).move + charStats(c).moveAdd) * (fly ? fly.speedMult : c.mounted ? horseSpeedMult(c) : 1);
      const spdBuff = (c.buffs || []).find(b => b.stat === 'speed' && b.until > now);
      if (spdBuff) speed *= spdBuff.mult;
      // time-based movement budget: flooding move messages cannot exceed real speed
      const dt = Math.min(1, Math.max(0, (now - (p.lastMoveAt || now)) / 1000)); p.lastMoveAt = now;
      p.moveBudget = Math.min(180, (p.moveBudget == null ? 180 : p.moveBudget) + speed * dt);
      const dx = msg.x - c.x, dy = msg.y - c.y, d = Math.hypot(dx, dy);
      const step = Math.min(d, p.moveBudget); p.moveBudget -= step;
      if (d > step + 220) { p.speedViolations = (p.speedViolations || 0) + 1;
        if (p.speedViolations % 20 === 0) console.log('speed violation', c.name, p.speedViolations); }
      if (d > 0) { c.x += dx / d * step; c.y += dy / d * step; p.lastDir = { x: dx / d, y: dy / d }; }
      stopAtWalls(c);
      c.x = Math.max(25, Math.min(map.w - 25, c.x)); c.y = Math.max(25, Math.min(map.h - 25, c.y));
      if (c.mounted && step > 0) gainHorseXp(p, step);
      break; }
    case 'attack': { if (c.dead || now < (p.atkCd || 0)) break; const ent = findEntity(p, msg.target); if (!ent) break;
      const cls = WORLD.CLASSES[c.class] || WORLD.CLASSES.warrior;
      const unarmed = isUnarmed(c), ucfg = unarmedCfg(c);
      const tp = ent.kind === 'player' ? ent.char : ent;
      // bare hands are melee for every class (mage loses staff range)
      if (tp.map !== c.map || dist(c, tp) > (unarmed ? WORLD.UNARMED.range : cls.range)) {
        if (unarmed && tp.map === c.map && now > (p.rangeMsgCd || 0)) { p.rangeMsgCd = now + 2000;
          send(p.ws, { t: 'event', kind: 'system', text: c.class === 'warrior'
            ? '👊 الهدف بعيد عن قبضتيك — قرّب منه أو اندفع (R).' : '👊 الهدف بعيد — ملاكمتك قريبة فقط، مهاراتك بعيدة المدى.' }); }
        break; }
      // combo chain: consecutive hits on same target within window grow stronger;
      // unarmed it is a punch combo ending in a kick
      const mults = unarmed ? WORLD.UNARMED.comboMults : WORLD.COMBAT.comboMults;
      const combo = (p.combo && p.combo.target === msg.target && now < p.combo.until)
        ? Math.min(mults.length, p.combo.count + 1) : 1;
      p.combo = { target: msg.target, count: combo, until: now + WORLD.COMBAT.comboWindowMs };
      p.atkCd = now + (unarmed ? WORLD.UNARMED.attackCdMs : WORLD.COMBAT.attackCdMs)[combo - 1];
      let raw = charStats(c).atk * mults[combo - 1] *
        (combo === mults.length ? 1 + talentFx(c).comboFin : 1);
      if (c.mounted) { const h = WORLD.HORSES.find(x => x.id === c.mounted);
        raw *= 1 + (h && h.skill === 'mountedAtk' ? 0.05 : 0.02) * horseLevel(c); }
      if (c.stealthUntil > now) { raw *= 1.8 + talentFx(c).stealthDmg; c.stealthUntil = 0;
        send(p.ws, { t: 'event', kind: 'system', text: '🗡️ ضربة من الاختفاء ×1.8!' }); }
      broadcastMap(c.map, { t: 'fx', kind: 'attack', from: c.id, x: tp.x, y: tp.y, cls: c.class, combo,
        unarmed, icon: unarmed ? WORLD.UNARMED.comboIcons[combo - 1] : undefined,
        move: unarmed ? WORLD.UNARMED.comboNames[combo - 1] : undefined });
      if (!unarmed) wearWeapon(p);
      damageEntity(p, ent, raw, { combo, critAdd: unarmed ? (ucfg.critAdd || 0) : 0,
        knock: combo === mults.length ? (unarmed ? WORLD.UNARMED.comboKnockback : WORLD.COMBAT.comboKnockback) : 26 }); break; }
    case 'skill': { if (c.dead) break; const sk = (WORLD.SKILLS[c.class] || [])[msg.index]; if (!sk) break;
      p.skillCd = p.skillCd || {}; if (now < (p.skillCd[sk.id] || 0)) return send(p.ws, { t: 'event', kind: 'system', text: 'المهارة بالانتظار.' });
      if (c.mp < sk.mp) return send(p.ws, { t: 'event', kind: 'system', text: 'مانا غير كافية.' });
      const partyNear = [...players.values()].filter(q => q.char.map === c.map && dist(c, q.char) <= (sk.aoe || 320) &&
        (q === p || (c.party && q.char.party === c.party)));
      if (sk.revive && !partyNear.some(q => q.char.dead))
        return send(p.ws, { t: 'event', kind: 'system', text: 'لا أحد ساقط بمجموعتك قريب منك.' });
      let cx = c.x, cy = c.y;
      // hand-cast keeps full skill range even unarmed (only damage scales);
      // warrior damaging skills stay centered on himself = melee only
      if (sk.aoe && !sk.buff && !sk.heal && !sk.revive && c.class !== 'warrior') {
        cx = msg.x; cy = msg.y;
        if (!Number.isFinite(cx) || !Number.isFinite(cy) || Math.hypot(cx - c.x, cy - c.y) > sk.range + 40)
          return send(p.ws, { t: 'event', kind: 'system', text: 'الهدف خارج مدى المهارة.' }); }
      c.mp -= sk.mp; p.skillCd[sk.id] = now + sk.cd * 1000 * (1 - talentFx(c).cd);
      if (sk.stealth) { c.stealthUntil = now + sk.dur * 1000 * (1 + talentFx(c).stealthDur);
        broadcastMap(c.map, { t: 'fx', kind: 'buff', x: c.x, y: c.y, icon: sk.icon });
        send(p.ws, { t: 'event', kind: 'system', text: '🌫️ اختفيت — ضربتك الجاية ×1.8.' }); break; }
      if (sk.buff) { const targets = sk.party ? partyNear : [p];
        const tfxB = talentFx(c);
        const boxBuff = isUnarmed(c) && c.class === 'warrior' ? WORLD.UNARMED.warriorSkills[sk.id] : null;
        for (const q of targets) q.char.buffs.push({ stat: sk.buff, mult: 1 + (sk.buffMult - 1) * (1 + tfxB.buffPow), until: now + sk.dur * 1000 * (1 + tfxB.buffDur), ar: boxBuff ? boxBuff.ar : sk.ar });
        broadcastMap(c.map, { t: 'fx', kind: 'buff', x: c.x, y: c.y, icon: boxBuff ? boxBuff.icon : sk.icon, move: boxBuff ? boxBuff.ar : undefined, color: (WORLD.SKILL_FX[sk.id] || {}).color, sfx: (WORLD.SKILL_FX[sk.id] || {}).sfx }); break; }
      if (sk.heal) { for (const q of partyNear) { if (q.char.dead) continue; const st = charStats(q.char);
          q.char.hp = Math.min(st.maxHp, q.char.hp + st.maxHp * sk.heal * (1 + talentFx(c).heal + charStats(c).healAdd)); }
        broadcastMap(c.map, { t: 'fx', kind: 'buff', x: c.x, y: c.y, icon: sk.icon, r: sk.aoe }); break; }
      if (sk.revive) { const q = partyNear.find(x => x.char.dead); const st = charStats(q.char);
        q.char.dead = false; q.char.hp = Math.round(st.maxHp * Math.min(0.95, 0.5 + talentFx(c).reviveFrac));
        broadcastMap(c.map, { t: 'fx', kind: 'levelup', x: q.char.x, y: q.char.y, icon: sk.icon });
        send(q.ws, { t: 'event', kind: 'system', text: '🕊️ ' + c.name + ' أحياك!' }); break; }
      if (sk.blink) { const map = WORLD.MAPS[c.map];
        let a = Math.atan2((msg.y || c.y) - c.y, (msg.x || c.x) - c.x); if (sk.blinkBack) a += Math.PI;
        c.x = Math.max(25, Math.min(map.w - 25, c.x + Math.cos(a) * sk.range));
        c.y = Math.max(25, Math.min(map.h - 25, c.y + Math.sin(a) * sk.range)); stopAtWalls(c);
        p.lastMoveAt = now; broadcastMap(c.map, { t: 'fx', kind: 'blink', x: c.x, y: c.y }); break; }
      if (c.stealthUntil > now) c.stealthUntil = 0;
      const unarmedSk = isUnarmed(c);
      if (!unarmedSk) wearWeapon(p);
      const sfx = WORLD.SKILL_FX[sk.id] || {};
      const boxMove = unarmedSk && c.class === 'warrior' ? WORLD.UNARMED.warriorSkills[sk.id] : null;
      broadcastMap(c.map, { t: 'fx', kind: 'skill', skill: sk.id, icon: boxMove ? boxMove.icon : sk.icon,
        move: boxMove ? boxMove.ar : undefined, unarmed: unarmedSk,
        x: cx, y: cy, r: sk.aoe, color: sfx.color, shake: sfx.shake || 0,
        sfx: unarmedSk && c.class === 'warrior' ? (sk.id === 'slam' ? 'kick' : 'punch') : sfx.sfx });
      const tfxS = talentFx(c);
      // hand-cast / boxing scaling: warrior skills hit harder bare-handed,
      // mage (and others) cast weaker without their weapon
      let raw = charStats(c).atk * sk.mult * (1 + tfxS.skill + (tfxS.skills[sk.id] || 0)) *
        (unarmedSk ? unarmedCfg(c).skillMult : 1);
      if (c.mounted) raw *= 1 + 0.02 * horseLevel(c);
      for (const m of [...monsters.values()]) if (m.map === c.map && Math.hypot(m.x - cx, m.y - cy) <= sk.aoe) {
        if (sk.slow) { m.slowUntil = now + sk.dur * 1000 * (1 + tfxS.slowDur); m.slowMult = sk.slow; }
        if (sk.poison) { m.poisonUntil = now + sk.dur * 1000; m.poisonDps = (sk.poison + c.level) * (1 + tfxS.poison); m.poisonBy = p; }
        damageEntity(p, m, raw, { skill: sk.id, knock: sfx.knock || 30 }); }
      for (const st of [...stones.values()]) if (st.map === c.map && Math.hypot(st.x - cx, st.y - cy) <= sk.aoe) damageEntity(p, st, raw, { skill: sk.id, knock: 0 });
      for (const q of [...players.values()]) if (q !== p && q.char.map === c.map && !q.char.dead &&
        Math.hypot(q.char.x - cx, q.char.y - cy) <= sk.aoe) damageEntity(p, Object.assign(q, { kind: 'player' }), raw, { skill: sk.id });
      break; }
    case 'dash': { // warrior gap-closer: long cooldown, server-validated
      const dash = WORLD.UNARMED.dash;
      if (c.class !== 'warrior') return send(p.ws, { t: 'event', kind: 'system', text: 'الاندفاع للمحارب فقط.' });
      if (c.dead || c.mounted || c.flyingMount) break;
      if (now < (p.dashCd || 0)) return send(p.ws, { t: 'event', kind: 'system',
        text: '💨 الاندفاع بالانتظار (' + Math.ceil(((p.dashCd || 0) - now) / 1000) + ' ث).' });
      if (c.mp < dash.mp) return send(p.ws, { t: 'event', kind: 'system', text: 'مانا غير كافية للاندفاع.' });
      let dir = null;
      const ent = msg.target ? findEntity(p, msg.target) : null;
      if (ent) { const tp = ent.kind === 'player' ? ent.char : ent;
        const d = dist(c, tp) || 1; dir = { x: (tp.x - c.x) / d, y: (tp.y - c.y) / d }; }
      else if (Number.isFinite(msg.x) && Number.isFinite(msg.y)) {
        const d = Math.hypot(msg.x - c.x, msg.y - c.y);
        if (d > 20) dir = { x: (msg.x - c.x) / d, y: (msg.y - c.y) / d }; }
      if (!dir) dir = p.lastDir || { x: 1, y: 0 };
      const map = WORLD.MAPS[c.map];
      const fromX = c.x, fromY = c.y;
      c.x = Math.max(25, Math.min(map.w - 25, c.x + dir.x * dash.distance));
      c.y = Math.max(25, Math.min(map.h - 25, c.y + dir.y * dash.distance)); stopAtWalls(c);
      c.mp -= dash.mp; p.dashCd = now + dash.cdMs;
      p.moveBudget = 0; p.lastMoveAt = now; p.lastDir = dir; // no speed chaining after dash
      broadcastMap(c.map, { t: 'fx', kind: 'dash', icon: dash.icon, move: dash.ar,
        fromX, fromY, x: c.x, y: c.y });
      send(p.ws, { t: 'event', kind: 'system', text: '💨 اندفعت! الاندفاع الجاي بعد ' + Math.round(dash.cdMs / 1000) + ' ثانية.' });
      break; }
    case 'horseJump': { if (c.dead || !c.mounted) break;
      const h = WORLD.HORSES.find(x => x.id === c.mounted); const lvl = horseLevel(c);
      const cd = Math.max(3000, 8000 - lvl * 400 - (h && h.skill === 'jump' ? 2500 : 0));
      if (now < (p.horseJumpCd || 0)) return send(p.ws, { t: 'event', kind: 'system', text: 'قفزة الحصان بالانتظار.' });
      p.horseJumpCd = now + cd; const dir = p.lastDir || { x: 0, y: -1 };
      const map = WORLD.MAPS[c.map]; const leap = 200 + lvl * 22 + (h && h.skill === 'jump' ? 90 : 0);
      c.x = Math.max(25, Math.min(map.w - 25, c.x + dir.x * leap));
      c.y = Math.max(25, Math.min(map.h - 25, c.y + dir.y * leap)); stopAtWalls(c);
      p.lastMoveAt = now; gainHorseXp(p, leap * 2);
      broadcastMap(c.map, { t: 'fx', kind: 'blink', x: c.x, y: c.y, icon: '🐴' }); break; }
    case 'npcTalk': { const npc = DETAILS.npcsForMap(WORLD.MAPS[c.map])
        .find(n => n.id === msg.npc && Math.hypot(c.x - n.x, c.y - n.y) < 300);
      if (!npc) return send(p.ws, { t: 'event', kind: 'system', text: 'اقترب من الشخصية أولًا عشان تكلمها.' });
      questAdvance(p, 'npcTalk', { npc: npc.id });
      questAdvance(p, 'npcTalkSet', { npc: npc.id });
      break; }
    case 'chat': { const text = String(msg.text || '').slice(0, 240); if (!text) break;
      if ((c.mutedUntil || 0) > now) return send(p.ws, { t: 'event', kind: 'system',
        text: '🔇 أنت مكتوم مؤقتًا حتى ' + new Date(c.mutedUntil).toLocaleString('ar-SA') + '.' });
      const out = { t: 'chat', channel: msg.channel || 'global', from: c.name, text };
      if (msg.channel === 'whisper') { const q = [...players.values()].find(x => x.char.name === msg.to); if (q) { send(q.ws, out); send(p.ws, out); } else send(p.ws, { t: 'event', kind: 'system', text: 'اللاعب غير متصل.' }); }
      else if (msg.channel === 'party') { for (const q of players.values()) if (c.party && q.char.party === c.party) send(q.ws, out); if (!c.party) send(p.ws, { t: 'event', kind: 'system', text: 'لست في مجموعة.' }); }
      else if (msg.channel === 'kingdom') { const k = c.kingdom || WORLD.MAPS[c.map].kingdom; for (const q of players.values()) if ((q.char.kingdom || WORLD.MAPS[q.char.map].kingdom) === k) send(q.ws, out); }
      else broadcastAll(out); break; }
    case 'friendAdd': { const name = String(msg.name || '').trim();
      if (!name || name === c.name) return send(p.ws, { t: 'event', kind: 'system', text: 'اختر لاعبًا آخر لإضافته صديقًا.' });
      if (c.friends.includes(name)) return send(p.ws, { t: 'event', kind: 'system', text: name + ' صديقك أصلًا.' });
      c.friends.push(name); send(p.ws, { t: 'event', kind: 'system', text: 'أضفت ' + name + ' للأصدقاء.' }); break; }
    case 'partyInvite': { const q = [...players.values()].find(x => x.char.name === msg.name);
      if (!q) return send(p.ws, { t: 'event', kind: 'system', text: 'اللاعب غير متصل، ما وصلته الدعوة.' });
      if (!c.party) c.party = uid(); q.pendingParty = c.party; send(q.ws, { t: 'event', kind: 'partyInvite', from: c.name }); break; }
    case 'partyAccept': { if (p.pendingParty) { c.party = p.pendingParty; p.pendingParty = null; send(p.ws, { t: 'event', kind: 'system', text: 'انضممت للمجموعة.' }); }
      else send(p.ws, { t: 'event', kind: 'system', text: 'لا دعوة مجموعة معلقة.' }); break; }
    case 'portal': { const portal = WORLD.MAPS[c.map].portal;
      if (Math.hypot(c.x - portal.x, c.y - portal.y) < 220) {
        const to = portal.home ? WORLD.KINGDOMS[c.kingdom].maps[0] : portal.to;
        const home = WORLD.MAPS[to].spawn; // the war ground sends every kingdom to its own village
        teleportChar(p, to, portal.home ? home.x : portal.tx, portal.home ? home.y : portal.ty);
        send(p.ws, { t: 'event', kind: 'system', text: WORLD.MAPS[c.map].ar }); }
      else send(p.ws, { t: 'event', kind: 'system', text: 'اقترب من البوابة أولًا (E).' }); break; }
    case 'travel': { const list = WORLD.MAPS[c.map].travel || []; const t = list[msg.index];
      if (t && Math.hypot(c.x - t.x, c.y - t.y) < 240) { const fee = WORLD.travelFee(c.level, t.to);
        if (!burnGold(c, fee, t.to === 'war' ? 'war_entry' : 'travel'))
          return send(p.ws, { t: 'event', kind: 'system', text: 'تحتاج ' + fee + ' ذهب رسوم تنقل.' });
        teleportChar(p, t.to, t.tx, t.ty);
        send(p.ws, { t: 'event', kind: 'system', text: WORLD.MAPS[c.map].ar + ' (رسوم ' + fee + ' ذهب)' }); } break; }
    case 'caveEnter': { const cave = WORLD.MAPS[c.map].cave;
      if (cave && cave.to && Math.hypot(c.x - cave.x, c.y - cave.y) < 260) {
        const fee = WORLD.caveFee(c.level);
        if (!burnGold(c, fee, 'cave_entry'))
          return send(p.ws, { t: 'event', kind: 'system', text: 'تحتاج ' + fee + ' ذهب رسوم دخول الكهف.' });
        const dest = WORLD.MAPS[cave.to]; teleportChar(p, cave.to, dest.spawn.x, dest.spawn.y);
        send(p.ws, { t: 'event', kind: 'system', text: '🕳️ ' + dest.ar + ' — انتبه للزعيم بالداخل!' }); } break; }
    case 'pickup': { const d = drops.get(msg.id);
      if (d && d.map === c.map && dist(c, d) < 140 && (!d.ownerId || d.ownerId === c.id || now >= (d.publicAt || 0))) {
        drops.delete(d.id); addItem(c, d.item); send(p.ws, { t: 'event', kind: 'loot', text: 'التقطت: ' + d.item.ar }); }
      else if (d && d.ownerId && d.ownerId !== c.id && now < (d.publicAt || 0))
        send(p.ws, { t: 'event', kind: 'system', text: 'هذه الغنيمة محفوظة لصاحبها 30 ثانية.' });
      break; }
    case 'equip': { const i = c.inventory.findIndex(x => x.id === msg.id);
      if (i < 0) return send(p.ws, { t: 'event', kind: 'system', text: 'الغرض مو بحقيبتك.' });
      const item = c.inventory[i];
      if (item.kind === 'weapon' || item.kind === 'armor') { const old = c.equipment[item.kind];
        c.equipment[item.kind] = item; c.inventory.splice(i, 1); if (old) c.inventory.push(old);
        send(p.ws, { t: 'event', kind: 'system', text: 'جهزت: ' + item.ar + (item.plus ? ' +' + item.plus : '') }); }
      else send(p.ws, { t: 'event', kind: 'system', text: item.ar + ' ما يتجهز، يستخدم أو يباع.' }); break; }
    case 'unequip': { const slot = msg.slot === 'armor' ? 'armor' : 'weapon'; const item = c.equipment[slot];
      if (item) { c.equipment[slot] = null; c.inventory.push(item);
        send(p.ws, { t: 'event', kind: 'system', text: slot === 'weapon'
          ? (c.class === 'warrior' ? '👊 نزعت سلاحك — قبضتاك جاهزتان، أنت تتفوق بالملاكمة!' : '👊 نزعت سلاحك — تقدر تلاكم وتلقي بيديك بضرر أقل.')
          : 'نزعت الدرع.' }); save(); } break; }
    case 'use': { const i = c.inventory.findIndex(x => x.id === msg.id); if (i < 0) break; const item = c.inventory[i], st = charStats(c);
      if (item.kind === 'potion_hp') c.hp = Math.min(st.maxHp, c.hp + 160);
      else if (item.kind === 'potion_hp_l') c.hp = Math.min(st.maxHp, c.hp + 420);
      else if (item.kind === 'potion_mp') c.mp = Math.min(st.maxMp, c.mp + 120);
      else if (item.kind === 'food') { c.hunger = Math.min(100, c.hunger + (item.hunger || 40)); if (item.buff) c.buffs.push({ stat: item.buff, mult: item.mult, until: now + item.dur * 1000, ar: item.ar }); }
      else break;
      if ((item.qty || 1) > 1) item.qty--; else c.inventory.splice(i, 1); break; }
    case 'sell': { if (!nearAnyShop(c)) return send(p.ws, { t: 'event', kind: 'system', text: 'البيع عند المتاجر بالقرية.' });
      const i = c.inventory.findIndex(x => x.id === msg.id); if (i < 0) break; const item = normalizeItem(c.inventory[i]);
      const soldQty = Math.min(item.qty || 1, WORLD.ECONOMY.sellQtyCap);
      const got = mintGold(c, WORLD.npcSellValue(item), 'npc_sell');
      if ((item.qty || 1) > soldQty) item.qty -= soldQty; else c.inventory.splice(i, 1);
      send(p.ws, { t: 'event', kind: 'system', text: 'بعت ' + item.ar + ' ×' + soldQty + ' بـ' + got + ' ذهب.' }); break; }
    case 'buy': { const shop = WORLD.SHOPS[msg.shop];
      if (!shop || !nearBuilding(c, msg.shop)) return send(p.ws, { t: 'event', kind: 'system', text: 'اقترب من المتجر أولًا.' });
      const def = (shop.items || []).find(x => x.kind === msg.kind); if (!def) break;
      if (!burnGold(c, def.price, 'npc_shop')) return send(p.ws, { t: 'event', kind: 'system', text: 'ذهبك ما يكفي (' + def.price + ').' });
      addItem(c, { id: uid(), kind: def.kind, ar: def.ar, qty: 1 }); break; }
    case 'buyArmor': { if (!nearBuilding(c, 'armor')) return send(p.ws, { t: 'event', kind: 'system', text: 'اقترب من بائع الدروع أولًا.' }); const a = makeArmor(c.level, c.kingdom || WORLD.MAPS[c.map].kingdom);
      const total = a.price + Math.ceil(a.price * WORLD.ECONOMY.armorShopFeePct / 100);
      if (!burnGold(c, total, 'armor_shop')) return send(p.ws, { t: 'event', kind: 'system', text: 'ذهبك ما يكفي للدرع ورسومه (' + total + ').' });
      c.inventory.push(a); send(p.ws, { t: 'event', kind: 'loot', text: 'اشتريت ' + a.ar + ' بـ' + total + ' ذهب (شامل رسوم ' + WORLD.ECONOMY.armorShopFeePct + '٪).' }); break; }
    case 'upgrade': { if (!nearBuilding(c, 'blacksmith')) return send(p.ws, { t: 'event', kind: 'system', text: 'اقترب من الحداد أولًا.' });
      const item = c.equipment.weapon;
      if (!item) return send(p.ws, { t: 'event', kind: 'system', text: 'جهز سلاحًا أولًا عشان تطوّره.' });
      if (item.plus >= 9) return send(p.ws, { t: 'event', kind: 'system', text: 'سلاحك +9، هذا أقصى تطوير.' });
      normalizeItem(item); const cost = WORLD.upgradeCost(item);
      if (!burnGold(c, cost, 'upgrade')) return send(p.ws, { t: 'event', kind: 'system', text: 'التطوير يحتاج ' + cost + ' ذهب.' });
      const chance = Math.max(0.25, 0.9 - item.plus * 0.08);
      if (Math.random() < chance) { item.plus++; item.atk = Math.round(item.atk * 1.12); send(p.ws, { t: 'event', kind: 'system', text: 'نجح التطوير! +' + item.plus }); }
      else send(p.ws, { t: 'event', kind: 'system', text: 'فشل التطوير، بقي +' + item.plus }); break; }
    case 'repair': { if (!nearBuilding(c, 'blacksmith')) break;
      const gear = [c.equipment.weapon, c.equipment.armor].filter(Boolean).map(normalizeItem);
      const cost = gear.reduce((a, i) => a + WORLD.repairCost(i), 0);
      if (!cost) return send(p.ws, { t: 'event', kind: 'system', text: 'عتادك سليم، لا يحتاج إصلاح.' });
      if (!burnGold(c, cost, 'repair')) return send(p.ws, { t: 'event', kind: 'system', text: 'الإصلاح يحتاج ' + cost + ' ذهب.' });
      for (const i of gear) i.durability = i.maxDurability;
      send(p.ws, { t: 'event', kind: 'system', text: 'أصلحت عتادك بـ' + cost + ' ذهب.' }); break; }
    case 'warehouse': { if (!nearBuilding(c, 'warehouse')) return send(p.ws, { t: 'event', kind: 'system', text: 'اقترب من المستودع أولًا.' });
      if (msg.dir === 'deposit') { const i = c.inventory.findIndex(x => x.id === msg.id);
        if (i >= 0 && c.warehouse.length >= (c.warehouseCapacity || WORLD.ECONOMY.warehouseBaseSlots))
          return send(p.ws, { t: 'event', kind: 'system', text: 'المستودع ممتلئ — وسّعه من لوحة المستودع.' });
        if (i >= 0) c.warehouse.push(c.inventory.splice(i, 1)[0]); }
      else { const i = c.warehouse.findIndex(x => x.id === msg.id); if (i >= 0) c.inventory.push(c.warehouse.splice(i, 1)[0]); } break; }
    case 'expandWarehouse': { if (!nearBuilding(c, 'warehouse')) break;
      const cap = c.warehouseCapacity || WORLD.ECONOMY.warehouseBaseSlots;
      if (cap >= WORLD.ECONOMY.warehouseMaxSlots) return send(p.ws, { t: 'event', kind: 'system', text: 'المستودع بأقصى سعة.' });
      const cost = WORLD.warehouseExpandCost(cap);
      if (!burnGold(c, cost, 'warehouse_expand')) return send(p.ws, { t: 'event', kind: 'system', text: 'توسيع المستودع يحتاج ' + cost + ' ذهب.' });
      c.warehouseCapacity = Math.min(WORLD.ECONOMY.warehouseMaxSlots, cap + 10);
      send(p.ws, { t: 'event', kind: 'system', text: 'وسعت المستودع إلى ' + c.warehouseCapacity + ' خانة بـ' + cost + ' ذهب.' }); break; }
    case 'marketSell': { if (!nearBuilding(c, 'general')) return send(p.ws, { t: 'event', kind: 'system', text: 'سوق اللاعبين عند المتجر العام.' });
      const i = c.inventory.findIndex(x => x.id === msg.id); if (i < 0) break;
      const item = normalizeItem(c.inventory[i]);
      const price = Math.floor(Number(msg.price));
      const cap = Math.min(WORLD.ECONOMY.marketMaxPrice,
        Math.max(100, WORLD.canonicalItemValue(item) * Math.min(item.qty || 1, WORLD.ECONOMY.sellQtyCap) * WORLD.ECONOMY.marketPriceCapMult));
      if (!Number.isFinite(price) || price < 1 || price > cap)
        return send(p.ws, { t: 'event', kind: 'system', text: 'سعر السوق لازم يكون بين 1 و' + cap + ' ذهب لهذا الغرض.' });
      if (db.market.filter(l => l.sellerId === c.id).length >= WORLD.ECONOMY.marketMaxListingsPerChar)
        return send(p.ws, { t: 'event', kind: 'system', text: 'وصلت حد عروض السوق (' + WORLD.ECONOMY.marketMaxListingsPerChar + ').' });
      const fee = Math.max(1, Math.ceil(price * clampNum(db.settings.marketListingFeePct, 0, 20, WORLD.ECONOMY.marketListingFeePct) / 100));
      if (!burnGold(c, fee, 'market_listing_fee')) return send(p.ws, { t: 'event', kind: 'system', text: 'رسوم عرض السوق ' + fee + ' ذهب.' });
      c.inventory.splice(i, 1);
      db.market.push({ id: uid(), sellerId: c.id, sellerName: c.name, item, price,
        createdAt: now, expiresAt: now + WORLD.ECONOMY.marketDays * 24 * 3600 * 1000 });
      send(p.ws, { t: 'event', kind: 'system', text: 'عرضت ' + item.ar + ' بالسوق بـ' + price + ' ذهب (رسوم عرض ' + fee + '، ضريبة بيع ' + db.settings.marketTaxPct + '٪).' }); break; }
    case 'marketBuy': { if (!nearBuilding(c, 'general')) return send(p.ws, { t: 'event', kind: 'system', text: 'سوق اللاعبين عند المتجر العام.' });
      const li = db.market.findIndex(l => l.id === msg.id); if (li < 0) break;
      const listing = db.market[li];
      if (listing.sellerId === c.id) return send(p.ws, { t: 'event', kind: 'system', text: 'هذا عرضك، ألغه إذا تبغى ترجعه.' });
      const seller = db.characters[listing.sellerId]; if (!seller) { db.market.splice(li, 1); break; }
      const tax = Math.floor(listing.price * clampNum(db.settings.marketTaxPct, 0, 25, WORLD.ECONOMY.marketTaxPct) / 100);
      const net = listing.price - tax;
      if (!transferGold(c, seller, listing.price, tax)) return send(p.ws, { t: 'event', kind: 'system', text: 'ذهبك ما يكفي (' + listing.price + ').' });
      db.market.splice(li, 1);
      addItem(c, listing.item);
      send(p.ws, { t: 'event', kind: 'system', text: 'اشتريت ' + listing.item.ar + ' من السوق بـ' + listing.price + ' ذهب.' });
      const sellerP = [...players.values()].find(q => q.char.id === seller.id);
      if (sellerP) send(sellerP.ws, { t: 'event', kind: 'system', text: '💰 انباع ' + listing.item.ar + ' بالسوق: +' + net + ' ذهب بعد ضريبة ' + tax + '.' });
      break; }
    case 'marketCancel': { if (!nearBuilding(c, 'general')) break;
      const li = db.market.findIndex(l => l.id === msg.id && l.sellerId === c.id); if (li < 0) break;
      const listing = db.market.splice(li, 1)[0]; addItem(c, listing.item);
      send(p.ws, { t: 'event', kind: 'system', text: 'ألغيت عرض ' + listing.item.ar + ' ورجع لحقيبتك (رسوم العرض لا تُسترد).' }); break; }
    case 'buyMount': { if (!nearBuilding(c, 'stable')) return send(p.ws, { t: 'event', kind: 'system', text: 'اقترب من الإسطبل أولًا.' });
      const h = WORLD.HORSES.find(x => x.id === msg.id), f = WORLD.FLYING_MOUNTS.find(x => x.id === msg.id), pet = WORLD.PETS.find(x => x.id === msg.id);
      const owned = (h && c.horse === h.id) || (f && c.flyingOwned === f.id) || (pet && c.pet === pet.id);
      if (owned) return send(p.ws, { t: 'event', kind: 'system', text: 'عندك هذا أصلًا، ما انخصم شيء.' });
      if (h) { if (!burnGold(c, h.price, 'mount')) return send(p.ws, { t: 'event', kind: 'system', text: 'ذهبك ما يكفي (' + h.price + ').' });
        c.horse = h.id; horseProg(c); send(p.ws, { t: 'event', kind: 'system', text: '🐴 ' + h.ar + ' — مهارته: ' + h.skillAr + ' (تتطور مع الركوب، قفزة بزر G)' }); }
      else if (f) { if (!burnGold(c, f.price, 'mount')) return send(p.ws, { t: 'event', kind: 'system', text: 'ذهبك ما يكفي (' + f.price + ').' }); c.flyingOwned = f.id; }
      else if (pet) { if (!burnGold(c, pet.price, 'pet')) return send(p.ws, { t: 'event', kind: 'system', text: 'ذهبك ما يكفي (' + pet.price + ').' }); c.pet = pet.id; }
      break; }
    case 'mount': { if (msg.kind === 'horse') { if (!c.horse) return send(p.ws, { t: 'event', kind: 'system', text: 'لا حصان عندك — اشترِ من الإسطبل.' });
        c.mounted = c.mounted ? null : c.horse; c.flyingMount = null; }
      if (msg.kind === 'flying') { if (!c.flyingOwned) return send(p.ws, { t: 'event', kind: 'system', text: 'لا مخلوق طائر عندك — اشترِ من الإسطبل.' });
        c.flyingMount = c.flyingMount ? null : c.flyingOwned; c.mounted = null; } break; }
    case 'fishStart': { if (!nearWater(c)) return send(p.ws, { t: 'event', kind: 'system', text: 'اقترب من رصيف صيد أو ماء.' });
      if (!c.inventory.some(i => i.kind === 'rod')) return send(p.ws, { t: 'event', kind: 'system', text: 'تحتاج صنارة من المتجر العام.' });
      const bait = c.inventory.find(i => i.kind === 'bait');
      if (!bait) return send(p.ws, { t: 'event', kind: 'system', text: 'تحتاج طُعم صيد من المتجر العام (3 ذهب).' });
      if ((bait.qty || 1) > 1) bait.qty--; else c.inventory.splice(c.inventory.indexOf(bait), 1);
      p.fishBiteAt = now + irnd(1800, 5200); send(p.ws, { t: 'event', kind: 'fishing', text: 'رميت الصنارة… انتظر العضة!' });
      setTimeout(() => { if (p.fishBiteAt) send(p.ws, { t: 'event', kind: 'fishBite' }); }, p.fishBiteAt - now); break; }
    case 'fishCatch': { if (!p.fishBiteAt) return send(p.ws, { t: 'event', kind: 'system', text: 'ارمِ الصنارة أولًا بـF عند رصيف الصيد.' }); const delta = now - p.fishBiteAt; p.fishBiteAt = null;
      if (delta < -250 || delta > 900) return send(p.ws, { t: 'event', kind: 'system', text: delta < 0 ? 'سحبت بدري، هربت السمكة.' : 'تأخرت، هربت السمكة.' });
      const fish = pickWeighted(WORLD.FISH); const perfect = Math.abs(delta - 250) < 180;
      addItem(c, { id: uid(), kind: 'fish', fishId: fish.id, ar: fish.ar, rarity: fish.rarity, qty: 1 });
      send(p.ws, { t: 'event', kind: 'loot', text: (perfect ? 'صيد مثالي! ' : 'اصطدت: ') + fish.ar });
      DETAILS.statsOf(c).fishCaught++; questAdvance(p, 'fish'); gainXp(p, perfect ? 30 : 15); break; }
    case 'cook': { if (!nearFire(c)) return send(p.ws, { t: 'event', kind: 'system', text: 'اقترب من نار طبخ.' });
      const r = WORLD.RECIPES.find(x => x.id === msg.recipe);
      if (!r) return send(p.ws, { t: 'event', kind: 'system', text: 'وصفة غير معروفة.' });
      const need = Object.assign({}, r.needs); const consume = [];
      for (const [kind, qty] of Object.entries(need)) { let left = qty;
        for (const item of c.inventory) { const match = kind === 'fish_any' ? item.kind === 'fish' : item.kind === kind;
          if (match && left > 0) { const take = Math.min(left, item.qty || 1); consume.push([item, take]); left -= take; } }
        if (left > 0) return send(p.ws, { t: 'event', kind: 'system', text: 'مكونات ناقصة لـ' + r.ar }); }
      for (const [item, take] of consume) { if ((item.qty || 1) > take) item.qty -= take; else c.inventory.splice(c.inventory.indexOf(item), 1); }
      addItem(c, { id: uid(), kind: 'food', ar: r.ar, qty: 1, buff: r.buff, mult: r.mult, dur: r.dur, hunger: r.hunger });
      send(p.ws, { t: 'event', kind: 'loot', text: 'طبخت: ' + r.ar }); questAdvance(p, 'cook'); break; }
    case 'talentLearn': { const node = WORLD.talentNode(c.class, String(msg.node || ''));
      if (!node) return send(p.ws, { t: 'event', kind: 'system', text: 'موهبة غير معروفة لكلاسك.' });
      const ranks = normalizeTalents(c), rank = ranks[node.id] || 0;
      if (rank >= node.max) return send(p.ws, { t: 'event', kind: 'system', text: 'هذه الموهبة مكتملة.' });
      if (node.req && !(ranks[node.req] >= 1)) { const rn = WORLD.talentNode(c.class, node.req);
        return send(p.ws, { t: 'event', kind: 'system', text: '🔒 يتطلب تعلم «' + (rn ? rn.ar : node.req) + '» أولًا.' }); }
      if (talentSpent(c) >= WORLD.talentPointsForLevel(c.level))
        return send(p.ws, { t: 'event', kind: 'system', text: 'لا نقاط مواهب متاحة — ارفع لفلك.' });
      c.talents[node.id] = rank + 1;
      const stT = charStats(c); c.hp = Math.min(stT.maxHp, c.hp); c.mp = Math.min(stT.maxMp, c.mp);
      send(p.ws, { t: 'event', kind: 'system', text: '🌳 تعلمت «' + node.ar + '» رتبة ' + (rank + 1) + '/' + node.max });
      break; }
    case 'talentReset': { const spent = talentSpent(c);
      if (!spent) return send(p.ws, { t: 'event', kind: 'system', text: 'لا مواهب لإعادة تعيينها.' });
      const cost = WORLD.talentResetCost(c.level, spent);
      if (!burnGold(c, cost, 'talent_reset'))
        return send(p.ws, { t: 'event', kind: 'system', text: 'ذهبك لا يكفي لإعادة التعيين (' + cost + ' ذهب).' });
      c.talents = {};
      const stR = charStats(c); c.hp = Math.min(stR.maxHp, c.hp); c.mp = Math.min(stR.maxMp, c.mp);
      send(p.ws, { t: 'event', kind: 'system', text: '♻️ أعيد تعيين مواهبك مقابل ' + cost + ' ذهب — وزع نقاطك من جديد.' });
      break; }
    case 'statAlloc': { const def = WORLD.STATS.attrs.find(a => a.id === msg.stat);
      if (!def) return send(p.ws, { t: 'event', kind: 'system', text: 'خاصية غير معروفة.' });
      const amount = Math.max(1, Math.min(10, Math.floor(+msg.amount || 1)));
      const avail = WORLD.statPointsForLevel(c.level) - attrSpent(c);
      if (avail <= 0) return send(p.ws, { t: 'event', kind: 'system', text: 'لا نقاط خصائص متاحة — ارفع لفلك.' });
      const add = Math.min(amount, avail);
      const before = charStats(c);
      c.attrs[def.id] += add;
      const after = charStats(c);
      c.hp = Math.min(after.maxHp, c.hp + Math.max(0, after.maxHp - before.maxHp));
      c.mp = Math.min(after.maxMp, c.mp + Math.max(0, after.maxMp - before.maxMp));
      send(p.ws, { t: 'event', kind: 'system', text: def.icon + ' ' + def.ar + ' +' + add + ' (صارت ' + c.attrs[def.id] + ')' });
      break; }
    case 'statReset': { const spent = attrSpent(c);
      if (!spent) return send(p.ws, { t: 'event', kind: 'system', text: 'لا نقاط موزعة لإعادة توزيعها.' });
      const cost = WORLD.statResetCost(c.level, spent);
      if (!burnGold(c, cost, 'stat_reset'))
        return send(p.ws, { t: 'event', kind: 'system', text: 'ذهبك لا يكفي لإعادة التوزيع (' + cost + ' ذهب).' });
      c.attrs = { vit: 0, str: 0, int: 0, agi: 0 };
      const stS = charStats(c); c.hp = Math.min(stS.maxHp, c.hp); c.mp = Math.min(stS.maxMp, c.mp);
      send(p.ws, { t: 'event', kind: 'system', text: '♻️ أعيد توزيع خصائصك مقابل ' + cost + ' ذهب — وزع نقاطك من جديد.' });
      break; }
    case 'voice': { if ((c.mutedUntil || 0) > now) break; // admin mute covers voice too
      const q = [...players.values()].find(x => x.char.id === msg.to); if (!q) break;
      const sameParty = c.party && q.char.party === c.party;
      const near = q.char.map === c.map && dist(c, q.char) <= 760;
      if (!sameParty && !near) break; // proximity or party only
      if (JSON.stringify(msg.data || '').length > 30000) break;
      send(q.ws, { t: 'voice', from: c.id, data: msg.data }); break; }
    case 'adminAuth': { const okAuth = adminTokenValid(msg.adminToken);
      p.admin = okAuth || legacyAdmin(p.user); p.adminToken = okAuth ? msg.adminToken : null;
      p.adminUser = okAuth ? db.adminAccount.user : (p.admin ? p.user : null);
      send(p.ws, { t: 'adminAuth', ok: p.admin, admin: p.admin }); break; }
    case 'adminLogout': { if (p.adminToken) adminTokens.delete(p.adminToken);
      p.adminToken = null; p.admin = legacyAdmin(p.user); p.adminUser = p.admin ? p.user : null;
      send(p.ws, { t: 'adminAuth', ok: false, admin: p.admin }); break; }
    case 'admin': { if (p.admin && adminConfigured() && !adminTokenValid(p.adminToken)) p.admin = false;
      if (!p.admin) break;
      if (msg.action === 'settings') { if (typeof msg.hunger === 'boolean') db.settings.hunger = msg.hunger;
        if (msg.xpRate != null) db.settings.xpRate = clampNum(msg.xpRate, 0.1, 10, db.settings.xpRate);
        if (msg.dropRate != null) db.settings.dropRate = clampNum(msg.dropRate, 0.1, 10, db.settings.dropRate);
        if (msg.goldRate != null) db.settings.goldRate = clampNum(msg.goldRate, 0.1, 3, db.settings.goldRate);
        if (msg.marketTaxPct != null) db.settings.marketTaxPct = clampNum(msg.marketTaxPct, 0, 25, db.settings.marketTaxPct);
        if (msg.marketListingFeePct != null) db.settings.marketListingFeePct = clampNum(msg.marketListingFeePct, 0, 20, db.settings.marketListingFeePct); }
      if (msg.action === 'gold') mintGold(c, 1000, 'admin');
      if (msg.action === 'level') { c.level = Math.min(35, c.level + 1); }
      if (msg.action === 'spawnStone') spawnStone(c.map, c.x + 160, c.y);
      if (msg.action === 'teleport' && WORLD.MAPS[msg.map]) { const m = WORLD.MAPS[msg.map];
        teleportChar(p, msg.map, Number.isFinite(msg.x) ? msg.x : m.spawn.x, Number.isFinite(msg.y) ? msg.y : m.spawn.y); }
      if (msg.action === 'warStart') { war = { active: true, endsAt: now + Math.max(1, Math.min(120, msg.minutes || 15)) * 60000,
          scores: { red: 0, blue: 0, yellow: 0 }, points: {}, winner: null };
        broadcastAll({ t: 'chat', channel: 'system', from: 'النظام', text: '⚔️ بدأت حرب الممالك! سيطروا على نقاط ساحة الحرب.' }); }
      if (msg.action === 'warStop') endWar();
      if (msg.action === 'warReset') { war.scores = { red: 0, blue: 0, yellow: 0 }; war.points = {}; }
      auditAdmin(p.adminUser || p.user, 'panel_' + String(msg.action || 'unknown'), c,
        { settings: db.settings });
      send(p.ws, { t: 'event', kind: 'system', text: 'تم تنفيذ أمر المدير.' }); break; }
  }
  save();
}

// ---------- admin character management (tool; admin login required) ----------
// Every edit is validated server-side, bounded, and written to db.adminAudit
// (who/when/what, with before/after) so gold/item changes stay traceable.
const ADMIN_CHAR_LIMITS = { levelMax: 35, goldConfirmDelta: 100000, levelConfirmDelta: 10,
  banMaxMinutes: 30 * 24 * 60, muteMaxMinutes: 7 * 24 * 60, inventoryMaxSlots: 200,
  gearQtyMax: 20, stackQtyMax: WORLD.ECONOMY.stackCap };
function adminIdentity(req) {
  if (adminTokenValid(req.headers['x-admin-token']))
    return { user: db.adminAccount.user, via: 'adminAccount' };
  const u = tokenUser(req.headers['x-token']);
  if (legacyAdmin(u)) return { user: u, via: 'legacy' }; // only until owner account exists
  return null;
}
function auditAdmin(adminUser, action, c, details) {
  if (!Array.isArray(db.adminAudit)) db.adminAudit = [];
  db.adminAudit.push({ id: uid(), at: new Date().toISOString(), admin: adminUser || 'unknown',
    action, charId: c ? c.id : null, charName: c ? c.name : null, account: c ? c.account : null,
    details: details || {} });
  if (db.adminAudit.length > 1000) db.adminAudit.splice(0, db.adminAudit.length - 1000);
  saveNow(); // audit must survive an immediate restart
}
const adminEditHits = new Map(); // admin|ip -> timestamps (abuse brake)
function adminEditRateOk(req, ident) {
  const key = ident.user + '|' + clientIp(req), now = Date.now();
  const arr = (adminEditHits.get(key) || []).filter(t => now - t < 60000);
  arr.push(now); adminEditHits.set(key, arr); return arr.length <= 120;
}
function onlinePlayerOf(charId) { return [...players.values()].find(q => q.char.id === charId) || null; }
function adminCharSummary(c) {
  normalizeCharacterEconomy(c);
  return { id: c.id, name: c.name, account: c.account, class: c.class, gender: c.gender,
    kingdom: c.kingdom || (WORLD.MAPS[c.map] || {}).kingdom || 'red', level: c.level, xp: c.xp,
    gold: c.gold, map: c.map, mapAr: (WORLD.MAPS[c.map] || {}).ar || c.map,
    x: Math.round(c.x), y: Math.round(c.y), online: !!onlinePlayerOf(c.id),
    bannedUntil: c.bannedUntil || null, mutedUntil: c.mutedUntil || null,
    inventoryCount: c.inventory.length, warehouseCount: c.warehouse.length };
}
function adminCharDetail(c) {
  normalizeCharacterEconomy(c); normalizeTalents(c); normalizeAttrs(c);
  const st = charStats(c), clone = JSON.parse(JSON.stringify(c));
  return Object.assign(adminCharSummary(c), clone, {
    online: !!onlinePlayerOf(c.id),
    stats: { atk: st.atk, physAtk: st.physAtk, matk: st.matk, def: st.def,
      maxHp: st.maxHp, maxMp: st.maxMp, fistAtk: st.fistAtk, unarmed: st.unarmed },
    statPointsTotal: WORLD.statPointsForLevel(c.level),
    talentPointsTotal: WORLD.talentPointsForLevel(c.level) });
}
const ADMIN_ITEM_TEMPLATES = [
  { id: 'weapon', kind: 'weapon', ar: '⚔️ سلاح (ندرة/تطوير/لفل من اختيارك)', gear: true },
  { id: 'armor', kind: 'armor', ar: '🛡️ درع (ندرة/تطوير/لفل من اختيارك)', gear: true },
  { id: 'potion_hp', kind: 'potion_hp', ar: 'جرعة صحة' },
  { id: 'potion_hp_l', kind: 'potion_hp_l', ar: 'جرعة صحة كبيرة' },
  { id: 'potion_mp', kind: 'potion_mp', ar: 'جرعة مانا' },
  { id: 'herb', kind: 'herb', ar: 'أعشاب' },
  { id: 'meat', kind: 'meat', ar: 'لحم' },
  { id: 'bait', kind: 'bait', ar: 'طُعم صيد' },
  { id: 'rod', kind: 'rod', ar: 'صنارة صيد' },
].concat(WORLD.FISH.map(f => ({ id: 'fish:' + f.id, kind: 'fish', fishId: f.id,
    ar: '🐟 ' + f.ar, rarity: f.rarity })))
 .concat(WORLD.RECIPES.map(r => ({ id: 'food:' + r.id, kind: 'food', recipeId: r.id, ar: '🍲 ' + r.ar })));
function adminCatalog() {
  return { templates: ADMIN_ITEM_TEMPLATES, rarities: WORLD.RARITIES,
    classes: Object.values(WORLD.CLASSES).map(x => ({ id: x.id, ar: x.ar, icon: x.icon })),
    kingdoms: Object.values(WORLD.KINGDOMS).map(x => ({ id: x.id, ar: x.ar })),
    maps: Object.values(WORLD.MAPS).map(m => ({ id: m.id, ar: m.ar, kingdom: m.kingdom,
      w: m.w, h: m.h, spawn: m.spawn })),
    attrs: WORLD.STATS.attrs, talents: WORLD.TALENTS,
    horses: WORLD.HORSES.map(h => ({ id: h.id, ar: h.ar })),
    flyingMounts: WORLD.FLYING_MOUNTS.map(f => ({ id: f.id, ar: f.ar })),
    pets: WORLD.PETS.map(p => ({ id: p.id, ar: p.ar })), limits: ADMIN_CHAR_LIMITS,
    goldCap: WORLD.ECONOMY.goldCap };
}
function makeAdminItem(c, body) {
  const tpl = ADMIN_ITEM_TEMPLATES.find(t => t.id === body.template);
  if (!tpl) return { error: 'غرض غير معروف من قاعدة الأغراض.' };
  const qtyRaw = body.qty == null ? 1 : Number(body.qty);
  if (!Number.isInteger(qtyRaw) || qtyRaw < 1) return { error: 'الكمية لازم تكون عددًا صحيحًا من 1.' };
  if (tpl.gear) {
    if (qtyRaw > ADMIN_CHAR_LIMITS.gearQtyMax)
      return { error: 'العتاد بحد أقصى ' + ADMIN_CHAR_LIMITS.gearQtyMax + ' بالمرة الواحدة.' };
    const rarity = WORLD.RARITIES.find(r => r.id === (body.rarity || 'common'));
    if (!rarity) return { error: 'ندرة غير معروفة.' };
    const plus = body.plus == null ? 0 : Number(body.plus);
    if (!Number.isInteger(plus) || plus < 0 || plus > 9) return { error: 'مستوى التطوير بين +0 و+9.' };
    const lvl = body.itemLevel == null ? c.level : Number(body.itemLevel);
    if (!Number.isInteger(lvl) || lvl < 1 || lvl > ADMIN_CHAR_LIMITS.levelMax)
      return { error: 'لفل الغرض بين 1 و' + ADMIN_CHAR_LIMITS.levelMax + '.' };
    const names = tpl.kind === 'weapon'
      ? ['سيف الحقول', 'نصل الفجر', 'سيف الغابة', 'نصل النهر', 'سيف الحارس', 'عصا النجوم', 'عصا اللهب', 'صولجان القمر']
      : ['درع ' + (WORLD.KINGDOMS[c.kingdom] || WORLD.KINGDOMS.red).ar];
    const name = names.includes(body.name) ? body.name : names[0];
    const items = [];
    for (let i = 0; i < qtyRaw; i++) {
      const item = tpl.kind === 'weapon'
        ? { id: uid(), kind: 'weapon', ar: name, rarity: rarity.id, plus, durability: 100, maxDurability: 100,
            atk: Math.max(1, Math.round((8 + lvl * 2.2) * rarity.mult * Math.pow(1.12, plus))) }
        : { id: uid(), kind: 'armor', ar: name, rarity: rarity.id, plus, durability: 100, maxDurability: 100,
            def: Math.max(1, Math.round((4 + lvl * 1.1) * rarity.mult * Math.pow(1.08, plus))) };
      item.price = WORLD.canonicalItemValue(item); items.push(item);
    }
    return { items, tpl, needsConfirm: rarity.id === 'legendary' || plus >= 7 ||
      items.reduce((a, i) => a + i.price, 0) > 50000 };
  }
  if (qtyRaw > ADMIN_CHAR_LIMITS.stackQtyMax)
    return { error: 'الكمية بحد أقصى ' + ADMIN_CHAR_LIMITS.stackQtyMax + '.' };
  let item;
  if (tpl.kind === 'fish') { const f = WORLD.FISH.find(x => x.id === tpl.fishId);
    item = { id: uid(), kind: 'fish', fishId: f.id, ar: f.ar, rarity: f.rarity, qty: qtyRaw }; }
  else if (tpl.kind === 'food') { const r = WORLD.RECIPES.find(x => x.id === tpl.recipeId);
    item = { id: uid(), kind: 'food', ar: r.ar, qty: qtyRaw, buff: r.buff, mult: r.mult, dur: r.dur, hunger: r.hunger }; }
  else item = { id: uid(), kind: tpl.kind, ar: tpl.ar, qty: qtyRaw };
  item.price = WORLD.canonicalItemValue(item);
  return { items: [item], tpl, needsConfirm: qtyRaw > 99 || item.price * qtyRaw > 50000 };
}
function intIn(v, lo, hi) { const n = Number(v); return Number.isInteger(n) && n >= lo && n <= hi ? n : null; }
// Validate + apply a character settings edit atomically. Returns {error,status}
function adminUpdateCharacter(ident, c, body) {
  normalizeCharacterEconomy(c); normalizeTalents(c); normalizeAttrs(c);
  const before = { name: c.name, class: c.class, gender: c.gender, kingdom: c.kingdom,
    level: c.level, xp: c.xp, gold: c.gold, attrs: Object.assign({}, c.attrs),
    talents: Object.assign({}, c.talents), map: c.map, x: Math.round(c.x), y: Math.round(c.y),
    hp: Math.round(c.hp), mp: Math.round(c.mp), hunger: Math.round(c.hunger),
    horse: c.horse, flyingOwned: c.flyingOwned, pet: c.pet,
    warehouseCapacity: c.warehouseCapacity, bannedUntil: c.bannedUntil || null,
    mutedUntil: c.mutedUntil || null };
  const next = Object.assign({}, before);
  const err = (status, error, extra) => Object.assign({ status, error }, extra || {});
  if (body.name != null) { const name = String(body.name).trim().slice(0, 20);
    if (!name) return err(400, 'اسم الشخصية ما يكون فارغًا.');
    if (Object.values(db.characters).some(x => x.id !== c.id && x.name === name))
      return err(409, 'الاسم مستخدم لشخصية ثانية.');
    next.name = name; }
  if (body.class != null) { if (!WORLD.CLASSES[body.class]) return err(400, 'كلاس غير معروف.');
    next.class = body.class; }
  if (body.gender != null) { if (!['male', 'female'].includes(body.gender)) return err(400, 'الجنس ذكر أو أنثى.');
    next.gender = body.gender; }
  if (body.kingdom != null) { if (!WORLD.KINGDOMS[body.kingdom]) return err(400, 'مملكة غير معروفة.');
    next.kingdom = body.kingdom; }
  if (body.level != null) { const v = intIn(body.level, 1, ADMIN_CHAR_LIMITS.levelMax);
    if (v == null) return err(400, 'اللفل بين 1 و' + ADMIN_CHAR_LIMITS.levelMax + '.'); next.level = v; }
  if (body.xp != null) { const v = intIn(body.xp, 0, next.level * 120 - 1);
    if (v == null) return err(400, 'الخبرة بين 0 و' + (next.level * 120 - 1) + ' للفل ' + next.level + '.');
    next.xp = v; } else next.xp = Math.min(c.xp, next.level * 120 - 1);
  if (body.gold != null) { const v = intIn(body.gold, 0, WORLD.ECONOMY.goldCap);
    if (v == null) return err(400, 'الذهب بين 0 و' + WORLD.ECONOMY.goldCap + '.'); next.gold = v; }
  if (body.attrs != null) { if (typeof body.attrs !== 'object') return err(400, 'الخصائص غير صالحة.');
    const attrs = {}; let total = 0;
    for (const a of WORLD.STATS.attrs) { const v = body.attrs[a.id] == null ? 0
        : intIn(body.attrs[a.id], 0, WORLD.statPointsForLevel(next.level));
      if (v == null) return err(400, 'خاصية ' + a.ar + ' خارج الحد.');
      attrs[a.id] = v; total += v; }
    if (total > WORLD.statPointsForLevel(next.level))
      return err(400, 'مجموع الخصائص ' + total + ' يتجاوز نقاط لفل ' + next.level +
        ' (' + WORLD.statPointsForLevel(next.level) + ').');
    next.attrs = attrs; }
  else { // level lowered: trim attrs to the new budget instead of breaking the char
    const probe = Object.assign({}, c, { level: next.level }); next.attrs = normalizeAttrs(probe); }
  if (body.talents != null) { if (typeof body.talents !== 'object') return err(400, 'المواهب غير صالحة.');
    const talents = {}; let total = 0;
    for (const branch of WORLD.TALENTS[next.class] || []) for (const node of branch.nodes) {
      const v = body.talents[node.id] == null ? 0 : intIn(body.talents[node.id], 0, node.max);
      if (v == null) return err(400, 'رتبة موهبة «' + node.ar + '» بين 0 و' + node.max + '.');
      if (v > 0 && node.req && !(talents[node.req] >= 1))
        return err(400, 'موهبة «' + node.ar + '» تتطلب «' +
          (WORLD.talentNode(next.class, node.req) || {}).ar + '» أولًا.');
      if (v > 0) talents[node.id] = v; total += v; }
    const unknown = Object.keys(body.talents).filter(id => !WORLD.talentNode(next.class, id));
    if (unknown.length) return err(400, 'مواهب لا تخص هذا الكلاس: ' + unknown.join(', '));
    if (total > WORLD.talentPointsForLevel(next.level))
      return err(400, 'مجموع المواهب ' + total + ' يتجاوز نقاط لفل ' + next.level +
        ' (' + WORLD.talentPointsForLevel(next.level) + ').');
    next.talents = talents; }
  else if (next.class !== c.class) next.talents = {}; // old-class talents do not carry over
  else { const probe = Object.assign({}, c, { level: next.level }); next.talents = normalizeTalents(probe); }
  if (body.map != null) { if (!WORLD.MAPS[body.map]) return err(400, 'خريطة غير معروفة.');
    next.map = body.map;
    if (body.x == null && body.y == null) { next.x = WORLD.MAPS[next.map].spawn.x; next.y = WORLD.MAPS[next.map].spawn.y; } }
  const mapDef = WORLD.MAPS[next.map];
  if (body.x != null) { const v = intIn(body.x, 25, mapDef.w - 25);
    if (v == null) return err(400, 'إحداثي X بين 25 و' + (mapDef.w - 25) + ' لهذه الخريطة.'); next.x = v; }
  if (body.y != null) { const v = intIn(body.y, 25, mapDef.h - 25);
    if (v == null) return err(400, 'إحداثي Y بين 25 و' + (mapDef.h - 25) + ' لهذه الخريطة.'); next.y = v; }
  next.x = Math.max(25, Math.min(mapDef.w - 25, Math.round(next.x)));
  next.y = Math.max(25, Math.min(mapDef.h - 25, Math.round(next.y)));
  const probeStats = charStats(Object.assign({}, c, { class: next.class, level: next.level,
    attrs: next.attrs, talents: next.talents }));
  if (body.hp != null) { const v = intIn(body.hp, 1, probeStats.maxHp);
    if (v == null) return err(400, 'الحياة بين 1 و' + probeStats.maxHp + '.'); next.hp = v; }
  else next.hp = Math.max(1, Math.min(probeStats.maxHp, Math.round(c.hp) || probeStats.maxHp));
  if (body.mp != null) { const v = intIn(body.mp, 0, probeStats.maxMp);
    if (v == null) return err(400, 'المانا بين 0 و' + probeStats.maxMp + '.'); next.mp = v; }
  else next.mp = Math.max(0, Math.min(probeStats.maxMp, Math.round(c.mp)));
  if (body.hunger != null) { const v = intIn(body.hunger, 0, 100);
    if (v == null) return err(400, 'الجوع بين 0 و100.'); next.hunger = v; }
  if (body.horse !== undefined) { if (body.horse && !WORLD.HORSES.some(h => h.id === body.horse))
      return err(400, 'حصان غير معروف.'); next.horse = body.horse || null; }
  if (body.flyingOwned !== undefined) { if (body.flyingOwned && !WORLD.FLYING_MOUNTS.some(f => f.id === body.flyingOwned))
      return err(400, 'مخلوق طائر غير معروف.'); next.flyingOwned = body.flyingOwned || null; }
  if (body.pet !== undefined) { if (body.pet && !WORLD.PETS.some(p => p.id === body.pet))
      return err(400, 'حيوان كتف غير معروف.'); next.pet = body.pet || null; }
  if (body.warehouseCapacity != null) { const v = intIn(body.warehouseCapacity,
      WORLD.ECONOMY.warehouseBaseSlots, WORLD.ECONOMY.warehouseMaxSlots);
    if (v == null) return err(400, 'سعة المستودع بين ' + WORLD.ECONOMY.warehouseBaseSlots +
      ' و' + WORLD.ECONOMY.warehouseMaxSlots + '.'); next.warehouseCapacity = v; }
  if (body.banMinutes != null) { const v = intIn(body.banMinutes, 0, ADMIN_CHAR_LIMITS.banMaxMinutes);
    if (v == null) return err(400, 'الحظر بين 0 و' + ADMIN_CHAR_LIMITS.banMaxMinutes + ' دقيقة (30 يومًا).');
    next.bannedUntil = v ? Date.now() + v * 60000 : null; }
  if (body.muteMinutes != null) { const v = intIn(body.muteMinutes, 0, ADMIN_CHAR_LIMITS.muteMaxMinutes);
    if (v == null) return err(400, 'الكتم بين 0 و' + ADMIN_CHAR_LIMITS.muteMaxMinutes + ' دقيقة (7 أيام).');
    next.mutedUntil = v ? Date.now() + v * 60000 : null; }
  const bigGold = Math.abs(next.gold - before.gold) > ADMIN_CHAR_LIMITS.goldConfirmDelta;
  const bigLevel = Math.abs(next.level - before.level) > ADMIN_CHAR_LIMITS.levelConfirmDelta;
  const longBan = body.banMinutes > 7 * 24 * 60;
  if ((bigGold || bigLevel || longBan) && body.confirm !== true)
    return err(409, 'تعديل كبير يحتاج تأكيدًا: ' +
      [bigGold ? 'ذهب ' + before.gold + ' ← ' + next.gold : '',
       bigLevel ? 'لفل ' + before.level + ' ← ' + next.level : '',
       longBan ? 'حظر أكثر من 7 أيام' : ''].filter(Boolean).join('، ') + '.',
      { needsConfirm: true });
  // apply (gold through economy mint/burn so stats stay honest)
  const goldDelta = next.gold - c.gold;
  Object.assign(c, { name: next.name, class: next.class, gender: next.gender, kingdom: next.kingdom,
    level: next.level, xp: next.xp, attrs: next.attrs, talents: next.talents, map: next.map,
    x: next.x, y: next.y, hp: next.hp, mp: next.mp, hunger: next.hunger, horse: next.horse,
    flyingOwned: next.flyingOwned, pet: next.pet, warehouseCapacity: next.warehouseCapacity,
    bannedUntil: next.bannedUntil, mutedUntil: next.mutedUntil });
  if (c.horse) horseProg(c);
  if (!c.horse || c.mounted !== c.horse) c.mounted = null;
  if (!c.flyingOwned || c.flyingMount !== c.flyingOwned) c.flyingMount = null;
  if (c.hp > 0) { c.dead = false; c.deadAt = null; }
  if (goldDelta > 0) mintGold(c, goldDelta, 'admin_character');
  else if (goldDelta < 0) burnGold(c, -goldDelta, 'admin_character');
  const online = onlinePlayerOf(c.id);
  if (online) { online.moveBudget = 180; online.lastMoveAt = Date.now();
    send(online.ws, { t: 'event', kind: 'system', text: '🛠️ حدّث مدير السيرفر بيانات شخصيتك.' });
    if (c.bannedUntil && c.bannedUntil > Date.now()) {
      send(online.ws, { t: 'error', text: '🚫 حظرك مدير السيرفر مؤقتًا حتى ' +
        new Date(c.bannedUntil).toLocaleString('ar-SA') + '.' });
      setTimeout(() => { try { online.ws.destroy(); } catch (e) {} }, 50); } }
  auditAdmin(ident.user, 'character_update', c, { before, after: Object.assign({}, next,
    { gold: c.gold }) });
  saveNow();
  return { character: adminCharDetail(c) };
}

// ---------- HTTP API + static ----------
const SEC_HEADERS = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ws: wss:; media-src 'self' blob:" };
function json(res, code, obj) { res.writeHead(code, Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, SEC_HEADERS)); res.end(JSON.stringify(obj)); }
const MAX_BODY = 16384;
function readBody(req) { return new Promise(r => { let b = '', tooLarge = false;
  req.on('data', d => { if (b.length <= MAX_BODY) b += d; if (b.length > MAX_BODY) tooLarge = true; });
  req.on('end', () => { if (tooLarge) return r({ __tooLarge: true }); try { r(JSON.parse(b || '{}')); } catch (e) { r({}); } });
  req.on('error', () => r({ __tooLarge: tooLarge })); }); }
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.glb': 'model/gltf-binary' };
// ---------- game updates ----------
const CLIENT_ASSETS = ['client/index.html', 'client/game.js', 'client/details.js', 'client/style.css', 'client/details.css', 'client/steamdeck.js', 'client/steamdeck.css', 'client/oled.js', 'client/oled.css', 'client/graphics.js', 'client/graphics.css', 'client/three.min.js', 'client/three3d.js', 'client/world3d.js', 'client/three3d.css', 'client/manifest.webmanifest',
  ...['village.glb', 'nature.glb', 'bark-oak.webp', 'bark-pine.webp', 'leaf-oak.webp', 'leaf-pine.webp'].map(f => 'client/assets/world/' + f),
  'client/icon.svg', 'client/icon-192.png', 'client/icon-512.png', 'client/sw.js', 'shared/world.js', 'shared/details.js', 'shared/version.js'];
const MAP_SINCE = '3.3.0'; // first version that knows the current map coordinates
function cmpVersion(a, b) { const pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) { if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0); } return 0; }
function currentUpdate() { // published update wins; never below the code version
  const u = db.update || {};
  const base = cmpVersion(u.version || '0', GAME_VERSION) >= 0
    ? { version: u.version, notes: u.notes || '', publishedAt: u.publishedAt || null }
    : { version: GAME_VERSION, notes: GAME_UPDATE_NOTES, publishedAt: null };
  // forced-update floor: clients below minVersion may not enter the game
  let minVersion = /^\d+\.\d+\.\d+$/.test(u.minVersion || '') && cmpVersion(u.minVersion, '0.0.0') > 0 ? u.minVersion : null;
  if (minVersion && cmpVersion(minVersion, base.version) > 0) minVersion = base.version;
  return Object.assign(base, { minVersion }); }
const hashCache = new Map(); // file -> { stamp, hash }: the models are too big to hash on every version check
function assetHashes() { const out = {};
  for (const f of CLIENT_ASSETS) { try { const full = path.join(ROOT, f), st = fs.statSync(full), stamp = st.mtimeMs + ':' + st.size;
    let known = hashCache.get(f);
    if (!known || known.stamp !== stamp) hashCache.set(f, known = { stamp,
      hash: crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex').slice(0, 12) });
    out['/' + f.replace('client/', '')] = known.hash; } catch (e) {} }
  return out; }
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/api/version' && req.method === 'GET') { // public: clients check before login
    const u = currentUpdate();
    res.setHeader('Cache-Control', 'no-store');
    return json(res, 200, { version: u.version, notes: u.notes, publishedAt: u.publishedAt,
      minVersion: u.minVersion, codeVersion: GAME_VERSION, assets: assetHashes() }); }
  if (url.pathname === '/sw.js') { // inject published version so publishing changes the SW file
    const body = fs.readFileSync(path.join(ROOT, 'client', 'sw.js'), 'utf8')
      .replaceAll('__GAME_VERSION__', currentUpdate().version);
    res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache',
      'Service-Worker-Allowed': '/' });
    return res.end(body); }
  if (url.pathname === '/api/register' && req.method === 'POST') { const body = await readBody(req);
    if (body.__tooLarge) return json(res, 413, { error: 'طلب كبير جدًا.' });
    const { user, pass } = body;
    if (!user || typeof user !== 'string' || user.length < 3 || user.length > 24 || !pass || pass.length < 10)
      return json(res, 400, { error: 'اسم مستخدم 3-24 حرفًا وكلمة مرور 10+ أحرف.' });
    if (db.accounts[user]) return json(res, 409, { error: 'الحساب موجود.' });
    if (adminConfigured() && user === db.adminAccount.user)
      return json(res, 409, { error: 'الاسم محجوز لحساب مدير السيرفر.' });
    const salt = crypto.randomBytes(16).toString('hex');
    // legacy only until the owner creates the independent admin account
    const admin = !adminConfigured() &&
      (Object.keys(db.accounts).length === 0 || user === process.env.ADMIN_USER);
    db.accounts[user] = { salt, hash: hashPw(pass, salt), scrypt: { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p }, admin }; saveNow();
    return json(res, 200, { token: issueToken(user), admin }); }
  if (url.pathname === '/api/login' && req.method === 'POST') { const body = await readBody(req);
    if (body.__tooLarge) return json(res, 413, { error: 'طلب كبير جدًا.' });
    const { user, pass } = body; const key = String(user || '') + '|' + clientIp(req);
    const rec = loginFails.get(key);
    if (rec && rec.lockUntil > Date.now()) return json(res, 429, { error: 'محاولات كثيرة، انتظر ثم حاول.' });
    const acc = db.accounts[user];
    if (!acc || !verifyPw(pass || '', acc)) {
      const r2 = rec || { count: 0, lockUntil: 0 }; r2.count++;
      if (r2.count >= 5) { r2.lockUntil = Date.now() + LOGIN_LOCK_MS; r2.count = 0; }
      loginFails.set(key, r2);
      return json(res, 401, { error: 'بيانات دخول غير صحيحة.' }); }
    loginFails.delete(key);
    if (!acc.scrypt) { acc.salt = crypto.randomBytes(16).toString('hex'); // rehash legacy on login
      acc.hash = hashPw(pass, acc.salt); acc.scrypt = { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p }; save(); }
    return json(res, 200, { token: issueToken(user), admin: legacyAdmin(user) }); }
  if (url.pathname === '/api/admin/status' && req.method === 'GET')
    return json(res, 200, { configured: adminConfigured(), setupRequired: !adminConfigured(),
      authed: adminTokenValid(req.headers['x-admin-token']) });
  if (url.pathname === '/api/admin/setup' && req.method === 'POST') { const body = await readBody(req);
    if (body.__tooLarge) return json(res, 413, { error: 'طلب كبير جدًا.' });
    if (adminConfigured()) return json(res, 409, { error: 'حساب المدير موجود أصلًا. سجل دخولك به.' });
    const key = 'admin-setup|' + clientIp(req);
    if (lockCheck(key)) return json(res, 429, { error: 'محاولات كثيرة، انتظر ثم حاول.' });
    const legacyUser = tokenUser(req.headers['x-token']);
    if (!setupCodeOk(body.setupCode) && !legacyAdmin(legacyUser)) {
      lockFail(key, ADMIN_LOCK_MS);
      return json(res, 403, { error: 'رمز الإعداد غير صحيح. تلقاه في طرفية السيرفر، أو سجل دخولك بحساب المدير الحالي أولًا.' }); }
    const { user, pass } = body;
    if (!user || typeof user !== 'string' || user.length < 3 || user.length > 24 || !pass || pass.length < 12)
      return json(res, 400, { error: 'اسم مستخدم للمدير 3-24 حرفًا وكلمة مرور 12+ حرفًا.' });
    createAdminAccount(user, pass); adminSetupCodeHash = null; loginFails.delete(key);
    console.log('🛠️  Admin account created; player-account admin rights revoked.');
    return json(res, 200, { ok: true, adminToken: issueAdminToken(), user, expiresInMs: ADMIN_TOKEN_TTL_MS }); }
  if (url.pathname === '/api/admin/login' && req.method === 'POST') { const body = await readBody(req);
    if (body.__tooLarge) return json(res, 413, { error: 'طلب كبير جدًا.' });
    const key = 'admin:' + String(body.user || '') + '|' + clientIp(req);
    if (lockCheck(key)) return json(res, 429, { error: 'محاولات كثيرة، انتظر ثم حاول.' });
    const acc = adminConfigured() && body.user === db.adminAccount.user ? db.adminAccount : null;
    // verify against a dummy when unknown so timing does not reveal the username
    const okLogin = acc ? verifyPw(body.pass || '', acc)
      : (hashPw(body.pass || '', '0'.repeat(32), ADMIN_SCRYPT), false);
    if (!okLogin) { lockFail(key, ADMIN_LOCK_MS);
      return json(res, 401, { error: adminConfigured() ? 'بيانات دخول المدير غير صحيحة.' : 'ما أنشئ حساب المدير بعد. أنشئه من أداة المدير أولًا.' }); }
    loginFails.delete(key);
    return json(res, 200, { ok: true, adminToken: issueAdminToken(), user: acc.user, expiresInMs: ADMIN_TOKEN_TTL_MS }); }
  if (url.pathname === '/api/admin/logout' && req.method === 'POST') {
    adminTokens.delete(req.headers['x-admin-token']);
    return json(res, 200, { ok: true }); }
  if (url.pathname === '/api/admin/change-password' && req.method === 'POST') { const body = await readBody(req);
    if (body.__tooLarge) return json(res, 413, { error: 'طلب كبير جدًا.' });
    if (!adminTokenValid(req.headers['x-admin-token']))
      return json(res, 401, { error: 'سجل دخول المدير أولًا.' });
    if (!body.newPass || body.newPass.length < 12)
      return json(res, 400, { error: 'كلمة المرور الجديدة 12+ حرفًا.' });
    if (!verifyPw(body.currentPass || '', db.adminAccount))
      return json(res, 401, { error: 'كلمة المرور الحالية غير صحيحة.' });
    const salt = crypto.randomBytes(16).toString('hex');
    db.adminAccount.salt = salt; db.adminAccount.hash = hashPw(body.newPass, salt, ADMIN_SCRYPT);
    db.adminAccount.scrypt = { N: ADMIN_SCRYPT.N, r: ADMIN_SCRYPT.r, p: ADMIN_SCRYPT.p };
    db.adminAccount.updatedAt = new Date().toISOString(); saveNow();
    adminTokens.clear(); // every admin session ends; caller gets a fresh one
    return json(res, 200, { ok: true, adminToken: issueAdminToken(), expiresInMs: ADMIN_TOKEN_TTL_MS }); }
  if (url.pathname === '/api/admin/publish-update' && req.method === 'POST') {
    const pubUser = tokenUser(req.headers['x-token']);
    if (!adminTokenValid(req.headers['x-admin-token']) && !legacyAdmin(pubUser))
      return json(res, (pubUser || req.headers['x-admin-token']) ? 403 : 401,
        { error: adminConfigured() ? 'النشر لحساب مدير السيرفر فقط. سجل دخولك من أداة المدير.' : 'للمدير فقط.' });
      const pubBody = await readBody(req); if (pubBody.__tooLarge) return json(res, 413, { error: 'طلب كبير جدًا.' }); const { version, notes, minVersion } = pubBody;
      if (!/^\d+\.\d+\.\d+$/.test(version || '')) return json(res, 400, { error: 'رقم إصدار بصيغة 1.2.3.' });
      if (cmpVersion(version, currentUpdate().version) <= 0)
        return json(res, 400, { error: 'الإصدار الجديد لازم يكون أعلى من الحالي ' + currentUpdate().version });
      // minVersion: forced-update floor. Omitted = keep previous floor; '0.0.0' clears it.
      let minV = currentUpdate().minVersion;
      if (minVersion !== undefined && minVersion !== null && minVersion !== '') {
        if (!/^\d+\.\d+\.\d+$/.test(minVersion)) return json(res, 400, { error: 'الحد الأدنى للإصدار بصيغة 1.2.3.' });
        if (cmpVersion(minVersion, version) > 0)
          return json(res, 400, { error: 'الحد الأدنى ما يقدر يكون أعلى من الإصدار المنشور ' + version });
        minV = cmpVersion(minVersion, '0.0.0') > 0 ? minVersion : null; }
      db.update = { version, notes: String(notes || '').slice(0, 1000), minVersion: minV, publishedAt: new Date().toISOString() };
      saveNow(); // a published update must survive an immediate restart
      broadcastAll({ t: 'update', version, notes: db.update.notes, minVersion: minV }); // notify players in-game now
      return json(res, 200, { ok: true, update: db.update }); }
  // ---- admin character management API (admin login required) ----
  if (url.pathname.startsWith('/api/admin/characters') || url.pathname === '/api/admin/catalog' ||
      url.pathname === '/api/admin/audit') {
    const ident = adminIdentity(req);
    if (!ident) return json(res, 401, { error: adminConfigured()
      ? 'إدارة الشخصيات لحساب مدير السيرفر فقط. سجل دخولك من أداة المدير.'
      : 'إدارة الشخصيات للمدير فقط — أنشئ حساب المدير من الأداة أولًا.' });
    if (url.pathname === '/api/admin/catalog' && req.method === 'GET')
      return json(res, 200, { catalog: adminCatalog() });
    if (url.pathname === '/api/admin/audit' && req.method === 'GET') {
      const limit = Math.max(1, Math.min(200, Math.floor(+url.searchParams.get('limit')) || 50));
      return json(res, 200, { audit: (db.adminAudit || []).slice(-limit).reverse() }); }
    if (url.pathname === '/api/admin/characters' && req.method === 'GET') {
      const q = (url.searchParams.get('q') || '').trim().toLowerCase();
      const cls = url.searchParams.get('class') || '', king = url.searchParams.get('kingdom') || '';
      const mapF = url.searchParams.get('map') || '';
      const lvlMin = url.searchParams.get('levelMin'), lvlMax = url.searchParams.get('levelMax');
      const onlineOnly = url.searchParams.get('online') === '1';
      let list = Object.values(db.characters).map(adminCharSummary);
      if (q) list = list.filter(c => c.name.toLowerCase().includes(q) ||
        String(c.account).toLowerCase().includes(q) || c.id.toLowerCase().includes(q));
      if (cls) list = list.filter(c => c.class === cls);
      if (king) list = list.filter(c => c.kingdom === king);
      if (mapF) list = list.filter(c => c.map === mapF);
      if (lvlMin !== null && lvlMin !== '') list = list.filter(c => c.level >= +lvlMin);
      if (lvlMax !== null && lvlMax !== '') list = list.filter(c => c.level <= +lvlMax);
      if (onlineOnly) list = list.filter(c => c.online);
      list.sort((a, b) => b.level - a.level || a.name.localeCompare(b.name));
      return json(res, 200, { characters: list.slice(0, 500), total: list.length }); }
    const charMatch = url.pathname.match(/^\/api\/admin\/characters\/([A-Za-z0-9_-]+)(\/.*)?$/);
    if (!charMatch) return json(res, 404, { error: 'غير موجود.' });
    const target = db.characters[charMatch[1]];
    if (!target) return json(res, 404, { error: 'الشخصية غير موجودة.' });
    const sub = charMatch[2] || '';
    if (sub === '' && req.method === 'GET')
      return json(res, 200, { character: adminCharDetail(target) });
    if (req.method !== 'POST') return json(res, 405, { error: 'طريقة غير مدعومة.' });
    if (!adminEditRateOk(req, ident))
      return json(res, 429, { error: 'تعديلات كثيرة بسرعة — انتظر دقيقة.' });
    const body = await readBody(req);
    if (body.__tooLarge) return json(res, 413, { error: 'طلب كبير جدًا.' });
    if (sub === '/update') {
      const r = adminUpdateCharacter(ident, target, body);
      if (r.error) return json(res, r.status || 400,
        { error: r.error, needsConfirm: !!r.needsConfirm });
      return json(res, 200, { ok: true, character: r.character }); }
    if (sub === '/items') { // add item(s) from the catalog to the bag
      const made = makeAdminItem(target, body);
      if (made.error) return json(res, 400, { error: made.error });
      if (made.needsConfirm && body.confirm !== true)
        return json(res, 409, { error: 'غرض نادر/قوي أو كمية كبيرة — يحتاج تأكيدًا قبل الإضافة.',
          needsConfirm: true });
      normalizeCharacterEconomy(target);
      if (target.inventory.length + made.items.length > ADMIN_CHAR_LIMITS.inventoryMaxSlots)
        return json(res, 400, { error: 'حقيبة الشخصية ممتلئة (حد ' +
          ADMIN_CHAR_LIMITS.inventoryMaxSlots + ' خانة).' });
      for (const item of made.items) addItem(target, item);
      auditAdmin(ident.user, 'character_item_add', target,
        { template: body.template, items: made.items.map(i => ({ id: i.id, kind: i.kind, ar: i.ar,
          rarity: i.rarity || null, plus: i.plus || 0, qty: i.qty || 1, price: i.price })) });
      saveNow();
      const online = onlinePlayerOf(target.id);
      if (online) send(online.ws, { t: 'event', kind: 'loot',
        text: '🛠️ أضاف مدير السيرفر لحقيبتك: ' + made.items[0].ar +
          (made.items.length > 1 ? ' ×' + made.items.length : '') });
      return json(res, 200, { ok: true, added: made.items, character: adminCharDetail(target) }); }
    if (sub === '/items/delete') {
      if (body.confirm !== true)
        return json(res, 409, { error: 'حذف غرض يحتاج تأكيدًا صريحًا.', needsConfirm: true });
      normalizeCharacterEconomy(target);
      const where = body.where === 'warehouse' ? 'warehouse' : 'inventory';
      let removed = null;
      if (body.where === 'equipment') {
        const slot = body.slot === 'armor' ? 'armor' : 'weapon';
        removed = target.equipment[slot];
        if (!removed || (body.itemId && removed.id !== body.itemId))
          return json(res, 404, { error: 'لا عتاد مجهز بهذه الخانة.' });
        target.equipment[slot] = null;
      } else {
        const i = target[where].findIndex(x => x.id === body.itemId);
        if (i < 0) return json(res, 404, { error: 'الغرض غير موجود بـ' +
          (where === 'warehouse' ? 'المستودع.' : 'الحقيبة.') });
        const item = target[where][i];
        const qty = body.qty == null ? (item.qty || 1) : intIn(body.qty, 1, item.qty || 1);
        if (qty == null) return json(res, 400, { error: 'كمية حذف غير صالحة.' });
        removed = Object.assign({}, item, { qty });
        if ((item.qty || 1) > qty) item.qty -= qty; else target[where].splice(i, 1);
      }
      auditAdmin(ident.user, 'character_item_delete', target,
        { where: body.where || 'inventory', item: { id: removed.id, kind: removed.kind,
          ar: removed.ar, rarity: removed.rarity || null, plus: removed.plus || 0,
          qty: removed.qty || 1, price: removed.price } });
      saveNow();
      return json(res, 200, { ok: true, removed, character: adminCharDetail(target) }); }
    if (sub === '/equip' || sub === '/unequip') {
      normalizeCharacterEconomy(target);
      if (sub === '/equip') {
        const i = target.inventory.findIndex(x => x.id === body.itemId);
        if (i < 0) return json(res, 404, { error: 'الغرض مو بحقيبة الشخصية.' });
        const item = target.inventory[i];
        if (item.kind !== 'weapon' && item.kind !== 'armor')
          return json(res, 400, { error: item.ar + ' ما يتجهز.' });
        const old = target.equipment[item.kind];
        target.equipment[item.kind] = item; target.inventory.splice(i, 1);
        if (old) target.inventory.push(old);
        auditAdmin(ident.user, 'character_equip', target,
          { slot: item.kind, item: { id: item.id, ar: item.ar, rarity: item.rarity || null,
            plus: item.plus || 0 }, replaced: old ? { id: old.id, ar: old.ar } : null });
      } else {
        const slot = body.slot === 'armor' ? 'armor' : 'weapon';
        const item = target.equipment[slot];
        if (!item) return json(res, 404, { error: 'لا شيء مجهز بهذه الخانة.' });
        if (target.inventory.length >= ADMIN_CHAR_LIMITS.inventoryMaxSlots)
          return json(res, 400, { error: 'الحقيبة ممتلئة، ما يقدر ينزع العتاد.' });
        target.equipment[slot] = null; target.inventory.push(item);
        auditAdmin(ident.user, 'character_unequip', target,
          { slot, item: { id: item.id, ar: item.ar, rarity: item.rarity || null, plus: item.plus || 0 } });
      }
      saveNow();
      return json(res, 200, { ok: true, character: adminCharDetail(target) }); }
    return json(res, 404, { error: 'غير موجود.' });
  }
  if (url.pathname.startsWith('/api/')) { const user = tokenUser(req.headers['x-token']); if (!user) return json(res, 401, { error: 'سجل الدخول.' });
    if (url.pathname === '/api/characters' && req.method === 'GET')
      return json(res, 200, { characters: Object.values(db.characters).filter(c => c.account === user).map(c => ({ id: c.id, name: c.name, class: c.class, gender: c.gender, kingdom: c.kingdom || WORLD.MAPS[c.map].kingdom, level: c.level })) });
    if (url.pathname === '/api/characters' && req.method === 'POST') { const charBody = await readBody(req);
      if (charBody.__tooLarge) return json(res, 413, { error: 'طلب كبير جدًا.' });
      const { name, cls, gender, kingdom } = charBody;
      if (!name || !WORLD.CLASSES[cls]) return json(res, 400, { error: 'اسم وكلاس صحيح.' });
      const king = kingdom === undefined ? 'red' : kingdom;
      if (!WORLD.KINGDOMS[king]) return json(res, 400, { error: 'اختر مملكة صحيحة: حمراء أو زرقاء أو صفراء.' });
      if (Object.values(db.characters).some(c => c.name === name)) return json(res, 409, { error: 'الاسم مستخدم.' });
      const map = WORLD.MAPS[WORLD.KINGDOMS[king].maps[0]];
      const c = { id: uid(), account: user, name: String(name).slice(0, 20), class: cls, gender: gender === 'female' ? 'female' : 'male',
        level: 1, xp: 0, gold: 0, warehouseCapacity: WORLD.ECONOMY.warehouseBaseSlots, kingdom: king, map: map.id, x: map.spawn.x, y: map.spawn.y, hp: WORLD.CLASSES[cls].hp + 45, mp: WORLD.CLASSES[cls].mp + 22, hunger: 100, horseProg: {}, dead: false,
        inventory: [{ id: uid(), kind: 'potion_hp', ar: 'جرعة صحة', qty: 3 }, { id: uid(), kind: 'rod', ar: 'صنارة صيد', qty: 1 }, { id: uid(), kind: 'bait', ar: 'طُعم صيد', qty: 20 }],
        equipment: { weapon: makeWeapon(1), armor: null }, warehouse: [], friends: [], horse: null, flyingOwned: null, pet: null, mounted: null, flyingMount: null, buffs: [], party: null, talents: {}, attrs: { vit: 0, str: 0, int: 0, agi: 0 } };
      normalizeCharacterEconomy(c); db.characters[c.id] = c; mintGold(c, WORLD.ECONOMY.startingGold, 'starting'); save(); return json(res, 200, { character: { id: c.id, name: c.name, class: c.class, gender: c.gender, kingdom: king, level: 1 } }); }
    return json(res, 404, { error: 'غير موجود.' }); }
  let file;
  try { file = decodeURIComponent(url.pathname); } catch (e) { res.writeHead(400); return res.end('bad request'); }
  if (file === '/') file = '/client/index.html';
  else if (file.startsWith('/shared/')) file = file;
  else if (!file.startsWith('/client/')) file = '/client' + file;
  const full = path.resolve(ROOT, '.' + file);
  const allowed = [path.join(ROOT, 'client') + path.sep, path.join(ROOT, 'shared') + path.sep];
  if (!allowed.some(d => full.startsWith(d)) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
    res.writeHead(404, SEC_HEADERS); return res.end('not found'); }
  const ext = path.extname(full);
  res.writeHead(200, Object.assign({ 'Content-Type': (MIME[ext] || 'application/octet-stream') + '; charset=utf-8',
    'Cache-Control': ['.png', '.svg', '.webp', '.glb'].includes(ext) ? 'public, max-age=86400' : 'no-cache' }, SEC_HEADERS));
  fs.createReadStream(full).pipe(res);
});
// ---------- WebSocket (minimal RFC6455) ----------
function send(ws, obj) { if (ws.destroyed) return; const data = Buffer.from(JSON.stringify(obj));
  let head; if (data.length < 126) { head = Buffer.from([0x81, data.length]); }
  else if (data.length < 65536) { head = Buffer.alloc(4); head[0] = 0x81; head[1] = 126; head.writeUInt16BE(data.length, 2); }
  else { head = Buffer.alloc(10); head[0] = 0x81; head[1] = 127; head.writeBigUInt64BE(BigInt(data.length), 2); }
  try { ws.write(Buffer.concat([head, data])); } catch (e) {} }
const wsSockets = new Set(), wsByIp = new Map();
const MAX_WS = +(process.env.MAX_WS || 200), MAX_WS_PER_IP = +(process.env.MAX_WS_PER_IP || 25);
const WS_AUTH_TIMEOUT_MS = +(process.env.WS_AUTH_TIMEOUT_MS || 5000), MAX_WS_PAYLOAD = 65536;
server.on('upgrade', (req, socket) => {
  const key = req.headers['sec-websocket-key']; if (!key) return socket.destroy();
  const ip = clientIp(req);
  if (wsSockets.size >= MAX_WS || (wsByIp.get(ip) || 0) >= MAX_WS_PER_IP) {
    socket.write('HTTP/1.1 429 Too Many Requests\r\n\r\n'); return socket.destroy(); }
  wsSockets.add(socket); wsByIp.set(ip, (wsByIp.get(ip) || 0) + 1);
  const accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
  let buf = Buffer.alloc(0), player = null;
  const meta = { times: [], byType: {}, violations: 0 };
  const authTimer = setTimeout(() => { if (!player) socket.destroy(); }, WS_AUTH_TIMEOUT_MS);
  const RATE = { move: [25, 1000], chat: [6, 10000], voice: [40, 1000], attack: [12, 1000], skill: [12, 1000],
    sell: [20, 10000], buy: [20, 10000], buyArmor: [10, 10000], upgrade: [10, 10000], repair: [10, 10000],
    buyMount: [10, 10000], marketSell: [10, 10000], marketBuy: [10, 10000], marketCancel: [10, 10000],
    warehouse: [30, 10000], expandWarehouse: [5, 10000], pickup: [30, 10000], fishStart: [10, 10000], cook: [20, 10000],
    adminAuth: [10, 60000], talentLearn: [20, 10000], talentReset: [4, 60000], statAlloc: [30, 10000], statReset: [4, 60000], equip: [20, 10000], unequip: [20, 10000], dash: [4, 60000] };
  function rateOk(type) { const now = Date.now();
    meta.times = meta.times.filter(t => now - t < 1000); meta.times.push(now);
    if (meta.times.length > 90) return false;
    const lim = RATE[type]; if (!lim) return true;
    const arr = (meta.byType[type] || []).filter(t => now - t < lim[1]); arr.push(now);
    meta.byType[type] = arr; return arr.length <= lim[0]; }
  socket.on('data', chunk => { buf = Buffer.concat([buf, chunk]); if (buf.length > MAX_WS_PAYLOAD * 2) return socket.destroy();
    while (buf.length >= 2) { const op = buf[0] & 0x0f; let len = buf[1] & 0x7f, off = 2; const masked = buf[1] & 0x80;
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
      if (!Number.isSafeInteger(len) || len > MAX_WS_PAYLOAD) return socket.destroy();
      const maskOff = off; if (masked) off += 4;
      if (buf.length < off + len) return;
      let payload = buf.slice(off, off + len);
      if (masked) { const mask = buf.slice(maskOff, maskOff + 4); payload = Buffer.from(payload.map((b, i) => b ^ mask[i % 4])); }
      buf = buf.slice(off + len);
      if (op === 8) return socket.end();
      if (op === 9) { socket.write(Buffer.from([0x8a, 0])); continue; }
      if (op !== 1) return socket.destroy();
      let msg; try { msg = JSON.parse(payload.toString()); } catch (e) { continue; }
      if (!player) { if (msg.t !== 'join') continue;
        const user = tokenUser(msg.token); const c = db.characters[msg.charId];
        if (!user || !c || c.account !== user) { send(socket, { t: 'error', text: 'دخول غير صالح.' }); return socket.end(); }
        if ((c.bannedUntil || 0) > Date.now()) { // admin temporary ban
          send(socket, { t: 'error', text: '🚫 شخصيتك محظورة مؤقتًا حتى ' +
            new Date(c.bannedUntil).toLocaleString('ar-SA') + '.' }); return socket.end(); }
        const upd = currentUpdate(); // forced update: old clients may not enter
        const clientVersion = /^\d+\.\d+\.\d+$/.test(msg.clientVersion || '') ? msg.clientVersion : '0.0.0';
        // a cached client from before the red map was redrawn would walk by the old coordinates
        const floor = upd.minVersion && cmpVersion(upd.minVersion, MAP_SINCE) > 0 ? upd.minVersion : clientVersion !== '0.0.0' || upd.minVersion ? MAP_SINCE : null;
        if (floor && cmpVersion(clientVersion, floor) < 0) {
          send(socket, { t: 'forceUpdate', version: upd.version, minVersion: floor, notes: upd.notes });
          return socket.end(); }
        if (!c.kingdom) c.kingdom = WORLD.MAPS[c.map].kingdom; // migrate pre-kingdom characters
        normalizeTalents(c); normalizeAttrs(c); // migrate/validate talents + attributes against level
        if (!c.horseProg) c.horseProg = {}; if (c.dead == null) c.dead = false;
        DETAILS.questState(c); DETAILS.statsOf(c); normalizeCharacterEconomy(c);
        for (const q of [...players.values()]) if (q.char.id === c.id) q.ws.destroy(); // one session per character
        clearTimeout(authTimer);
        const joinAdmin = adminTokenValid(msg.adminToken);
        player = { ws: socket, user, char: c, admin: joinAdmin || legacyAdmin(user),
          adminToken: joinAdmin ? msg.adminToken : null,
          adminUser: joinAdmin ? db.adminAccount.user : (legacyAdmin(user) ? user : null), atkCd: 0, skillCd: {},
          moveBudget: 180, lastMoveAt: Date.now(), lastDir: { x: 0, y: -1 } };
        players.set(socket, player);
        send(socket, { t: 'joined', name: c.name, admin: player.admin });
        broadcastAll({ t: 'chat', channel: 'system', from: 'النظام', text: c.name + ' دخل العالم.' });
        continue; }
      if (!rateOk(msg.t)) { if (++meta.violations > 30) return socket.destroy(); continue; }
      try { handle(player, msg); } catch (e) { console.error(e); }
    } });
  const cleanup = () => { clearTimeout(authTimer); wsSockets.delete(socket);
    wsByIp.set(ip, Math.max(0, (wsByIp.get(ip) || 1) - 1));
    if (player) { players.delete(socket); save(); } };
  socket.on('close', cleanup); socket.on('error', cleanup);
});
server.listen(PORT, '0.0.0.0', () => console.log('Three Kingdoms server on http://0.0.0.0:' + PORT + ' (LAN: use this machine IP for cross-play)'));
