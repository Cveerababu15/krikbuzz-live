import { User } from '../models/User.js';
import { createAdminUser, setAdminPassword } from './authService.js';

// Rules behind `npm run create-admin` (scripts/createAdmin.js). The script is
// the only way to get an admin, and it must never change an account by
// surprise:
//  - an email that is already an admin: nothing changes;
//  - an email that belongs to a fan: refused, unless promoteExisting is set,
//    and then only the role changes (the fan's name and password are kept);
//  - an admin already exists with another email: refused, unless
//    allowAdditionalAdmin is set;
//  - otherwise a new admin is inserted (never an upsert).
// Outcomes: created | promoted | alreadyAdmin | refused (with a reason).

export function maskEmail(email) {
  return String(email).replace(/^(.).*(@.*)$/, '$1***$2');
}

// Read-only: existing admins (oldest first) and the role of `email`, if registered.
export async function inspectAdminSetup(email) {
  const admins = await User.find({ role: 'admin' }, { email: 1, createdAt: 1 }).sort({ createdAt: 1 }).lean();
  const existing = email ? await User.findOne({ email }, { role: 1 }).lean() : null;
  return {
    admins: admins.map((admin) => ({ email: admin.email, createdAt: admin.createdAt })),
    existingRole: existing?.role ?? null,
  };
}

// account: { name, email, password } already validated and normalised
// (validateSignupBody), or just { email } when promoting.
export async function setupAdmin(account, { promoteExisting = false, allowAdditionalAdmin = false } = {}) {
  const { email } = account;
  const { admins, existingRole } = await inspectAdminSetup(email);
  const otherAdmins = admins.filter((admin) => admin.email !== email);

  if (existingRole === 'admin') {
    return { outcome: 'alreadyAdmin', email };
  }
  if (otherAdmins.length > 0 && !allowAdditionalAdmin) {
    return { outcome: 'refused', reason: 'adminExists', email, admins: otherAdmins };
  }
  if (existingRole === 'fan') {
    if (!promoteExisting) {
      return { outcome: 'refused', reason: 'emailIsFan', email };
    }
    // Conditional on the role, so it can only ever turn this fan into an admin.
    const result = await User.updateOne({ email, role: 'fan' }, { $set: { role: 'admin' } });
    return result.modifiedCount === 1 ? { outcome: 'promoted', email } : { outcome: 'refused', reason: 'changedMeanwhile', email };
  }
  if (!account.password) {
    return { outcome: 'refused', reason: 'emailNotRegistered', email };
  }

  try {
    const admin = await createAdminUser(account);
    return { outcome: 'created', email: admin.email, role: admin.role };
  } catch (error) {
    // Someone registered this email between the check and the insert.
    if (error.code === 11000) {
      return { outcome: 'refused', reason: 'changedMeanwhile', email };
    }
    throw error;
  }
}

// Resets the password of an existing admin only: a fan or an unknown email is
// refused, and nothing is ever created or promoted. The password must already
// be validated (validateNewPassword).
export async function resetAdminPassword(email, password) {
  const { existingRole } = await inspectAdminSetup(email);
  if (existingRole !== 'admin') {
    return { outcome: 'refused', reason: existingRole === 'fan' ? 'resetNotAdmin' : 'emailNotRegistered', email };
  }
  const updated = await setAdminPassword(email, password);
  return updated ? { outcome: 'passwordReset', email } : { outcome: 'refused', reason: 'changedMeanwhile', email };
}
