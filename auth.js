/* Shared auth/crypto helpers for Timeless Movements' Cloudflare Pages Functions.
   Files under functions/_lib/ are not routable — they're plain modules
   imported by the actual API endpoint files. */

const PBKDF2_ITERATIONS = 100000;
const TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const RESET_TOKEN_TTL_MS = 60 * 60 * 1000; // 1 hour

function bufToHex(buf) {
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}
function hexToBuf(hex) {
  const arr = new Uint8Array(hex.length / 2);
  for (let i = 0; i < arr.length; i++) arr[i] = parseInt(hex.substr(i * 2, 2), 16);
  return arr.buffer;
}
function timingSafeEqualHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Hash a plaintext password with PBKDF2-SHA256 and a fresh random salt. */
export async function hashPassword(password) {
  const enc = new TextEncoder();
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const keyMaterial = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    keyMaterial, 256
  );
  return { hash: bufToHex(bits), salt: bufToHex(salt.buffer) };
}

/** Verify a plaintext password against a stored hash+salt. Constant-time compare. */
export async function verifyPassword(password, saltHex, hashHex) {
  const enc = new TextEncoder();
  const salt = hexToBuf(saltHex);
  const keyMaterial = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    keyMaterial, 256
  );
  return timingSafeEqualHex(bufToHex(bits), hashHex);
}

function base64url(str) {
  return btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function base64urlFromBuffer(buf) {
  let bin = '';
  new Uint8Array(buf).forEach(b => bin += String.fromCharCode(b));
  return base64url(bin);
}
function base64urlToBuffer(b64url) {
  let b64 = b64url.replace(/-/g, '+').replace(/_/g, '/');
  while (b64.length % 4) b64 += '=';
  const bin = atob(b64);
  const buf = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
  return buf.buffer;
}
function base64urlDecode(b64url) {
  let b64 = b64url.replace(/-/g, '+').replace(/_/g, '/');
  while (b64.length % 4) b64 += '=';
  return atob(b64);
}

/** Sign a minimal HMAC-SHA256 session token (payload.signature, both base64url). */
export async function signToken(payload, secret) {
  const enc = new TextEncoder();
  const payloadB64 = base64url(JSON.stringify(payload));
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(payloadB64));
  return `${payloadB64}.${base64urlFromBuffer(sig)}`;
}

/** Verify a session token's signature and expiry. Returns the payload or null. */
export async function verifyToken(token, secret) {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;
  try {
    const enc = new TextEncoder();
    const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
    const sig = base64urlToBuffer(sigB64);
    const valid = await crypto.subtle.verify('HMAC', key, sig, enc.encode(payloadB64));
    if (!valid) return null;
    const payload = JSON.parse(base64urlDecode(payloadB64));
    if (payload.exp && Date.now() > payload.exp) return null;
    return payload;
  } catch (e) {
    return null;
  }
}

/** Issue a new session token for a user id, valid for TOKEN_TTL_MS. */
export function issueSessionToken(userId, secret) {
  return signToken({ sub: userId, exp: Date.now() + TOKEN_TTL_MS }, secret);
}

/** Pull the bearer token out of a request's Authorization header. */
export function getBearerToken(request) {
  const header = request.headers.get('Authorization') || '';
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1] : null;
}

/** Require a valid session; returns the decoded payload or a 401 Response. */
export async function requireAuth(request, env) {
  const token = getBearerToken(request);
  if (!token) return { error: jsonResponse({ error: 'Not authenticated' }, 401) };
  const payload = await verifyToken(token, env.SESSION_SECRET);
  if (!payload || !payload.sub) return { error: jsonResponse({ error: 'Not authenticated' }, 401) };
  return { userId: payload.sub };
}

/** Generate a random reset token; returns both the raw token (goes in the
    email link) and its SHA-256 hash (goes in the database). Storing only
    the hash means a database leak alone doesn't expose usable tokens. */
export async function generateResetToken() {
  const raw = bufToHex(crypto.getRandomValues(new Uint8Array(32)).buffer);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
  return { raw, hash: bufToHex(digest), expiresAt: Date.now() + RESET_TOKEN_TTL_MS };
}
export async function hashResetToken(raw) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
  return bufToHex(digest);
}

export function jsonResponse(body, status) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

export function isValidEmail(email) {
  return typeof email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

/** Sends an email via the Resend API. Requires env.RESEND_API_KEY. */
export async function sendEmail(env, { to, subject, html }) {
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: env.EMAIL_FROM || 'Timeless Movements <onboarding@resend.dev>',
      to: [to],
      subject,
      html,
    }),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Email send failed (${res.status}): ${text}`);
  }
  return res.json();
}
