// Public signup can only create fans, so this script is the only way to create
// an admin. It never changes an existing account unless told to (see
// src/services/adminSetupService.js). Settings come from the environment
// (variables set in the terminal win over server/.env):
//   MONGODB_URI (required), ADMIN_EMAIL (required except with --check),
//   ADMIN_PASSWORD and ADMIN_NAME (to create a new admin).
//
//   npm run admin:check                                read only: database, admins, ADMIN_EMAIL
//   npm run create-admin                               create a new admin
//   npm run create-admin -- --promote-existing         make the existing fan ADMIN_EMAIL an admin
//                                                      (only the role changes)
//   npm run create-admin -- --allow-additional-admin   create (or promote) even if an admin exists
//   npm run admin:reset-password                       new password for the existing admin ADMIN_EMAIL,
//                                                      typed twice at a hidden prompt (ADMIN_PASSWORD
//                                                      is ignored); never creates or promotes
//
// Windows PowerShell drops the "--" before a flag, so npm receives the flag
// itself and passes it on as npm_config_<flag>=true. Those are honoured too,
// so `npm run create-admin -- --check` can never turn into a create.
//
// Passwords, tokens and the connection string are never printed: the output
// says only where each setting came from (this terminal or server/.env).
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parseEnv } from 'node:util';
import mongoose from 'mongoose';
import { config } from '../src/config/env.js';
import { connectDatabase, disconnectDatabase } from '../src/config/database.js';
import { validateNewPassword, validateSignupBody } from '../src/validators/authValidators.js';
import { ApiError } from '../src/utils/ApiError.js';
import { inspectAdminSetup, maskEmail, resetAdminPassword, setupAdmin } from '../src/services/adminSetupService.js';
import { Match, DEMO_MATCH_PUBLIC_ID } from '../src/models/Match.js';

const KNOWN_FLAGS = new Set(['--check', '--promote-existing', '--allow-additional-admin', '--reset-password']);

// Flags from the command line, plus the ones npm received when PowerShell
// removed the "--" (npm sets npm_config_check=true for --check, and so on).
function readFlags(argv = process.argv.slice(2), env = process.env) {
  const flags = new Set(argv);
  for (const flag of KNOWN_FLAGS) {
    if (env[`npm_config_${flag.slice(2).replaceAll('-', '_')}`] === 'true') flags.add(flag);
  }
  return flags;
}

// Where a setting came from, without revealing it: server/.env (loaded by the
// npm script, in the directory it runs from) or the terminal, whose values win.
function settingSources(names) {
  let fileValues = {};
  try {
    fileValues = parseEnv(readFileSync(path.resolve('.env'), 'utf8'));
  } catch {
    // No .env file: everything set came from the terminal.
  }
  return Object.fromEntries(
    names.map((name) => {
      if (!process.env[name]) return [name, 'not set'];
      return [name, fileValues[name] === process.env[name] ? 'server/.env' : 'this terminal'];
    }),
  );
}

function printSources(names) {
  const sources = settingSources(names);
  console.log(`Settings: ${names.map((name) => `${name} from ${sources[name]}`).join(', ')}`);
  return sources;
}

const REFUSALS = {
  emailIsFan: (result) =>
    `${result.email} is already registered as a fan. Nothing was changed. To make that account an admin ` +
    '(keeping its name and password), run again with --promote-existing.',
  adminExists: (result) =>
    `An admin already exists (${result.admins.map((admin) => maskEmail(admin.email)).join(', ')}). Nothing was changed. ` +
    'Log in with that account, or run again with --allow-additional-admin to add another.',
  emailNotRegistered: (result) => `${result.email} is not registered, so there is no fan to promote. Nothing was changed.`,
  changedMeanwhile: (result) => `${result.email} changed while the script was running. Nothing was changed; run it again.`,
  resetNotAdmin: (result) => `${result.email} is a fan, not an admin. Only an admin's password can be reset here. Nothing was changed.`,
  passwordsDiffer: () => 'The two passwords did not match. Nothing was changed.',
};

// Reads lines typed at a hidden prompt: nothing is echoed. When stdin is not
// a terminal (tests, or input piped in), the next line of stdin is used.
let pipedLines = null;
async function promptHidden(question) {
  if (!process.stdin.isTTY) {
    if (!pipedLines) {
      let text = '';
      for await (const chunk of process.stdin) text += chunk;
      pipedLines = text.split(/\r?\n/);
    }
    return pipedLines.shift() ?? '';
  }
  process.stdout.write(question);
  return new Promise((resolve, reject) => {
    const { stdin } = process;
    let value = '';
    const finish = (error) => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.off('data', onData);
      process.stdout.write('\n');
      if (error) reject(error);
      else resolve(value);
    };
    const onData = (chunk) => {
      for (const character of chunk) {
        if (character === '\n' && value === '') continue; // the rest of a pasted "\r\n"
        if (character === '\r' || character === '\n') return finish();
        if (character === '\u0003') return finish(new ApiError(400, 'Cancelled'));
        if (character === '\u007f' || character === '\b') value = value.slice(0, -1);
        else value += character;
      }
    };
    stdin.setEncoding('utf8');
    stdin.setRawMode(true);
    stdin.resume();
    stdin.on('data', onData);
  });
}

