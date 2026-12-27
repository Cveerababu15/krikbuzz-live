// Public signup can only create fans, so this script is the only way to create
// an admin. It never changes an existing account unless told to (see
// src/services/adminSetupService.js). Settings come from the environment
// (variables set in the terminal win over server/.env):
//   MONGODB_URI (required), ADMIN_EMAIL (required except with --check),
//   ADMIN_PASSWORD and ADMIN_NAME (to create a new admin).
//
//   npm run create-admin -- --check                    read only: list admins, check ADMIN_EMAIL
//   npm run create-admin                               create a new admin
//   npm run create-admin -- --promote-existing         make the existing fan ADMIN_EMAIL an admin
//                                                      (only the role changes)
//   npm run create-admin -- --allow-additional-admin   create (or promote) even if an admin exists
//
// Passwords, tokens and the connection string are never printed.
import { config } from '../src/config/env.js';
import { connectDatabase, disconnectDatabase } from '../src/config/database.js';
import { validateSignupBody } from '../src/validators/authValidators.js';
import { ApiError } from '../src/utils/ApiError.js';
import { inspectAdminSetup, maskEmail, setupAdmin } from '../src/services/adminSetupService.js';

const KNOWN_FLAGS = new Set(['--check', '--promote-existing', '--allow-additional-admin']);

const REFUSALS = {
  emailIsFan: (result) =>
    `${result.email} is already registered as a fan. Nothing was changed. To make that account an admin ` +
    '(keeping its name and password), run again with --promote-existing.',
  adminExists: (result) =>
    `An admin already exists (${result.admins.map((admin) => maskEmail(admin.email)).join(', ')}). Nothing was changed. ` +
    'Log in with that account, or run again with --allow-additional-admin to add another.',
  emailNotRegistered: (result) => `${result.email} is not registered, so there is no fan to promote. Nothing was changed.`,
  changedMeanwhile: (result) => `${result.email} changed while the script was running. Nothing was changed; run it again.`,
};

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

async function check() {
  const email = normalisedEmail();
  const { admins, existingRole } = await inspectAdminSetup(email);
  console.log(`Admins: ${admins.length}`);
  for (const admin of admins) console.log(`  ${maskEmail(admin.email)} (created ${admin.createdAt?.toISOString?.() ?? 'unknown'})`);
  if (email) console.log(`ADMIN_EMAIL ${email}: ${existingRole ? `registered as ${existingRole}` : 'not registered'}`);
  return true;
}

async function main() {
  const flags = process.argv.slice(2);
  const unknown = flags.filter((flag) => !KNOWN_FLAGS.has(flag));
  if (unknown.length > 0) throw new ApiError(400, `Unknown option ${unknown.join(', ')}`, [...KNOWN_FLAGS]);
  if (!config.mongodbUri) throw new ApiError(400, 'MONGODB_URI is not set');

  const checkOnly = flags.includes('--check');
  const promoteExisting = flags.includes('--promote-existing');
  const allowAdditionalAdmin = flags.includes('--allow-additional-admin');
  const account = checkOnly ? null : readAccount(promoteExisting); // validate before connecting

  await connectDatabase(config.mongodbUri);
  if (checkOnly) return check();

  const result = await setupAdmin(account, { promoteExisting, allowAdditionalAdmin });
  if (result.outcome === 'created') console.log(`Admin created: ${result.email} (role: admin)`);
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
    console.error(`Could not create admin: ${error.message}${details}`);
    process.exitCode = 1;
  })
  .finally(() => disconnectDatabase());
