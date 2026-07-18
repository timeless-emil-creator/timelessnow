import { requireAuth, jsonResponse } from '../_lib/auth.js';

const MAX_BODY_BYTES = 2 * 1024 * 1024; // 2MB — generous but real ceiling

export async function onRequestPost(context) {
  const { request, env } = context;

  const auth = await requireAuth(request, env);
  if (auth.error) return auth.error;

  const raw = await request.text();
  if (new TextEncoder().encode(raw).length > MAX_BODY_BYTES) {
    return jsonResponse({ error: 'Payload too large' }, 413);
  }

  // Confirm it's valid JSON before writing — a malformed save should never
  // overwrite a user's last-known-good data.
  try {
    JSON.parse(raw);
  } catch (e) {
    return jsonResponse({ error: 'Invalid JSON payload' }, 400);
  }

  await env.DB.prepare('UPDATE users SET data_json = ? WHERE id = ?').bind(raw, auth.userId).run();
  return jsonResponse({ ok: true });
}
