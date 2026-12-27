// Admin setup: the rules in adminSetupService and the create-admin script
// itself (run as a child process against the in-memory database, without
// server/.env, so local settings can't leak in).
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcrypt';
import { startTestDatabase, stopTestDatabase } from './helpers/testDatabase.js';

process.env.JWT_SECRET = 'test-secret-only-used-in-tests';
process.env.JWT_EXPIRES_IN = '1h';

const { createApp } = await import('../src/app.js');
const { User } = await import('../src/models/User.js');
const { inspectAdminSetup, setupAdmin, maskEmail, resetAdminPassword } = await import('../src/services/adminSetupService.js');
const { signupFan } = await import('../src/services/authService.js');
const { ensureDemoMatch } = await import('../src/services/matchService.js');
const { Match } = await import('../src/models/Match.js');

const SCRIPT = fileURLToPath(new URL('../scripts/createAdmin.js', import.meta.url));
const ADMIN = { name: 'Asha Admin', email: 'asha.admin@example.com', password: 'admin-pass-1' };

let databaseUri;
let httpServer;
let baseUrl;

before(async () => {
  databaseUri = await startTestDatabase();
  await User.init();
  await new Promise((resolve) => {
    httpServer = createApp({ clientOrigins: [] }).listen(0, resolve);
  });
  baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
});

after(async () => {
  await new Promise((resolve) => httpServer.close(resolve));
  await stopTestDatabase();
});

beforeEach(async () => {
  await Promise.all([User.deleteMany({}), Match.deleteMany({})]);
});

async function login(email, password) {
  const response = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  return { status: response.status, body: await response.json() };
}

// Runs the real script with only the given variables (plus PATH), in a fresh
// directory: never the real server/.env. dotEnv, if given, is written there
// as .env (the script only reads it to say where a setting came from).
function runScript(args = [], variables = {}, { dotEnv, input = '' } = {}) {
  const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, MONGODB_URI: databaseUri, ...variables };
  const cwd = mkdtempSync(path.join(tmpdir(), 'create-admin-'));
  if (dotEnv) writeFileSync(path.join(cwd, '.env'), dotEnv);
  return new Promise((resolve) => {
    const child = execFile(process.execPath, [SCRIPT, ...args], { env, cwd, timeout: 60000 }, (error, stdout, stderr) => {
      rmSync(cwd, { recursive: true, force: true });
      resolve({ code: error ? error.code : 0, output: stdout + stderr });
    });
    child.stdin.end(input); // stands in for the hidden prompt (stdin is not a terminal here)
  });
}

const scriptEnv = (overrides = {}) => ({ ADMIN_NAME: ADMIN.name, ADMIN_EMAIL: ADMIN.email, ADMIN_PASSWORD: ADMIN.password, ...overrides });

test('setupAdmin creates a new admin with a bcrypt hash, who can then log in as admin', async () => {
  const result = await setupAdmin(ADMIN);
  assert.deepEqual(result, { outcome: 'created', email: ADMIN.email, role: 'admin' });

  const stored = await User.findOne({ email: ADMIN.email }).select('+passwordHash').lean();
  assert.equal(stored.role, 'admin');
  assert.notEqual(stored.passwordHash, ADMIN.password);
  assert.ok(await bcrypt.compare(ADMIN.password, stored.passwordHash));

  const { status, body } = await login(ADMIN.email, ADMIN.password);
  assert.equal(status, 200);
  assert.equal(body.user.role, 'admin');
  assert.equal((await login(ADMIN.email, 'wrong-password')).status, 401);
});

test('setupAdmin leaves an existing admin untouched (no password or name overwrite)', async () => {
  await setupAdmin(ADMIN);
  const before = await User.findOne({ email: ADMIN.email }).select('+passwordHash').lean();

  const result = await setupAdmin({ ...ADMIN, name: 'Someone Else', password: 'another-pass-2' });
  assert.equal(result.outcome, 'alreadyAdmin');
  const afterRun = await User.findOne({ email: ADMIN.email }).select('+passwordHash').lean();
  assert.equal(afterRun.name, before.name);
  assert.equal(afterRun.passwordHash, before.passwordHash);
  assert.equal((await login(ADMIN.email, ADMIN.password)).status, 200);
});

test('setupAdmin refuses to touch an existing fan unless promoteExisting is set', async () => {
  await signupFan({ name: 'Ravi Fan', email: 'ravi@example.com', password: 'fan-pass-1' });

  const refused = await setupAdmin({ name: 'Taken Over', email: 'ravi@example.com', password: 'attacker-pass' });
  assert.deepEqual(refused, { outcome: 'refused', reason: 'emailIsFan', email: 'ravi@example.com' });
  const fan = await User.findOne({ email: 'ravi@example.com' }).lean();
  assert.equal(fan.role, 'fan');
  assert.equal(fan.name, 'Ravi Fan');
  assert.equal((await login('ravi@example.com', 'fan-pass-1')).status, 200);
  assert.equal((await login('ravi@example.com', 'attacker-pass')).status, 401);
});

