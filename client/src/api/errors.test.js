import { describe, expect, it } from 'vitest';
import { ApiError, NETWORK_MESSAGE, TIMEOUT_MESSAGE, normalizeApiError } from './errors.js';

describe('normalizeApiError', () => {
  it('keeps the server message and field details of a 400', () => {
    const error = normalizeApiError({
      response: { status: 400, data: { error: 'Validation failed', details: ['email must be a valid email address'] }, headers: {} },
    });
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ kind: 'http', status: 400, message: 'Validation failed', details: ['email must be a valid email address'], retryAfterSeconds: null });
  });

  it('reads retryAfterSeconds from a 429 body, or the Retry-After header', () => {
    expect(normalizeApiError({ response: { status: 429, data: { error: 'Too many', retryAfterSeconds: 4 }, headers: {} } }).retryAfterSeconds).toBe(4);
    expect(normalizeApiError({ response: { status: 429, data: { error: 'Too many' }, headers: { 'retry-after': '7' } } }).retryAfterSeconds).toBe(7);
  });

  it('uses a generic message when the body has no error text', () => {
    const error = normalizeApiError({ response: { status: 502, data: '<html>Bad gateway</html>', headers: {} } });
    expect(error).toMatchObject({ kind: 'http', status: 502, message: 'Something went wrong. Please try again.', details: [] });
  });

  it('separates network failures, timeouts and cancellations', () => {
    expect(normalizeApiError({ code: 'ERR_NETWORK', message: 'Network Error' })).toMatchObject({ kind: 'network', status: null, message: NETWORK_MESSAGE });
    expect(normalizeApiError({ code: 'ECONNABORTED' })).toMatchObject({ kind: 'timeout', message: TIMEOUT_MESSAGE });
    expect(normalizeApiError({ code: 'ERR_CANCELED' }).kind).toBe('cancelled');
  });

  it('returns an ApiError unchanged', () => {
    const original = new ApiError({ kind: 'http', status: 404, message: 'Match not found' });
    expect(normalizeApiError(original)).toBe(original);
  });
});
