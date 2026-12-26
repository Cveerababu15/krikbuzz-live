// Client-side checks that mirror the backend rules (authValidators.js), so
// most mistakes are caught before a request. The server still decides.

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const NAME_MAX = 50;
export const PASSWORD_MIN = 6;
export const PASSWORD_MAX_BYTES = 72;

function byteLength(value) {
  return new TextEncoder().encode(value).length;
}

function validateEmail(email) {
  const value = email.trim();
  if (!value) return 'Enter your email address';
  if (!EMAIL_PATTERN.test(value)) return 'Enter a valid email address';
  return null;
}

export function validateLogin({ email, password }) {
  const errors = {};
  const emailError = validateEmail(email);
  if (emailError) errors.email = emailError;
  if (!password) errors.password = 'Enter your password';
  return errors;
}

export function validateSignup({ name, email, password }) {
  const errors = {};
  const trimmedName = name.trim();
  if (!trimmedName) errors.name = 'Enter your name';
  else if (trimmedName.length > NAME_MAX) errors.name = `Name must be at most ${NAME_MAX} characters`;

  const emailError = validateEmail(email);
  if (emailError) errors.email = emailError;

  if (!password) errors.password = 'Choose a password';
  else if (password.length < PASSWORD_MIN) errors.password = `Password must be at least ${PASSWORD_MIN} characters`;
  else if (byteLength(password) > PASSWORD_MAX_BYTES) errors.password = 'Password is too long (at most 72 bytes)';
  return errors;
}

// Maps the server's details[] ("email must be a valid email address") to
// fields by their first word; anything unmatched becomes a form-level message.
export function mapServerDetails(details, fields) {
  const fieldErrors = {};
  const other = [];
  for (const detail of details) {
    const field = fields.find((name) => detail.toLowerCase().startsWith(name.toLowerCase()));
    if (field && !fieldErrors[field]) {
      fieldErrors[field] = detail.charAt(0).toUpperCase() + detail.slice(1);
    } else {
      other.push(detail);
    }
  }
  return { fieldErrors, other };
}
