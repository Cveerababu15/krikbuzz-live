import { validateSignupBody, validateLoginBody } from '../validators/authValidators.js';
import { signupFan, loginUser } from '../services/authService.js';

// No try/catch needed: Express 5 forwards errors from async handlers to errorHandler.

export async function signup(req, res) {
  const signupData = validateSignupBody(req.body);
  const { token, user } = await signupFan(signupData);
  res.status(201).json({ token, user });
}

export async function login(req, res) {
  const loginData = validateLoginBody(req.body);
  const { token, user } = await loginUser(loginData);
  res.status(200).json({ token, user });
}