async function resetPassword(email) {
  // Identity first: which database (compare with the live site) and which account.
  const demo = await Match.findOne({ publicId: DEMO_MATCH_PUBLIC_ID }, { status: 1, cycle: 1, lastSeq: 1 }).lean();
  console.log(demo ? `Demo match here: ${demo.status}, playthrough ${demo.cycle}, lastSeq ${demo.lastSeq}` : 'No demo match in this database');
  const { existingRole } = await inspectAdminSetup(email);
  console.log(`ADMIN_EMAIL ${email}: ${existingRole ? `registered as ${existingRole}` : 'not registered'}`);
  if (existingRole !== 'admin') {
    console.error(`Not done: ${REFUSALS[existingRole === 'fan' ? 'resetNotAdmin' : 'emailNotRegistered']({ email })}`);
    return false;
  }

  const password = validateNewPassword(await promptHidden('New admin password (hidden): '));
  const confirmation = await promptHidden('Type it again (hidden): ');
  if (password !== confirmation) {
    console.error(`Not done: ${REFUSALS.passwordsDiffer()}`);
    return false;
  }
  const result = await resetAdminPassword(email, password);
  if (result.outcome !== 'passwordReset') {
    console.error(`Not done: ${REFUSALS[result.reason](result)}`);
    return false;
  }
  console.log(`Password reset for admin ${email}. Log in with the new password; nothing else changed.`);
  return true;
}

function normalisedEmail() {
  return (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
}

function readAccount(promoteExisting) {
  if (promoteExisting) {
    const email = normalisedEmail();
    if (!email) throw new ApiError(400, 'Validation failed', ['ADMIN_EMAIL is required']);
    return { email };
  }
  return validateSignupBody({
    name: process.env.ADMIN_NAME || 'Admin',
    email: process.env.ADMIN_EMAIL,
    password: process.env.ADMIN_PASSWORD,
  });
}

// Read only: how much the database holds (Atlas applies its own quota to
// these figures; check the Atlas dashboard for the plan's limit).
const MB = (bytes) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;
async function printStorage() {
  const db = mongoose.connection.db;
  const stats = await db.command({ dbStats: 1 });
  console.log(`Storage: data ${MB(stats.dataSize)}, indexes ${MB(stats.indexSize)}, on disk ${MB(stats.storageSize + stats.indexSize)}`);
  const counts = [];
  for (const name of ['balls', 'commentaries', 'chatmessages', 'predictions', 'users', 'ratelimits', 'overgates']) {
    counts.push(`${name} ${await db.collection(name).estimatedDocumentCount()}`);
  }
  console.log(`Documents: ${counts.join(', ')}`);
}

async function check() {
  const email = normalisedEmail();
  // Which database this is: compare with the live site's /api/matches.
  const demo = await Match.findOne({ publicId: DEMO_MATCH_PUBLIC_ID }, { status: 1, cycle: 1, lastSeq: 1 }).lean();
  console.log(demo ? `Demo match here: ${demo.status}, playthrough ${demo.cycle}, lastSeq ${demo.lastSeq}` : 'No demo match in this database');
  await printStorage();
  const { admins, existingRole } = await inspectAdminSetup(email);
  console.log(`Admins: ${admins.length}`);
  for (const admin of admins) console.log(`  ${maskEmail(admin.email)} (created ${admin.createdAt?.toISOString?.() ?? 'unknown'})`);
  if (email) console.log(`ADMIN_EMAIL ${email}: ${existingRole ? `registered as ${existingRole}` : 'not registered'}`);
  if (process.env.ADMIN_PASSWORD) console.log('A new admin would get the ADMIN_PASSWORD shown above as its password.');
  return true;
}

async function main() {
  const flags = readFlags();
  const unknown = [...flags].filter((flag) => !KNOWN_FLAGS.has(flag));
  if (unknown.length > 0) throw new ApiError(400, `Unknown option ${unknown.join(', ')}`, [...KNOWN_FLAGS]);
  if (!config.mongodbUri) throw new ApiError(400, 'MONGODB_URI is not set');

  const checkOnly = flags.has('--check');
  const promoteExisting = flags.has('--promote-existing');
  const allowAdditionalAdmin = flags.has('--allow-additional-admin');
  const reset = flags.has('--reset-password');
  if (reset && (checkOnly || promoteExisting || allowAdditionalAdmin)) {
    throw new ApiError(400, '--reset-password cannot be combined with other options');
  }

  if (reset) {
    console.log('Mode: reset an existing admin password (ADMIN_PASSWORD is ignored)');
    printSources(['MONGODB_URI', 'ADMIN_EMAIL']);
    const email = normalisedEmail();
    if (!email) throw new ApiError(400, 'Validation failed', ['ADMIN_EMAIL is required']);
    await connectDatabase(config.mongodbUri);
    return resetPassword(email);
  }

  console.log(`Mode: ${checkOnly ? 'check (read only)' : promoteExisting ? 'promote an existing fan' : 'create a new admin'}`);
  printSources(['MONGODB_URI', 'ADMIN_EMAIL', 'ADMIN_NAME', 'ADMIN_PASSWORD']);
  const account = checkOnly ? null : readAccount(promoteExisting); // validate before connecting

  await connectDatabase(config.mongodbUri);
  if (checkOnly) return check();

  const result = await setupAdmin(account, { promoteExisting, allowAdditionalAdmin });
  if (result.outcome === 'created') {
    console.log(`Admin created: ${result.email} (role: admin)`);
    console.log('Log in with the ADMIN_PASSWORD this run used (see "Settings" above for where it came from).');
  }
  else if (result.outcome === 'promoted') console.log(`Admin ready: ${result.email} was promoted from fan to admin (name and password unchanged)`);
  else if (result.outcome === 'alreadyAdmin') console.log(`${result.email} is already an admin. Nothing was changed.`);
  else console.error(`Not done: ${REFUSALS[result.reason](result)}`);
  return result.outcome !== 'refused';
}

main()
  .then((ok) => {
    if (!ok) process.exitCode = 1;
  })
  .catch((error) => {
    const details = error.details ? ` (${error.details.join(', ')})` : '';
    console.error(`Not done: ${error.message}${details}`);
    process.exitCode = 1;
  })
  .finally(() => disconnectDatabase());
