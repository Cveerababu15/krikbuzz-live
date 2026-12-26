import axios from 'axios';

// Every failed API call becomes an ApiError, so screens handle failures one way:
//   kind: 'http' (the server answered), 'network', 'timeout' or 'cancelled'
//   status, message (the server's own error text when it sent one), details[],
//   retryAfterSeconds (429 responses)
export class ApiError extends Error {
  constructor({ kind, status = null, message, details = [], retryAfterSeconds = null }) {
    super(message);
    this.name = 'ApiError';
    this.kind = kind;
    this.status = status;
    this.details = details;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export const NETWORK_MESSAGE = "Can't reach the Krikbuzz server. Check your connection and try again.";
export const TIMEOUT_MESSAGE = 'The server took too long to respond. It may be waking up; try again in a moment.';
const FALLBACK_MESSAGE = 'Something went wrong. Please try again.';

function parseRetryAfter(body, headers) {
  if (body && Number.isFinite(body.retryAfterSeconds)) return body.retryAfterSeconds;
  const header = headers?.['retry-after'];
  const seconds = Number.parseInt(header, 10);
  return Number.isFinite(seconds) ? seconds : null;
}

export function normalizeApiError(error) {
  if (error instanceof ApiError) return error;

  if (axios.isCancel(error) || error?.code === 'ERR_CANCELED') {
    return new ApiError({ kind: 'cancelled', message: 'Request cancelled' });
  }

  const response = error?.response;
  if (!response) {
    const timedOut = error?.code === 'ECONNABORTED' || error?.code === 'ETIMEDOUT';
    return new ApiError({
      kind: timedOut ? 'timeout' : 'network',
      message: timedOut ? TIMEOUT_MESSAGE : NETWORK_MESSAGE,
    });
  }

  const body = response.data && typeof response.data === 'object' ? response.data : null;
  const message = typeof body?.error === 'string' && body.error ? body.error : FALLBACK_MESSAGE;
  const details = Array.isArray(body?.details) ? body.details.filter((item) => typeof item === 'string') : [];

  return new ApiError({
    kind: 'http',
    status: response.status,
    message,
    details,
    retryAfterSeconds: response.status === 429 ? parseRetryAfter(body, response.headers) : null,
  });
}
