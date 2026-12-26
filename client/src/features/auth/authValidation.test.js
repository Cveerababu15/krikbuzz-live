import { describe, expect, it } from 'vitest';
import { mapServerDetails, validateLogin, validateSignup } from './authValidation.js';

describe('auth validation (mirrors the backend rules)', () => {
  it('requires a valid email and a password to log in', () => {
    expect(validateLogin({ email: '', password: '' })).toEqual({ email: 'Enter your email address', password: 'Enter your password' });
    expect(validateLogin({ email: 'asha@', password: 'x' })).toEqual({ email: 'Enter a valid email address' });
    expect(validateLogin({ email: ' asha@example.com ', password: 'x' })).toEqual({});
  });

  it('checks the name length after trimming', () => {
    expect(validateSignup({ name: '   ', email: 'a@b.co', password: 'secret1' }).name).toBe('Enter your name');
    expect(validateSignup({ name: 'x'.repeat(51), email: 'a@b.co', password: 'secret1' }).name).toMatch(/at most 50/);
    expect(validateSignup({ name: ` ${'x'.repeat(50)} `, email: 'a@b.co', password: 'secret1' }).name).toBeUndefined();
  });

  it('checks the password: at least 6 characters, at most 72 bytes', () => {
    expect(validateSignup({ name: 'A', email: 'a@b.co', password: '12345' }).password).toMatch(/at least 6/);
    expect(validateSignup({ name: 'A', email: 'a@b.co', password: 'x'.repeat(72) }).password).toBeUndefined();
    // 25 three-byte characters = 75 bytes, although only 25 characters
    expect(validateSignup({ name: 'A', email: 'a@b.co', password: '€'.repeat(25) }).password).toMatch(/72 bytes/);
  });

  it('maps server details to fields by their first word', () => {
    expect(mapServerDetails(['email must be a valid email address', 'password is required', 'something else'], ['email', 'password'])).toEqual({
      fieldErrors: { email: 'Email must be a valid email address', password: 'Password is required' },
      other: ['something else'],
    });
  });
});
