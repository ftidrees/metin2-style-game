// Publish a game update from the command line.
// ADMIN_USER/ADMIN_PASS are the independent server-admin account credentials
// (created in the in-game admin tool or tools/admin-account.js). Before that
// account exists they fall back to the legacy first-account admin login.
// Usage: ADMIN_USER=you ADMIN_PASS=secret node tools/publish-update.js 1.1.0 "ملاحظات التحديث"
// Forced update: add --min 1.1.0 (clients below it cannot enter) or --force (= --min <version>).
// Clear a previous floor with --min 0.0.0. Omitting --min keeps the previous floor.
// Optional: SERVER_URL=http://192.168.1.10:8080 (default http://127.0.0.1:8080)
const args = process.argv.slice(2);
let minVersion;
const rest = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--min') minVersion = args[++i];
  else if (args[i] === '--force') minVersion = 'FORCE';
  else rest.push(args[i]);
}
const [version, ...notesParts] = rest;
if (minVersion === 'FORCE') minVersion = version;
const base = (process.env.SERVER_URL || 'http://127.0.0.1:8080').replace(/\/$/, '');
if (!version || !process.env.ADMIN_USER || !process.env.ADMIN_PASS) {
  console.error('Usage: ADMIN_USER=.. ADMIN_PASS=.. node tools/publish-update.js 1.1.0 "notes" [--min 1.1.0 | --force]'); process.exit(1); }
(async () => {
  const status = await (await fetch(base + '/api/admin/status')).json().catch(() => ({}));
  const loginPath = status.configured ? '/api/admin/login' : '/api/login';
  if (!status.configured) console.error('Note: no independent admin account yet; using legacy player-admin login. Create one in the admin tool.');
  const login = await fetch(base + loginPath, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ user: process.env.ADMIN_USER, pass: process.env.ADMIN_PASS }) });
  const lj = await login.json().catch(() => ({}));
  if (!login.ok) { console.error('Admin login failed:', lj.error || login.status); process.exit(1); }
  const r = await fetch(base + '/api/admin/publish-update', { method: 'POST',
    headers: { 'Content-Type': 'application/json',
      'x-admin-token': lj.adminToken || '', 'x-token': lj.token || '' },
    body: JSON.stringify({ version, notes: notesParts.join(' '), minVersion }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { console.error('Publish failed:', j.error || r.status); process.exit(1); }
  console.log('Published update', j.update.version, '-', j.update.notes,
    j.update.minVersion ? '(forced: minVersion ' + j.update.minVersion + ')' : '(optional)');
})().catch(e => { console.error(e.message); process.exit(1); });
