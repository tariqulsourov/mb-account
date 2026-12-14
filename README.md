# Modern Beauty BD: Account app

The customer account app for modernbeautybd.com (later at `account.modernbeautybd.com`).

**Done so far (phase 1, step 1):**
- Register / sign in with **Google**
- Register / sign in with a **Bangladeshi mobile number + SMS code (OTP)**
- Account page: set your name, add a verified phone (Google users), connect Google (phone users), sign out

**Stack:** Next.js 16 · [Better Auth](https://www.better-auth.com) 1.7 · MySQL 8 · Tailwind CSS

---

## Run it on your computer (Windows)

You need **Node.js 20.9+** (22 LTS recommended) and **MySQL 8** (Docker Desktop is easiest).

```powershell
cd C:\Workspace\MB_authentication_app
npm install

# 1. Start MySQL (with Docker Desktop running)
docker compose up -d

# 2. Settings
copy .env.example .env   # skip if .env already exists
#    Open .env and set BETTER_AUTH_SECRET (command is in the file),
#    GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.

# 3. Create the database tables
npm run db:migrate

# 4. Start
npm run dev
```

Open http://localhost:3000. With `SMS_PROVIDER=console` the 6-digit code is **printed in the terminal** instead of being sent by SMS.

No Docker? Use any MySQL 8 server (MySQL Installer for Windows, XAMPP/Laragon's MySQL, or a Hostinger MySQL database) and run:

```sql
CREATE DATABASE mb_account CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER 'mb'@'localhost' IDENTIFIED BY 'mb_dev_password';
GRANT ALL ON mb_account.* TO 'mb'@'localhost';
```

Then update `DATABASE_URL` in `.env` if your user, password or port differ.

> Use a **separate database** for this app, not the WordPress database. MySQL 8 is tested; MariaDB 10.6+ should work but hasn't been tested yet.

## Google sign-in setup (once)

1. Go to https://console.cloud.google.com → create or select a project.
2. **APIs & Services → OAuth consent screen**: External, app name "Modern Beauty BD", support email, logo; scopes `email`, `profile`, `openid`.
3. **APIs & Services → Credentials → Create credentials → OAuth client ID → Web application**
   - Authorized JavaScript origins: `http://localhost:3000` (and later `https://account.modernbeautybd.com`)
   - Authorized redirect URIs: `http://localhost:3000/api/auth/callback/google` (and later `https://account.modernbeautybd.com/api/auth/callback/google`)
4. Copy the Client ID and Client secret into `.env`.
5. Before launch, publish the consent screen (Testing → In production).

## Phone OTP: how it works

- Accepts `01712345678`, `1712345678`, `8801712345678`, `+880 1712-345678`, …. Everything is stored as `+8801712345678`.
- Only real BD mobile prefixes (013–019) are accepted.
- 6-digit code, valid 5 minutes, 3 wrong tries then a new code is needed.
- The first successful verification of a new number **creates the account**. Phone-only users get a placeholder email (`8801…@phone.modernbeautybd.invalid`) that is never shown or emailed.
- **Limits** (protect your SMS balance): 1 SMS per number per 60 s, 5 per number per day, 20 per IP per day, plus Better Auth's per-IP rate limiting. Change these in `.env`. The check runs under a database lock, so parallel requests can't slip past it. If the SMS gateway fails, that send doesn't count against the daily limits.

## One customer, one account

- **Phone user connects Google** (account page): the Google account is linked. If the account still has the placeholder email, the verified Gmail address replaces it. The name and photo are filled in only if empty, never overwritten.
- **Phone user signs in with Google on the sign-in page by mistake**: a second account is created. When they add their mobile number on that account page, the code proves the number is theirs, and the old phone-only account is **merged** into the signed-in one and removed (`src/lib/account-link.ts`). If the number belongs to an account that has its own Google login, nothing is merged.
- When you add tables that reference `user.id` (orders, addresses, …), add them to `USER_OWNED_TABLES` in `src/lib/account-link.ts` so merging moves their rows too.

## Client IP behind a proxy

Rate limits and the per-IP SMS limit need the real visitor IP. In production set `TRUSTED_IP_HEADER` to the header your proxy sets (`cf-connecting-ip` for Cloudflare, `x-real-ip` for Nginx with `proxy_set_header X-Real-IP $remote_addr;`). If you use an `x-forwarded-for` chain, also list your proxies in `TRUSTED_PROXIES`; otherwise a chain is ignored, so visitors can't fake their IP.

### Going live with a real SMS gateway

Set `SMS_PROVIDER=bulksmsbd` and fill `BULKSMSBD_API_KEY` / `BULKSMSBD_SENDER_ID`.
Using another gateway (SSL Wireless, Alpha SMS, …)? Add a small function in `src/lib/sms/index.ts`, following the existing pattern.
`SMS_PROVIDER=console` refuses to run in production on purpose.

## Project layout

```
src/lib/auth.ts              Better Auth config: Google, phone OTP, limits, hooks, /account/add-phone
src/lib/account-link.ts      Google profile sync on link, merging duplicate phone accounts
src/lib/phone.ts             BD number normalization / validation
src/lib/sms/index.ts         SMS gateways (console, BulkSMSBD)
src/lib/otp-throttle.ts      Per-number / per-IP OTP limits
src/app/api/auth/[...all]    All auth API endpoints (/api/auth/*)
src/app/sign-in              Sign-in / register page
src/app/account              Account page
src/proxy.ts                 Redirects signed-out visitors away from /account
scripts/migrate.ts           Creates/updates database tables
tests/                       Unit tests (npm test)
```

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Start in development mode |
| `npm run db:migrate` | Create/update database tables (safe to re-run) |
| `npm test` | Unit tests |
| `npm run typecheck` / `npm run lint` | Code checks |
| `npm run build` && `npm start` | Production build and server |

## Next steps (planned)

1. Single sign-on into WordPress/WooCommerce (this app acts as an OpenID Connect provider)
2. Order sync from WooCommerce (webhooks + REST API), order history page
3. Saved addresses, then skin-concern posts with image upload
