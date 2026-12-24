// Public signup can only create fans, so this script is the only way to create
// an admin (or promote an existing account). Credentials come from ADMIN_* env
// variables. Usage: npm run create-admin
import { config, assertRequiredConfig } from '../src/config/env.js';
import { connectDatabase, disconnectDatabase } from '../src/config/database.js';
import { validateSignupBody } from '../src/validators/authValidators.js';
import { createOrPromoteAdmin } from '../src/services/authService.js';

async function createAdmin() {
  assertRequiredConfig();

  const adminData = validateSignupBody({
    name: process.env.ADMIN_NAME || 'Admin',
    email: process.env.ADMIN_EMAIL,
    password: process.env.ADMIN_PASSWORD,
  });

  await connectDatabase(config.mongodbUri);
  const admin = await createOrPromoteAdmin(adminData);
  console.log(`Admin ready: ${admin.email} (role: ${admin.role})`);
}

createAdmin()
  .catch((error) => {
    const details = error.details ? ` (${error.details.join(', ')})` : '';
    console.error(`Could not create admin: ${error.message}${details}`);
    process.exitCode = 1;
  })
  .finally(() => disconnectDatabase());