test('promoteExisting changes only the role: the fan keeps their name and password', async () => {
  await signupFan({ name: 'Ravi Fan', email: 'ravi@example.com', password: 'fan-pass-1' });

  const result = await setupAdmin({ email: 'ravi@example.com' }, { promoteExisting: true });
  assert.deepEqual(result, { outcome: 'promoted', email: 'ravi@example.com' });
  assert.equal(await User.countDocuments(), 1);
  const promoted = await User.findOne({ email: 'ravi@example.com' }).lean();
  assert.equal(promoted.role, 'admin');
  assert.equal(promoted.name, 'Ravi Fan');
  const { body } = await login('ravi@example.com', 'fan-pass-1');
  assert.equal(body.user.role, 'admin');
});

test('promoteExisting refuses an email that is not registered', async () => {
  const result = await setupAdmin({ email: 'nobody@example.com' }, { promoteExisting: true });
  assert.equal(result.outcome, 'refused');
  assert.equal(result.reason, 'emailNotRegistered');
  assert.equal(await User.countDocuments(), 0);
});

test('a second admin is refused unless allowAdditionalAdmin is set', async () => {
  await setupAdmin(ADMIN);
  const second = { name: 'Second', email: 'second@example.com', password: 'second-pass-1' };

  const refused = await setupAdmin(second);
  assert.equal(refused.outcome, 'refused');
  assert.equal(refused.reason, 'adminExists');
  assert.deepEqual(refused.admins.map((admin) => admin.email), [ADMIN.email]);
  assert.equal(await User.countDocuments({ role: 'admin' }), 1);

  const allowed = await setupAdmin(second, { allowAdditionalAdmin: true });
  assert.equal(allowed.outcome, 'created');
  assert.equal(await User.countDocuments({ role: 'admin' }), 2);
});

test('inspectAdminSetup is read-only and reports admins and the email role', async () => {
  await signupFan({ name: 'Ravi Fan', email: 'ravi@example.com', password: 'fan-pass-1' });
  await setupAdmin(ADMIN);
  const state = await inspectAdminSetup('ravi@example.com');
  assert.deepEqual(state.admins.map((admin) => admin.email), [ADMIN.email]);
  assert.equal(state.existingRole, 'fan');
  assert.equal(await User.countDocuments(), 2);
  assert.equal(maskEmail('asha.admin@example.com'), 'a***@example.com');
});

test('script: creates the admin without JWT_SECRET, and never prints the password or the connection string', async () => {
  const { code, output } = await runScript([], scriptEnv());
  assert.equal(code, 0, output);
  assert.match(output, /Admin created: asha\.admin@example\.com \(role: admin\)/);
  assert.doesNotMatch(output, new RegExp(ADMIN.password));
  assert.ok(!output.includes(databaseUri), 'the connection string must not be printed');
  assert.equal((await User.findOne({ email: ADMIN.email }).lean()).role, 'admin');
});

test('script: --check is read-only and masks other admins', async () => {
  await setupAdmin(ADMIN);
  await signupFan({ name: 'Ravi Fan', email: 'ravi@example.com', password: 'fan-pass-1' });
  const countBefore = await User.countDocuments();

  const { code, output } = await runScript(['--check'], { ADMIN_EMAIL: 'Ravi@Example.com' });
  assert.equal(code, 0, output);
  assert.match(output, /Admins: 1/);
  assert.match(output, /a\*\*\*@example\.com/);
  assert.match(output, /ADMIN_EMAIL ravi@example\.com: registered as fan/);
  assert.equal(await User.countDocuments(), countBefore);
});

test('script: refusing an existing fan exits 1, explains --promote-existing, and changes nothing', async () => {
  await signupFan({ name: 'Ravi Fan', email: 'ravi@example.com', password: 'fan-pass-1' });

  const refused = await runScript([], scriptEnv({ ADMIN_EMAIL: 'ravi@example.com' }));
  assert.equal(refused.code, 1, refused.output);
  assert.match(refused.output, /already registered as a fan\. Nothing was changed\..*--promote-existing/);
  assert.equal((await User.findOne({ email: 'ravi@example.com' }).lean()).role, 'fan');

  const promoted = await runScript(['--promote-existing'], { ADMIN_EMAIL: 'ravi@example.com' });
  assert.equal(promoted.code, 0, promoted.output);
  assert.match(promoted.output, /promoted from fan to admin \(name and password unchanged\)/);
});

