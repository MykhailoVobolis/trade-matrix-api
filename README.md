# Trade Matrix API

NestJS API for authentication, user management, file-backed avatar uploads, and PostgreSQL persistence via Prisma.

## Local development

1. Install dependencies:

```bash
pnpm install
```

2. Start PostgreSQL and Redis in Docker:

```bash
docker compose up -d db redis
```

3. Set `ADMIN_EMAIL`, `DATABASE_URL`, and `REDIS_URL` in `.env` for the host machine:

```env
ADMIN_EMAIL="admin@example.com"
DATABASE_URL="postgresql://postgres:postgres@localhost:5433/trade_matrix?schema=public"
REDIS_URL="redis://localhost:6379"
```

4. Apply Prisma migrations:

```bash
pnpm prisma:migrate:deploy
```

5. Start the API:

```bash
pnpm start:dev
```

Swagger is available at `http://localhost:8000/docs`.

Registration starts in restricted mode. Add `ADMIN_EMAIL` as the email of the first administrator. In restricted mode, other email addresses must be added to the allowed list through the admin API before registration. The paginated allowlist endpoint defaults to 5 records per page (frontend may pass `limit` from 1 to 100). A blocked signup returns `403` with code `REGISTRATION_RESTRICTED` and instructs the user to contact the administrator.

When Google registration is restricted, the OAuth callback redirects to `GOOGLE_AUTH_SUCCESS_REDIRECT_URL` with `error=REGISTRATION_RESTRICTED` and a message for the user interface. A blocked or expired Google account redirects with `error=ACCOUNT_BLOCKED` or `error=ACCESS_EXPIRED`.

## Per-user access administration

Administrators can manage registered users independently of the registration mode. New and existing accounts have unlimited access by default. The admin user list excludes the verified `ADMIN_EMAIL` account and includes active sessions, device and location details, access expiry, and account status (`BLOCKED`, `EXPIRED`, `ACTIVE`, or `UNLIMITED`).

- `GET /api/admin/users?page=1&limit=5&search=Jane%20Doe` lists users. `search` matches partial substrings in email, first name, and last name case-insensitively. Every whitespace-separated word must match at least one field; words may match different fields, and their order does not matter. `page` defaults to 1 and `limit` defaults to 5 (range 1–100).
- `PATCH /api/admin/users/:userId/access-term` accepts `{ "unit": "DAYS", "value": 14 }`, `{ "unit": "MONTHS", "value": 2 }`, or `{ "unit": "UNLIMITED" }`. Every change starts from the current server time. A day is 24 hours; months use UTC calendar arithmetic and clamp to the target month's last day.
- `POST /api/admin/users/:userId/block` blocks the account and revokes its active sessions in the same database transaction.
- `POST /api/admin/users/:userId/unblock` unblocks the account. The user must sign in again because blocked sessions were revoked.

Access limits apply in both `OPEN` and `RESTRICTED` modes. The allowlist controls new registration only; removing an email does not block an existing account. `ACCOUNT_BLOCKED` and `ACCESS_EXPIRED` are stable `403` error codes; their messages direct the user to contact the administrator. Attempts to limit, block, or unblock the verified administrator return `403` with `ADMIN_ACCOUNT_PROTECTED`.

## Run in Docker

To run both the API and the database in Docker:

```bash
docker compose up --build
```

Inside the `api` container, `DATABASE_URL` must point to the `db` service:

```env
DATABASE_URL="postgresql://postgres:postgres@db:5432/trade_matrix?schema=public"
```

## Deployment environment variables

Set these variables in the deployment environment before starting the API.

### Required

```env
NODE_ENV=production
PORT=8000
ADMIN_EMAIL=admin@example.com
DATABASE_URL=
REDIS_URL=

JWT_ACCESS_SECRET=
JWT_REFRESH_SECRET=
PASSWORD_RESET_TOKEN_SECRET=
TWO_FACTOR_TOKEN_SECRET=
TOTP_ISSUER=TradeMatrix

AUTH_REFRESH_COOKIE_NAME=refresh_token
AUTH_TWO_FACTOR_COOKIE_NAME=two_factor_token
AUTH_COOKIE_DOMAIN=
AUTH_COOKIE_SECURE=true

MAIL_FROM=
MAIL_REPLY_TO=
BREVO_API_KEY=

GOOGLE_AUTH_CLIENT_ID=
GOOGLE_AUTH_CLIENT_SECRET=
GOOGLE_AUTH_CALLBACK_URL=
GOOGLE_AUTH_SUCCESS_REDIRECT_URL=
GOOGLE_AUTH_TWO_FACTOR_REDIRECT_URL=

CLOUD_NAME=
CLOUD_KEY=
CLOUD_SECRET=
```

### Optional

```env
CORS_ORIGIN=*
IPINFO_TOKEN=
```

## Notes

- Run `pnpm prisma:migrate:deploy` during deployment before serving traffic.
- `AUTH_COOKIE_SECURE` should be `true` in production behind HTTPS.
- `MAIL_FROM` is the sender identity shown to Brevo. `MAIL_REPLY_TO` controls where replies go.
- `BREVO_API_KEY` is required for transactional email delivery over HTTPS via the Brevo API.
- Redis is required for registry import processing. On Railway, add a Redis database service and set `REDIS_URL` on the API service to `${{Redis.REDIS_URL}}` (replace `Redis` with the actual service name if different).
- Registry imports are processed sequentially with up to 3 attempts and exponential backoff. Jobs that remain queued or processing for more than 60 minutes are marked as failed.
- The current intermediate queue stores uploaded file buffers in the API process. A process restart cannot resume an uploaded file until Object Storage is added.
- Google auth requires the callback URL to match the value configured in Google Cloud.
