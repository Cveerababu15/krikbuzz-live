import { ApiError } from '../utils/ApiError.js';

export function notFoundHandler(req, res, next) {
  next(new ApiError(404, `Route not found: ${req.method} ${req.originalUrl}`));
}

// Express recognises error handlers by their four parameters, so `next` must
// stay even though it is unused.
// eslint-disable-next-line no-unused-vars
export function errorHandler(error, req, res, next) {
  const { statusCode, message, details, retryAfterSeconds } = translateError(error);

  if (statusCode >= 500) {
    console.error(error);
  }

  const body = { error: message };
  if (details) {
    body.details = details;
  }
  if (retryAfterSeconds) {
    body.retryAfterSeconds = retryAfterSeconds;
    res.set('Retry-After', String(retryAfterSeconds));
  }
  res.status(statusCode).json(body);
}

function translateError(error) {
  if (error instanceof ApiError) {
    return {
      statusCode: error.statusCode,
      message: error.message,
      details: error.details,
      retryAfterSeconds: error.retryAfterSeconds,
    };
  }

  // Express's router raises this, with status 400, when a path parameter is
  // not valid percent-encoding (for example /api/matches/%E0%A4%A/balls).
  if (error instanceof URIError && error.status === 400) {
    return { statusCode: 400, message: 'Invalid URL encoding' };
  }

  if (error.type === 'entity.parse.failed') {
    return { statusCode: 400, message: 'Request body is not valid JSON' };
  }

  if (error.type === 'entity.too.large') {
    return { statusCode: 413, message: 'Request body is too large' };
  }

  if (error.name === 'ValidationError') {
    const details = Object.values(error.errors).map((fieldError) => fieldError.message);
    return { statusCode: 400, message: 'Validation failed', details };
  }

  if (error.name === 'CastError') {
    return { statusCode: 400, message: `Invalid ${error.path}` };
  }

  // 11000 is MongoDB's unique-index violation code.
  if (error.code === 11000) {
    const duplicateField = Object.keys(error.keyValue || {})[0] || 'field';
    return { statusCode: 409, message: `${duplicateField} already exists` };
  }

  // Unknown errors are bugs or outages: log them, but never send internals to the client.
  return { statusCode: 500, message: 'Internal server error' };
}