test('script: an existing admin blocks a new one, and an existing admin email changes nothing', async () => {
  await setupAdmin(ADMIN);

  const other = await runScript([], scriptEnv({ ADMIN_EMAIL: 'other@example.com' }));
  assert.equal(other.code, 1, other.output);
  assert.match(other.output, /An admin already exists \(a\*\*\*@example\.com\)\. Nothing was changed\./);

  const same = await runScript([], scriptEnv({ ADMIN_PASSWORD: 'different-pass-9' }));
  assert.equal(same.code, 0, same.output);
  assert.match(same.output, /already an admin\. Nothing was changed\./);
  assert.equal((await login(ADMIN.email, ADMIN.password)).status, 200);
});

test('script: invalid input and a missing MONGODB_URI fail before connecting, without echoing secrets', async () => {
  const weak = await runScript([], scriptEnv({ ADMIN_PASSWORD: '123' }));
  assert.equal(weak.code, 1);
  assert.match(weak.output, /password must be at least 6 characters/);
  assert.doesNotMatch(weak.output, /MongoDB connected/);

  const missingUri = await runScript([], { ...scriptEnv(), MONGODB_URI: '' });
  assert.equal(missingUri.code, 1);
  assert.match(missingUri.output, /MONGODB_URI is not set/);

  const unknown = await runScript(['--force'], scriptEnv());
  assert.equal(unknown.code, 1);
  assert.match(unknown.output, /Unknown option --force/);
  assert.equal(await User.countDocuments(), 0);
});

// Regression: in Windows PowerShell `npm run create-admin -- --check` loses
// the "--", so the script got no --check and created an admin with the
// ADMIN_PASSWORD from server/.env. npm passes the flag on as npm_config_check.
test('script: a --check that npm received (npm_config_check) stays read-only even with ADMIN_PASSWORD set', async () => {
  const { code, output } = await runScript([], { ...scriptEnv(), npm_config_check: 'true' });
  assert.equal(code, 0, output);
  assert.match(output, /Mode: check \(read only\)/);
  assert.match(output, /ADMIN_EMAIL asha\.admin@example\.com: not registered/);
  assert.doesNotMatch(output, /Admin created/);
  assert.equal(await User.countDocuments(), 0);
});

test('script: --promote-existing that npm received (npm_config_promote_existing) is honoured', async () => {
  await signupFan({ name: 'Ravi Fan', email: 'ravi@example.com', password: 'fan-pass-1' });
  const { code, output } = await runScript([], { ADMIN_EMAIL: 'ravi@example.com', npm_config_promote_existing: 'true' });
  assert.equal(code, 0, output);
  assert.match(output, /promoted from fan to admin/);
});

test('script: says where each setting came from (terminal or server/.env) without printing values', async () => {
  const fromFile = await runScript(['--check'], scriptEnv(), { dotEnv: `ADMIN_PASSWORD=${ADMIN.password}\nADMIN_NAME=Someone Else\n` });
  assert.equal(fromFile.code, 0, fromFile.output);
  assert.match(fromFile.output, /ADMIN_PASSWORD from server\/\.env/);
  assert.match(fromFile.output, /ADMIN_NAME from this terminal/); // the terminal value differs, so it wins
  assert.match(fromFile.output, /MONGODB_URI from this terminal/);
  assert.match(fromFile.output, /A new admin would get the ADMIN_PASSWORD shown above/);
  assert.doesNotMatch(fromFile.output, new RegExp(ADMIN.password));
  assert.ok(!fromFile.output.includes(databaseUri));

  const terminalOnly = await runScript(['--check'], { ADMIN_EMAIL: ADMIN.email });
  assert.match(terminalOnly.output, /ADMIN_PASSWORD from not set/);
  assert.doesNotMatch(terminalOnly.output, /A new admin would get/);
});

test('script: --check identifies the database by its demo match, to compare with the live site', async () => {
  const empty = await runScript(['--check'], {});
  assert.match(empty.output, /No demo match in this database/);

  await ensureDemoMatch();
  const { code, output } = await runScript(['--check'], {});
  assert.equal(code, 0, output);
  assert.match(output, /Demo match here: scheduled, playthrough 1, lastSeq 0/);
  assert.match(output, /Storage: data [\d.]+ MB, indexes [\d.]+ MB, on disk [\d.]+ MB/);
  assert.match(output, /Documents: balls 0, commentaries 0, chatmessages 0, predictions 0, users 0/);
});

