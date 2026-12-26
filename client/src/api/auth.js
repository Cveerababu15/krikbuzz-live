import { apiClient } from './client.js';

// POST /api/auth/signup -> 201 { token, user }. Always creates a fan account.
export async function signupRequest({ name, email, password }, client = apiClient) {
  const { data } = await client.post('/auth/signup', { name, email, password });
  return data;
}

// POST /api/auth/login -> 200 { token, user }
export async function loginRequest({ email, password }, client = apiClient) {
  const { data } = await client.post('/auth/login', { email, password });
  return data;
}
