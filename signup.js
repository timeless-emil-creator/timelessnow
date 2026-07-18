import { hashPassword, issueSessionToken, jsonResponse, isValidEmail } from '../_lib/auth.js';

export async function onRequestPost(context) {
  const { request, env } = context;

  let body;
  try {
    body = await request.json();
  } catch (e) {
    return jsonResponse({ error: 'Invalid request body' }, 400);
  }

  const name = (body.name || '').trim();
  const email = (body.email || '').trim().toLowerCase();
  const password = body.password || '';

  if (!name) return jsonResponse({ error: 'Enter your name.' }, 400);
  if (!isValidEmail(email)) return jsonResponse({ error: 'Enter a valid email address.' }, 400);
  if (password.length < 8) return jsonResponse({ error: 'Password must be at least 8 characters.' }, 400);

  const existing = await env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(email).first();
  if (existing) {
    return jsonResponse({ error: 'An account with this email already exists — try logging in instead.' }, 409);
  }

  const { hash, salt } = await hashPassword(password);
  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();

  await env.DB.prepare(
    'INSERT INTO users (id, email, password_hash, password_salt, name, data_json, created_at) VALUES (?, ?, ?, ?, ?, NULL, ?)'
  ).bind(id, email, hash, salt, name, createdAt).run();

  const token = await issueSessionToken(id, env.SESSION_SECRET);
  return jsonResponse({ token, user: { id, name, email } });
}
