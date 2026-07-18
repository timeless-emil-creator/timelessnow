# Deploying Timeless Movements on Cloudflare Pages (no Netlify)

This is a full rebuild of the accounts system with zero Netlify dependency:

- **Hosting:** Cloudflare Pages
- **Database:** Cloudflare D1 (SQLite at the edge)
- **Auth:** hand-rolled — PBKDF2 password hashing + signed session tokens,
  both using the Web Crypto API built into Cloudflare Workers
- **Password-reset emails:** [Resend](https://resend.com) — Cloudflare has
  no built-in way to send email, so a small third-party email API is
  required regardless of platform. Resend's free tier (3,000 emails/month)
  is enough for this.

## Repo structure

Push all of this to a **new** GitHub repo, preserving the folders exactly:

```
your-repo/
  index.html
  wrangler.toml
  schema.sql
  functions/
    api/
      signup.js
      login.js
      forgot-password.js
      reset-password.js
      get-data.js
      save-data.js
    _lib/
      auth.js
```

## 1. Create a Resend account and API key

1. Sign up at [resend.com](https://resend.com) (free).
2. Under **API Keys**, create a new key — copy it, you'll need it below.
3. By default, Resend lets you send from `onboarding@resend.dev` without
   any extra setup, which is fine to start with. If you want emails to
   come from your own domain instead, add and verify that domain under
   **Domains** in Resend, then use an address on it later (see
   `EMAIL_FROM` below).

## 2. Create the D1 database

Install Wrangler if you don't have it, and log in:
```bash
npm install -g wrangler
wrangler login
```

Create the database:
```bash
wrangler d1 create timeless-movements-db
```

This prints a `database_id`. Open `wrangler.toml` in your repo and paste
that ID in place of `REPLACE_WITH_YOUR_DATABASE_ID`.

Run the schema against your new database:
```bash
wrangler d1 execute timeless-movements-db --remote --file=./schema.sql
```

## 3. Create the Cloudflare Pages project

1. Cloudflare dashboard → **Workers & Pages → Create → Pages → Connect to Git**.
2. Select your repo. Framework preset: **None**. Build command: leave blank.
   Build output directory: `/` (the repo root, since `index.html` lives there).
3. Deploy. The first deploy may show 404s on `/api/*` routes until bindings
   and secrets are set — that's expected, continue to the next steps.

## 4. Bind the D1 database to your Pages project

1. In your Pages project → **Settings → Bindings → Add → D1 database**.
2. Variable name: `DB` (must match `wrangler.toml` exactly).
3. Select the `timeless-movements-db` database you created.
4. Save, then **redeploy** (Deployments tab → latest → Retry deployment) —
   bindings only take effect on a fresh deploy.

## 5. Set your environment variables (secrets)

Same **Settings → Environment variables** screen, add:

| Variable | Value |
|---|---|
| `SESSION_SECRET` | A long random string — e.g. run `openssl rand -hex 32` locally and paste the output. This signs login sessions; keep it secret. |
| `RESEND_API_KEY` | The API key from Resend, step 1. |
| `EMAIL_FROM` | Optional. Defaults to `Timeless Movements <onboarding@resend.dev>` if unset. Only set this if you've verified your own domain in Resend. |
| `SITE_URL` | Your Pages URL, e.g. `https://timeless-movements.pages.dev` — used to build the password-reset link in emails. |

Redeploy again after adding these (same as step 4).

## 6. Test it end-to-end

1. Visit your Pages URL — you should see Sign Up / Log In.
2. Sign up with a real email you can check. You should land straight in
   the app (no email confirmation step in this build — see note below).
3. Log a workout, then log out (Profile → Log Out) and log back in — your
   data should still be there.
4. Test **Forgot password**: request a reset, check your email (it'll come
   from Resend), click the link, set a new password, log in with it.

## Notes on deliberate simplifications

- **No email confirmation at signup.** Accounts are active immediately
  after signing up — there's no "click a link to confirm your email"
  step, unlike the Netlify Identity version. This keeps the build simpler.
  If you want it later, it reuses the same token pattern as password
  reset (`generateResetToken`/`hashResetToken` in `functions/_lib/auth.js`)
  — worth asking for if you want it added.
- **Sessions don't auto-refresh.** Session tokens last 30 days
  (`TOKEN_TTL_MS` in `functions/_lib/auth.js`); after that, the user
  just needs to log in again. There's no silent background refresh like
  Netlify Identity had.
- **Rate limiting isn't implemented.** Someone could hammer `/api/login`
  or `/api/signup` with requests. Cloudflare's dashboard has basic WAF/rate
  limiting rules you can turn on for `/api/*` routes if this matters to you.

## Re-embedding on Shopify

Same as before — point your existing Shopify iframe's `src` at your new
Cloudflare Pages URL instead of the old Netlify one. Nothing else changes
on the Shopify side.

## Troubleshooting

- **"Not authenticated" errors immediately after logging in** → the D1
  binding likely isn't set, or you deployed before adding it — redeploy
  after step 4.
- **Signup/login works but `/api/get-data` 500s** → check the binding
  variable name is exactly `DB` (case-sensitive) in both the dashboard
  and `wrangler.toml`.
- **No reset email arrives** → check `RESEND_API_KEY` is set and correct,
  and check Resend's dashboard logs (Emails tab) — it shows delivery
  status per message, including any failures.
- **Changes to `functions/` not taking effect** → Pages Functions deploy
  automatically on every git push; check the Deployments tab for build
  errors if a push doesn't seem to have updated anything.
