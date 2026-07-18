import { hashPassword, hashResetToken, jsonResponse } from '../_lib/auth.js';

export async function onRequestPost(context) {
  const { request, env } = context;

  let body;
  try {
    body = await request.json();
  } catch (e) {
    return jsonResponse({ error: 'Invalid request body' }, 400);
  }

  const token = (body.token || '').trim();
  const newPassword = body.newPassword || '';

  if (!token) return jsonResponse({ error: 'Missing reset token.' }, 400);
  if (newPassword.length < 8) return jsonResponse({ error: 'Password must be at least 8 characters.' }, 400);

  const tokenHash = await hashResetToken(token);
  const record = await env.DB.prepare(
    'SELECT token_hash, user_id, expires_at, used FROM password_resets WHERE token_hash = ?'
  ).bind(tokenHash).first();

  if (!record || record.used || Date.now() > record.expires_at) {
    return jsonResponse({ error: 'This reset link is invalid or has expired. Request a new one.' }, 400);
  }

  const { hash, salt } = await hashPassword(newPassword);

  await env.DB.batch([
    env.DB.prepare('UPDATE users SET password_hash = ?, password_salt = ? WHERE id = ?')
      .bind(hash, salt, record.user_id),
    env.DB.prepare('UPDATE password_resets SET used = 1 WHERE token_hash = ?')
      .bind(tokenHash),
  ]);

  return jsonResponse({ ok: true, message: 'Password updated. You can now log in.' });
}
