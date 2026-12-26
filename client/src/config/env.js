// Runtime configuration from Vite environment variables (VITE_* only).
// In development the local backend is the default. A production build without
// the variables would silently call localhost, so it reports a config error.

const DEV_API_BASE_URL = 'http://localhost:5000/api';
const DEV_WS_BASE_URL = 'ws://localhost:5000/ws';

function trimTrailingSlash(value) {
  return value.replace(/\/+$/, '');
}

export function readEnv(source = import.meta.env) {
  const isProduction = Boolean(source.PROD);
  const apiBaseUrl = source.VITE_API_BASE_URL || (isProduction ? '' : DEV_API_BASE_URL);
  const wsBaseUrl = source.VITE_WS_BASE_URL || (isProduction ? '' : DEV_WS_BASE_URL);

  const missing = [];
  if (!apiBaseUrl) missing.push('VITE_API_BASE_URL');
  if (!wsBaseUrl) missing.push('VITE_WS_BASE_URL');

  return {
    apiBaseUrl: trimTrailingSlash(apiBaseUrl),
    wsBaseUrl: trimTrailingSlash(wsBaseUrl),
    configError: missing.length > 0 ? `Missing environment variables: ${missing.join(', ')}` : null,
  };
}

export const env = readEnv();
