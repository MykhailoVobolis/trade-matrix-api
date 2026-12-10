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

Google OAuth uses separate frontend redirects. Successful authentication sets the refresh cookie and redirects to `GOOGLE_AUTH_SUCCESS_REDIRECT_URL` (default `http://localhost:3000/app`). Access denials redirect to `GOOGLE_AUTH_ERROR_REDIRECT_URL` with URL-encoded `error` and `message` query parameters. If the error URL is unset, the API uses `/app/sign-in` on the origin of `GOOGLE_AUTH_SUCCESS_REDIRECT_URL` (or `http://localhost:3000/app/sign-in` when neither URL is configured). The error codes include `REGISTRATION_RESTRICTED`, `ACCOUNT_BLOCKED`, and `ACCESS_EXPIRED`; the sign-in page should display the message and must not attempt to restore a session for these error redirects.

## Per-user access administration

Administrators can manage registered users independently of the registration mode. New and existing accounts have unlimited access by default. The admin user list excludes the verified `ADMIN_EMAIL` account and includes active sessions, device and location details, access expiry, and account status (`BLOCKED`, `EXPIRED`, `ACTIVE`, or `UNLIMITED`).

- `GET /api/admin/users?page=1&limit=5&search=Jane%20Doe` lists users. `search` matches partial substrings in email, first name, and last name case-insensitively. Every whitespace-separated word must match at least one field; words may match different fields, and their order does not matter. `page` defaults to 1 and `limit` defaults to 5 (range 1–100).
- `PATCH /api/admin/users/:userId/access-term` accepts `{ "unit": "DAYS", "value": 14 }`, `{ "unit": "MONTHS", "value": 2 }`, or `{ "unit": "UNLIMITED" }`. Every change starts from the current server time. A day is 24 hours; months use UTC calendar arithmetic and clamp to the target month's last day.
- `POST /api/admin/users/:userId/block` blocks the account and revokes its active sessions in the same database transaction.
- `POST /api/admin/users/:userId/unblock` unblocks the account. The user must sign in again because blocked sessions were revoked.

Access limits apply in both `OPEN` and `RESTRICTED` modes. The allowlist controls new registration only; removing an email does not block an existing account. `ACCOUNT_BLOCKED` and `ACCESS_EXPIRED` are stable `403` error codes; their messages direct the user to contact the administrator. Attempts to limit, block, or unblock the verified administrator return `403` with `ADMIN_ACCOUNT_PROTECTED`.

## Allowlist and pending access terms

Allowlist entries can also configure the access term that will be assigned when an account is first verified. This works in both `RESTRICTED` and `OPEN` registration modes. The default for a new entry is unlimited access.

- `POST /api/admin/allowed-emails` accepts `{ "email": "user@example.com" }` for the legacy unlimited default, or `{ "email": "user@example.com", "accessTerm": { "unit": "DAYS", "value": 14 } }`. If present, `accessTerm` must be an object; `null` and arrays return `400`. Supported terms are `DAYS` and `MONTHS` with a positive safe-integer `value`, or `{ "unit": "UNLIMITED" }` without `value`.
- An explicit term for a new or unverified account is assigned only after successful local email verification or its first Google verification/creation. The pending term is consumed once. Re-login, 2FA, refresh, and callback retries do not restart it.
- When an already verified account is added with an explicit term, its access expiry is updated immediately from the server time. Adding it without `accessTerm` preserves its existing expiry, including through a pending account's later email verification. Changing a term never unblocks an account.
- `GET /api/admin/allowed-emails?page=1&limit=5` returns `accessTerm` (`state`, `unit`, `value`, `appliedAt`) and a `user` object with the linked account's current verification, expiry, blocked timestamp, and access status. `user` is `null` if no account is linked. Pagination defaults to 5 records, accepts limits from 1 to 100, and sorts by email ascending.
- A list item and the successful POST/PATCH response have this shape (timestamps are ISO 8601; `user` is `null` before a user is linked):

  ```json
  {
    "id": "clx123abc0000xyz987",
    "email": "user@example.com",
    "createdAt": "2026-12-09T10:00:00.000Z",
    "accessTerm": {
      "state": "PENDING",
      "unit": "DAYS",
      "value": 14,
      "appliedAt": null
    },
    "user": null
  }
  ```

- `PATCH /api/admin/allowed-emails/:id/access-term` accepts the term object directly, for example `{ "unit": "MONTHS", "value": 2 }`. It updates a pending configuration or immediately updates the linked verified user's expiry. For an unverified linked account, the term remains pending until verification.
- If a linked account is deleted, the applied marker remains, so registering the same email again does not automatically restart the old term. Explicitly patching the allowlist entry resets it to pending for the next registration.
- `DELETE /api/admin/allowed-emails/:id` removes the allowlist entry and pending configuration only; it does not change an existing user's access, block state, or sessions.

Invalid term payloads return `400` (positive safe-integer `value` required for `DAYS`/`MONTHS`; `value` is forbidden for `UNLIMITED`); a duplicate email returns `409`; a missing allowlist ID returns `404`. Assigning or changing a term for `ADMIN_EMAIL` returns `403`, for example `{ "statusCode": 403, "error": "Forbidden", "code": "ADMIN_ACCOUNT_PROTECTED", "message": "The administrator account cannot be assigned an access term." }`. A user blocked or expired under an assigned term is rejected by backend access checks with `ACCOUNT_BLOCKED` or `ACCESS_EXPIRED` respectively.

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
GOOGLE_AUTH_SUCCESS_REDIRECT_URL=http://localhost:3000/app
GOOGLE_AUTH_ERROR_REDIRECT_URL=http://localhost:3000/app/sign-in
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
