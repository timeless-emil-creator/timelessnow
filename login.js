import { verifyPassword, issueSessionToken, jsonResponse, isValidEmail } from '../_lib/auth.js';

export async function onRequestPost(context) {
  const { request, env } = context;

  let body;
  try {
    body = await request.json();
  } catch (e) {
    return jsonResponse({ error: 'Invalid request body' }, 400);
  }

  const email = (body.email || '').trim().toLowerCase();
  const password = body.password || '';

  if (!isValidEmail(email) || !password) {
    return jsonResponse({ error: "That email and password don't match our records." }, 401);
  }

  const user = await env.DB.prepare(
    'SELECT id, name, email, password_hash, password_salt FROM users WHERE email = ?'
  ).bind(email).first();

  // Deliberately generic error either way — don't reveal whether the
  // email exists at all.
  if (!user) {
    return jsonResponse({ error: "That email and password don't match our records." }, 401);
  }

  const valid = await verifyPassword(password, user.password_salt, user.password_hash);
  if (!valid) {
    return jsonResponse({ error: "That email and password don't match our records." }, 401);
  }

  const token = await issueSessionToken(user.id, env.SESSION_SECRET);
  return jsonResponse({ token, user: { id: user.id, name: user.name, email: user.email } });
}
