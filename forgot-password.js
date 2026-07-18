import { generateResetToken, jsonResponse, isValidEmail, sendEmail } from '../_lib/auth.js';

export async function onRequestPost(context) {
  const { request, env } = context;

  let body;
  try {
    body = await request.json();
  } catch (e) {
    return jsonResponse({ error: 'Invalid request body' }, 400);
  }

  const email = (body.email || '').trim().toLowerCase();
  if (!isValidEmail(email)) return jsonResponse({ error: 'Enter a valid email address.' }, 400);

  // Always respond with the same generic message, whether or not the email
  // exists — this prevents using this endpoint to discover which emails
  // have accounts.
  const genericResponse = jsonResponse({
    ok: true,
    message: "If that email has an account, we've sent a reset link. Check your inbox.",
  });

  const user = await env.DB.prepare('SELECT id, name FROM users WHERE email = ?').bind(email).first();
  if (!user) return genericResponse;

  const { raw, hash, expiresAt } = await generateResetToken();

  await env.DB.prepare(
    'INSERT INTO password_resets (token_hash, user_id, expires_at, used) VALUES (?, ?, ?, 0)'
  ).bind(hash, user.id, expiresAt).run();

  const siteUrl = env.SITE_URL || new URL(request.url).origin;
  const resetLink = `${siteUrl}/?reset_token=${raw}`;

  try {
    await sendEmail(env, {
      to: email,
      subject: 'Reset your Timeless Movements password',
      html: `
        <p>Hi ${user.name || ''},</p>
        <p>Someone requested a password reset for your Timeless Movements account. If this was you, click below to set a new password. This link expires in 1 hour.</p>
        <p><a href="${resetLink}">${resetLink}</a></p>
        <p>If you didn't request this, you can safely ignore this email.</p>
      `,
    });
  } catch (err) {
    console.error('Failed to send reset email', err);
    // Still return the generic success response — we don't want to leak
    // email-sending infrastructure errors to the client, and we don't want
    // to reveal account existence via a differing error path either.
  }

  return genericResponse;
}
