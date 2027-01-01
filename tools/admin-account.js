// Create / reset / inspect the independent server-admin account from the
// machine that hosts the server (filesystem access = server owner).
// Usage:
//   node tools/admin-account.js status
//   node tools/admin-account.js create [username]   (prompts for password)
//   node tools/admin-account.js reset  [username]   (new username/password)
//   npm run admin -- create
// Password may come from ADMIN_PASS env instead of the prompt (less safe:
// visible in shell history / process list). Username from ADMIN_USERNAME.
// DB_FILE env selects the database (default data/db.json).
// IMPORTANT: stop the game server first — it keeps the DB in memory and would
// overwrite this change on its next save. The tool refuses while a server
// answers at SERVER_URL (default http://127.0.0.1:8080) unless --force.
const fs = require('fs'), path = require('path'), crypto = require('crypto'), readline = require('readline');
const ROOT = path.join(__dirname, '..');
const DB_FILE = process.env.DB_FILE || path.join(ROOT, 'data', 'db.json');
const ADMIN_SCRYPT = { N: 131072, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };
const args = process.argv.slice(2).filter(a => a !== '--force');
const force = process.argv.includes('--force');
const [cmd, userArg] = args;

function loadDb() { try { return JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); }
  catch (e) { return { accounts: {}, characters: {}, settings: {}, update: {} }; } }
function saveDb(db) { const tmp = DB_FILE + '.tmp-' + process.pid;
  fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
  fs.writeFileSync(tmp, JSON.stringify(db, null, 1), { mode: 0o600 });
  fs.renameSync(tmp, DB_FILE); }
function ask(question, hidden) { return new Promise(resolve => {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  if (hidden && process.stdin.isTTY) { // mask typed password
    const orig = rl._writeToOutput.bind(rl); let shown = false;
    rl._writeToOutput = str => { if (!shown) { orig(question); shown = true; } };
    rl.question(question, ans => { rl.close(); process.stdout.write('\n'); resolve(ans); });
  } else rl.question(question, ans => { rl.close(); resolve(ans); });
}); }
async function serverRunning() { try {
    const base = (process.env.SERVER_URL || 'http://127.0.0.1:8080').replace(/\/$/, '');
    const r = await fetch(base + '/api/admin/status', { signal: AbortSignal.timeout(800) });
    return r.ok;
  } catch (e) { return false; } }

(async () => {
  if (!['status', 'create', 'reset'].includes(cmd)) {
    console.error('Usage: node tools/admin-account.js status|create|reset [username] [--force]');
    process.exit(1); }
  const db = loadDb();
  if (cmd === 'status') {
    console.log(db.adminAccount
      ? 'Admin account configured: ' + db.adminAccount.user + ' (created ' + (db.adminAccount.createdAt || '?') + ')'
      : 'No admin account yet. Create one in the in-game admin tool (setup code in the server console) or: npm run admin -- create');
    return; }
  if (cmd === 'create' && db.adminAccount) {
    console.error('Admin account already exists (' + db.adminAccount.user + '). Use reset to replace its credentials.');
    process.exit(1); }
  if (!force && await serverRunning()) {
    console.error('The game server is running and would overwrite this change. Stop it first, ' +
      'or create the account from the in-game admin tool. (--force overrides.)');
    process.exit(1); }
  const user = userArg || process.env.ADMIN_USERNAME || await ask('Admin username (3-24 chars): ');
  if (!user || user.length < 3 || user.length > 24) { console.error('Username must be 3-24 chars.'); process.exit(1); }
  let pass = process.env.ADMIN_PASS;
  if (!pass) { pass = await ask('Admin password (12+ chars): ', true);
    const again = await ask('Repeat password: ', true);
    if (pass !== again) { console.error('Passwords do not match.'); process.exit(1); } }
  if (!pass || pass.length < 12) { console.error('Password must be 12+ chars.'); process.exit(1); }
  const salt = crypto.randomBytes(16).toString('hex');
  db.adminAccount = { user, salt,
    hash: crypto.scryptSync(pass, salt, 32, ADMIN_SCRYPT).toString('hex'),
    scrypt: { N: ADMIN_SCRYPT.N, r: ADMIN_SCRYPT.r, p: ADMIN_SCRYPT.p },
    createdAt: (db.adminAccount && db.adminAccount.createdAt) || new Date().toISOString(),
    updatedAt: new Date().toISOString() };
  for (const acc of Object.values(db.accounts || {})) acc.admin = false; // close first-account rule
  saveDb(db);
  console.log((cmd === 'create' ? 'Admin account created: ' : 'Admin credentials reset for: ') + user);
  console.log('Start the server and log in from the in-game admin tool. Player accounts no longer carry admin rights.');
})().catch(e => { console.error(e.message); process.exit(1); });
