import { User } from '../models/User.js';
import { ApiError } from '../utils/ApiError.js';
import { verifyAuthToken } from '../services/authService.js';

function readBearerToken(req) {
  const authorizationHeader = req.headers.authorization || '';
  const [scheme, token] = authorizationHeader.split(' ');
  return scheme === 'Bearer' && token ? token : null;
}

export async function requireAuth(req, res, next) {
  const token = readBearerToken(req);
  if (!token) {
    throw new ApiError(401, 'Authentication required');
  }

  const tokenPayload = verifyAuthToken(token);

  // The role is read from the database, not from the token, so deleting or
  // demoting a user takes effect immediately even for tokens already issued.
  const user = await User.findById(tokenPayload.sub);
  if (!user) {
    throw new ApiError(401, 'User no longer exists');
  }

  req.user = user;
  next();
}

// Must run after requireAuth: router.post('/x', requireAuth, requireAdmin, handler).
export function requireAdmin(req, res, next) {
  if (!req.user || req.user.role !== 'admin') {
    throw new ApiError(403, 'Admin access required');
  }
  next();
}

// Must run after requireAuth. Predictions are for fans; admins run matches.
export function requireFan(req, res, next) {
  if (!req.user || req.user.role !== 'fan') {
    throw new ApiError(403, 'Fan access required');
  }
  next();
}
