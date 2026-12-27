import { ApiError } from '../utils/ApiError.js';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PASSWORD_MIN_LENGTH = 6;
// bcrypt ignores everything after 72 bytes, so longer passwords are rejected
// rather than silently truncated.
const PASSWORD_MAX_BYTES = 72;
const NAME_MAX_LENGTH = 50;

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function collectEmailAndPasswordErrors(body, errors) {
  if (!isNonEmptyString(body.email)) {
    errors.push('email is required');
  } else if (!EMAIL_PATTERN.test(body.email.trim())) {
    errors.push('email must be a valid email address');
  }

  if (typeof body.password !== 'string' || body.password.length === 0) {
    errors.push('password is required');
  }
}

// Length rules for a new password (signup, admin creation, admin password reset).
function collectPasswordStrengthErrors(password, errors) {
  if (typeof password === 'string' && password.length > 0) {
    if (password.length < PASSWORD_MIN_LENGTH) {
      errors.push(`password must be at least ${PASSWORD_MIN_LENGTH} characters`);
    } else if (Buffer.byteLength(password, 'utf8') > PASSWORD_MAX_BYTES) {
      errors.push(`password must be at most ${PASSWORD_MAX_BYTES} bytes`);
    }
  }
}

// For the admin password reset: the same rules as signup.
export function validateNewPassword(password) {
  const errors = [];
  if (typeof password !== 'string' || password.length === 0) errors.push('password is required');
  collectPasswordStrengthErrors(password, errors);
  if (errors.length > 0) {
    throw new ApiError(400, 'Validation failed', errors);
  }
  return password;
}

export function validateSignupBody(body = {}) {
  const errors = [];

  if (!isNonEmptyString(body.name)) {
    errors.push('name is required');
  } else if (body.name.trim().length > NAME_MAX_LENGTH) {
    errors.push(`name must be at most ${NAME_MAX_LENGTH} characters`);
  }

  collectEmailAndPasswordErrors(body, errors);
  collectPasswordStrengthErrors(body.password, errors);

  if (errors.length > 0) {
    throw new ApiError(400, 'Validation failed', errors);
  }

  // Only these fields are passed on; anything else in the body, including
  // "role", is dropped here.
  return {
    name: body.name.trim(),
    email: body.email.trim().toLowerCase(),
    password: body.password,
  };
}

export function validateLoginBody(body = {}) {
  const errors = [];
  collectEmailAndPasswordErrors(body, errors);

  if (errors.length > 0) {
    throw new ApiError(400, 'Validation failed', errors);
  }

  return {
    email: body.email.trim().toLowerCase(),
    password: body.password,
  };
}
