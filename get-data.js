import { requireAuth, jsonResponse } from '../_lib/auth.js';

export async function onRequestGet(context) {
  const { request, env } = context;

  const auth = await requireAuth(request, env);
  if (auth.error) return auth.error;

  const row = await env.DB.prepare('SELECT data_json FROM users WHERE id = ?').bind(auth.userId).first();
  if (!row) return jsonResponse({ error: 'User not found' }, 404);

  let data = null;
  if (row.data_json) {
    try {
      data = JSON.parse(row.data_json);
    } catch (e) {
      data = null; // treat corrupted data as "no data" rather than erroring the whole request
    }
  }

  return jsonResponse({ data });
}
