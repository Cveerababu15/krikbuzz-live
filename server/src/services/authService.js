import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { config } from '../config/env.js';
import { User } from '../models/User.js';
import { ApiError } from '../utils/ApiError.js';

// Cost 10 (2^10 rounds, ~60-100 ms per hash): slow enough to make brute-forcing
// a leaked hash expensive, fast enough for a login request.
const BCRYPT_SALT_ROUNDS = 10;

// Compared against when the email does not exist, so an unknown email takes as
// long as a wrong password and response timing does not reveal registered emails.
const DUMMY_PASSWORD_HASH = bcrypt.hashSync('timing-equaliser-not-a-real-password', BCRYPT_SALT_ROUNDS);

export function createAuthToken(user) {
  return jwt.sign({ sub: user.id, role: user.role }, config.jwtSecret, {
    expiresIn: config.jwtExpiresIn,
  });
}

// Pinning the algorithm rejects tokens using "alg: none" or a different
// algorithm. Also used by the WebSocket server to authenticate connections.
export function verifyAuthToken(token) {
  try {
    return jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] });
  } catch {
    throw new ApiError(401, 'Invalid or expired token');
  }
}

// The role is fixed here rather than read from the request, so public signup
// can never create an admin.
export async function signupFan({ name, email, password }) {
  const passwordHash = await bcrypt.hash(password, BCRYPT_SALT_ROUNDS);

  try {
    const user = await User.create({ name, email, passwordHash, role: 'fan' });
    return { token: createAuthToken(user), user };
  } catch (error) {
    // The unique index is the real duplicate check: unlike a findOne before
    // insert, it also stops two simultaneous signups with the same email.
    if (error.code === 11000) {
      throw new ApiError(409, 'Email is already registered');
    }
    throw error;
  }
}

export async function loginUser({ email, password }) {
  const user = await User.findOne({ email }).select('+passwordHash');

  const passwordMatches = await bcrypt.compare(password, user ? user.passwordHash : DUMMY_PASSWORD_HASH);

  // One message for both cases, so the response does not reveal which emails exist.
  if (!user || !passwordMatches) {
    throw new ApiError(401, 'Invalid email or password');
  }

  return { token: createAuthToken(user), user };
}

// Inserts a new admin; never updates an existing account (the unique email
// index makes a clash throw 11000). Only used by the admin setup service
// behind scripts/createAdmin.js, and by tests; deliberately not exposed
// through any route.
export async function createAdminUser({ name, email, password }) {
  const passwordHash = await bcrypt.hash(password, BCRYPT_SALT_ROUNDS);
  return User.create({ name, email, passwordHash, role: 'admin' });
}

// Replaces the password of an existing admin, and of nothing else: the update
// matches only { email, role: 'admin' }. Returns true if an admin was updated.
// Only used by the admin setup service behind scripts/createAdmin.js.
export async function setAdminPassword(email, password) {
  const passwordHash = await bcrypt.hash(password, BCRYPT_SALT_ROUNDS);
  const result = await User.updateOne({ email, role: 'admin' }, { $set: { passwordHash } });
  return result.matchedCount === 1;
}
