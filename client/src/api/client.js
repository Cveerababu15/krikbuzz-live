import axios from 'axios';
import { env } from '../config/env.js';
import { normalizeApiError } from './errors.js';
import { readSession } from '../features/auth/tokenStorage.js';

// One axios instance for the whole app.
//  - The bearer token is read from storage on every request, so it is always
//    the current session.
//  - Every error is converted to an ApiError.
//  - A 401 on a request that carried a token means the session is no longer
//    valid; the registered handler (AuthProvider) logs the user out. A 401 on
//    login itself ("Invalid email or password") carries no token and is left
//    to the form.
export function createApiClient({ baseURL = env.apiBaseUrl, getToken = () => readSession()?.token } = {}) {
  const client = axios.create({
    baseURL,
    timeout: 15000,
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
  });

  let unauthorizedHandler = null;

  client.interceptors.request.use((config) => {
    const token = getToken();
    if (token && !config.headers.Authorization) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  });

  client.interceptors.response.use(
    (response) => response,
    (error) => {
      const apiError = normalizeApiError(error);
      const sentToken = Boolean(error?.config?.headers?.Authorization);
      if (apiError.status === 401 && sentToken && unauthorizedHandler) {
        unauthorizedHandler(apiError);
      }
      return Promise.reject(apiError);
    },
  );

  client.setUnauthorizedHandler = (handler) => {
    unauthorizedHandler = handler;
    return () => {
      if (unauthorizedHandler === handler) unauthorizedHandler = null;
    };
  };

  return client;
}

export const apiClient = createApiClient();