test('resetAdminPassword only resets an existing admin', async () => {
  await setupAdmin(ADMIN);
  await signupFan({ name: 'Ravi Fan', email: 'ravi@example.com', password: 'fan-pass-1' });

  assert.deepEqual(await resetAdminPassword(ADMIN.email, 'brand-new-pass'), { outcome: 'passwordReset', email: ADMIN.email });
  assert.equal((await login(ADMIN.email, 'brand-new-pass')).status, 200);
  assert.equal((await login(ADMIN.email, ADMIN.password)).status, 401);

  assert.equal((await resetAdminPassword('ravi@example.com', 'taken-over-pass')).reason, 'resetNotAdmin');
  assert.equal((await login('ravi@example.com', 'fan-pass-1')).status, 200);
  assert.equal((await resetAdminPassword('nobody@example.com', 'whatever-pass')).reason, 'emailNotRegistered');
  assert.equal(await User.countDocuments(), 2);
});

test('script: --reset-password sets the hidden-prompt password, ignores ADMIN_PASSWORD and prints no secrets', async () => {
  await setupAdmin(ADMIN);
  await ensureDemoMatch();
  const newPassword = 'typed-at-hidden-prompt-7';

  const { code, output } = await runScript(['--reset-password'], { ADMIN_EMAIL: ADMIN.email, ADMIN_PASSWORD: 'from-dot-env-ignored' }, { input: `${newPassword}\n${newPassword}\n` });
  assert.equal(code, 0, output);
  assert.match(output, /Mode: reset an existing admin password \(ADMIN_PASSWORD is ignored\)/);
  assert.match(output, /Demo match here: scheduled, playthrough 1, lastSeq 0/);
  assert.match(output, /ADMIN_EMAIL asha\.admin@example\.com: registered as admin/);
  assert.match(output, /Password reset for admin asha\.admin@example\.com/);
  assert.doesNotMatch(output, new RegExp(newPassword));
  assert.doesNotMatch(output, /from-dot-env-ignored/);
  assert.ok(!output.includes(databaseUri));

  const { status, body } = await login(ADMIN.email, newPassword);
  assert.equal(status, 200);
  assert.equal(body.user.role, 'admin');
  assert.ok(body.token);
  assert.equal((await login(ADMIN.email, ADMIN.password)).status, 401);
  assert.equal((await login(ADMIN.email, 'from-dot-env-ignored')).status, 401);
  assert.equal(await User.countDocuments(), 1);
});

test('script: --reset-password refuses a fan or an unknown email before asking for a password', async () => {
  await signupFan({ name: 'Ravi Fan', email: 'ravi@example.com', password: 'fan-pass-1' });

  const fan = await runScript(['--reset-password'], { ADMIN_EMAIL: 'ravi@example.com' }, { input: 'taken-over\ntaken-over\n' });
  assert.equal(fan.code, 1, fan.output);
  assert.match(fan.output, /is a fan, not an admin\. Only an admin's password can be reset here\. Nothing was changed\./);
  const stored = await User.findOne({ email: 'ravi@example.com' }).lean();
  assert.equal(stored.role, 'fan');
  assert.equal((await login('ravi@example.com', 'fan-pass-1')).status, 200);

  const unknown = await runScript(['--reset-password'], { ADMIN_EMAIL: 'nobody@example.com' }, { input: 'whatever-1\nwhatever-1\n' });
  assert.equal(unknown.code, 1, unknown.output);
  assert.match(unknown.output, /is not registered/);
  assert.equal(await User.countDocuments(), 1);
});

test('script: --reset-password changes nothing when the two entries differ or the password is too short', async () => {
  await setupAdmin(ADMIN);

  const differ = await runScript(['--reset-password'], { ADMIN_EMAIL: ADMIN.email }, { input: 'first-attempt-1\nsecond-attempt-2\n' });
  assert.equal(differ.code, 1, differ.output);
  assert.match(differ.output, /The two passwords did not match\. Nothing was changed\./);

  const short = await runScript(['--reset-password'], { ADMIN_EMAIL: ADMIN.email }, { input: '123\n123\n' });
  assert.equal(short.code, 1, short.output);
  assert.match(short.output, /password must be at least 6 characters/);

  assert.equal((await login(ADMIN.email, ADMIN.password)).status, 200);
});

test('script: a --reset-password that npm received is honoured, and it cannot be combined with other options', async () => {
  await setupAdmin(ADMIN);
  const viaNpm = await runScript([], { ADMIN_EMAIL: ADMIN.email, npm_config_reset_password: 'true' }, { input: 'via-npm-config-9\nvia-npm-config-9\n' });
  assert.equal(viaNpm.code, 0, viaNpm.output);
  assert.equal((await login(ADMIN.email, 'via-npm-config-9')).status, 200);

  const combined = await runScript(['--reset-password', '--check'], { ADMIN_EMAIL: ADMIN.email });
  assert.equal(combined.code, 1);
  assert.match(combined.output, /--reset-password cannot be combined with other options/);
});
