# Frontend API contract: registration and user access

- Backend branch: `feature/role-based-access-registration`.
- Compared with: `develop` (`211cea7`).
- Source revision for the original contract: `153d1f4`.
- Frontend is maintained in a separate repository; this document describes the API delta for that integration.

## Common conventions

Base path is `/api`. Protected endpoints require `Authorization: Bearer <accessToken>`. Send cookies with `credentials: "include"` or `withCredentials: true` for auth flows that use them.

Refresh and pending 2FA tokens are stored in HttpOnly cookies, not returned as JSON fields. Default cookie names are `refresh_token` and `two_factor_token`; cookies use `Secure`, `SameSite=None`, and path `/api/auth`.

Date values in JSON are ISO 8601 UTC strings or `null`. IDs are opaque strings. Unknown request fields are rejected with `400`.

## Roles and registration access

```ts
type UserRole = 'ADMIN' | 'USER';
type RegistrationMode = 'RESTRICTED' | 'OPEN';
```

The backend derives `ADMIN` from a verified email matching `ADMIN_EMAIL`. Other users have role `USER`. Auth and profile responses include the effective role. There is no `GET /api/auth/me`; auth user objects do not include access expiry or block status.

`RESTRICTED` and the allowed-email list govern registration of prospective users. `OPEN` allows registration without an allowlist entry. After registration, removing an email from the allowlist does not restrict that account. Per-user block and expiry apply in both modes.

The initial registration mode is `RESTRICTED`. There is no public endpoint for reading the mode.

## Registration policy and allowed emails

All endpoints below require `ADMIN`.

| Method and path                                | Request                                            | Success                       |
| ---------------------------------------------- | -------------------------------------------------- | ----------------------------- |
| `GET /api/admin/registration-policy`           | —                                                  | `200 { mode, updatedAt }`     |
| `PATCH /api/admin/registration-policy`         | `{ "mode": "OPEN" }` or `{ "mode": "RESTRICTED" }` | `200 { mode, updatedAt }`     |
| `GET /api/admin/allowed-emails?page=1&limit=5` | `page`, `limit`                                    | `200 Paginated<AllowedEmail>` |
| `POST /api/admin/allowed-emails`               | `{ "email": "user@example.com" }`                  | `201 AllowedEmail`            |
| `DELETE /api/admin/allowed-emails/:id`         | allowlist entry ID                                 | `200 { message }`             |

```ts
interface RegistrationPolicy {
  mode: RegistrationMode;
  updatedAt: string | null;
}

interface AllowedEmail {
  id: string;
  email: string;
  createdAt: string;
}

interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
}
```

`page` defaults to `1`; `limit` defaults to `5` and accepts integers from `1` to `100`. The list is sorted by `email ASC`. Email is trimmed and lowercased. Duplicate additions return `409`; deleting a missing entry returns `404`. Allowlist search is not supported.

## Admin user list

```http
GET /api/admin/users?page=1&limit=5&search=Jane%20Doe
Authorization: Bearer <accessToken>
```

Requires `ADMIN`. Returns `200 Paginated<AdminUser>`.

| Query parameter | Type    | Default | Rules                                           |
| --------------- | ------- | ------- | ----------------------------------------------- |
| `page`          | integer | `1`     | Minimum `1`                                     |
| `limit`         | integer | `5`     | Range `1..100`                                  |
| `search`        | string  | omitted | Optional, maximum 100 characters after trimming |

Search is case-insensitive and matches partial substrings in `email`, `firstName`, and `lastName`. The trimmed query is split into whitespace-separated words. Every word must match at least one of those fields; words may match different fields, so `jane doe` matches first name `Jane` and last name `Doe`. Word order does not matter. Missing, empty, or whitespace-only search returns the unfiltered list.

Search and exclusion of the verified `ADMIN_EMAIL` account are applied before pagination and `total` calculation. Sorting remains `createdAt DESC`, then `id DESC`. Without `search`, the endpoint returns all listable users in pages. No other filters or sort parameters are supported.

```ts
type UserAccessStatus = 'BLOCKED' | 'EXPIRED' | 'ACTIVE' | 'UNLIMITED';

interface AdminUserSession {
  id: string;
  device: string;
  location: string | null;
  createdAt: string;
  updatedAt: string;
  isActive: boolean;
}

interface AdminUser {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  role: UserRole;
  emailVerified: boolean;
  accessExpiresAt: string | null;
  blockedAt: string | null;
  accessStatus: UserAccessStatus;
  sessions: AdminUserSession[];
}
```

Only active, unrevoked sessions are returned. `device` includes available device/browser and OS information; there is no separate `os` field. Unknown devices use `"Unknown device"`. Location can be `null`; raw IP and User-Agent are not returned. `updatedAt` is the session's last-used time, falling back to `createdAt`.

`accessStatus` precedence is: `BLOCKED` when `blockedAt` is set; `EXPIRED` when `now >= accessExpiresAt`; `ACTIVE` when an expiry is set and has not passed; otherwise `UNLIMITED`. A user can have an active session while their account access is `EXPIRED`.

## Per-user access term

```http
PATCH /api/admin/users/:userId/access-term
Authorization: Bearer <accessToken>
Content-Type: application/json
```

Requires `ADMIN`. Request variants:

```json
{ "unit": "DAYS", "value": 14 }
```

```json
{ "unit": "MONTHS", "value": 2 }
```

```json
{ "unit": "UNLIMITED" }
```

Success is `200 AdminUserAccess`, with `id`, `accessExpiresAt`, `blockedAt`, and `accessStatus`.

- `DAYS` and `MONTHS` require a positive safe integer JSON number. Strings, booleans, fractions, `null`, zero, negative, missing, or too-large values return `400`.
- For `UNLIMITED`, omit `value`; providing it, including `null`, returns `400`.
- Every update starts from the current server time. A day is 24 hours. Months use UTC calendar arithmetic, preserve time of day, and clamp to the target month's last day.
- `UNLIMITED` sets `accessExpiresAt` to `null`. Changing the term does not unblock the account.
- Missing user returns `404`; attempts to change the verified administrator return `403 ADMIN_ACCOUNT_PROTECTED`.

## Block and unblock

Both endpoints require `ADMIN`, take no body, and return `200 AdminUserAccess`:

```http
POST /api/admin/users/:userId/block
POST /api/admin/users/:userId/unblock
```

Blocking sets `blockedAt`, revokes active sessions, and invalidates pending 2FA challenges. It preserves the account and access expiry. Unblocking clears `blockedAt`, does not restore revoked sessions, and requires a new login. If the expiry has passed, the resulting status is `EXPIRED`. Missing user returns `404`; the verified administrator cannot be blocked or unblocked (`403 ADMIN_ACCOUNT_PROTECTED`). There is no admin account-deletion endpoint.

## Auth behavior and access errors

Auth request bodies and successful response shapes remain unchanged, except role values now use `ADMIN` / `USER`.

| Endpoint                              | Success                             | Access behavior                                                                  |
| ------------------------------------- | ----------------------------------- | -------------------------------------------------------------------------------- |
| `POST /api/auth/register`             | `201`                               | May return `403 REGISTRATION_RESTRICTED`                                         |
| `POST /api/auth/register/resend-code` | `200`                               | Rechecks registration policy                                                     |
| `POST /api/auth/register/verify`      | `200 AuthResponse`                  | Rechecks policy; may also return `ACCOUNT_BLOCKED` / `ACCESS_EXPIRED`            |
| `POST /api/auth/login`                | `200 AuthResponse` or 2FA challenge | For existing accounts checks block and expiry, not allowlist                     |
| `POST /api/auth/2fa/verify`           | `200 AuthResponse`                  | Rechecks account status before issuing a session                                 |
| `POST /api/auth/2fa/resend`           | `200` 2FA challenge                 | Invalidated/expired challenges cannot be reused                                  |
| `POST /api/auth/refresh`              | `200 AuthResponse`                  | Block/expiry returns `403`; invalid session or deleted user returns `401`        |
| `POST /api/auth/logout`               | `200 { message }`                   | Remains available to a blocked user with a valid signed access token and session |

Access-denial responses use this shape:

```ts
interface ApiError {
  statusCode: number;
  error: string;
  code?: string;
  message: string | string[];
}
```

| Code                      | Meaning                                               |
| ------------------------- | ----------------------------------------------------- |
| `REGISTRATION_RESTRICTED` | Email is not allowed to register under current policy |
| `ACCOUNT_BLOCKED`         | Account is blocked; contact administrator             |
| `ACCESS_EXPIRED`          | Access term ended; contact administrator to renew     |
| `ADMIN_REQUIRED`          | Operation requires admin role                         |
| `ADMIN_ACCOUNT_PROTECTED` | Cannot restrict the verified administrator            |

For `ACCOUNT_BLOCKED` and `ACCESS_EXPIRED`, stop refresh/retry loops and show the reason. A `401` can mean an invalid/expired session, token, or 2FA challenge; it may have no `code`.

Google OAuth access failures redirect to `GOOGLE_AUTH_SUCCESS_REDIRECT_URL` with query parameters `error` and `message`. Possible error codes include `REGISTRATION_RESTRICTED`, `ACCOUNT_BLOCKED`, `ACCESS_EXPIRED`, and fallback `ACCESS_RESTRICTED`. The callback page should handle `error` before starting the normal success flow. A successful Google login without 2FA sets the refresh cookie and redirects; frontend obtains the auth response through the existing refresh flow.

## Existing routes

- `PATCH /api/users/:id/role` was removed. Manual role editing must be removed from frontend.
- `GET /api/users/admin/list` remains as a non-paginated legacy list; use `GET /api/admin/users` for the admin management table.
- `PATCH /api/users/me/profile` remains and returns effective role `ADMIN` / `USER`.
- `DELETE /api/users/me/account` is existing self-service deletion, not an admin operation.
- User session routes remain and are subject to backend access checks.

## Frontend integration plan

1. Use `page=1&limit=5` when loading both admin lists; send a chosen `limit` from `1` to `100` when the user changes page size.
2. Add one user-list search field and pass its value as URL-encoded `search`.
3. Reset `page` to `1` when `search` or `limit` changes. Use server `total` for pagination.
4. Clear `search` to restore the full user list; handle `items: []` with `total: 0` as an empty result.
5. Keep allowlist pagination separate; it has no search parameter.
6. After block/term mutations, refresh the corresponding admin user data. Do not compute or submit `accessExpiresAt` from the frontend.

## Documentation notes

`POST /api/auth/register` is documented in Swagger as `201 Created`. Some existing Swagger response schemas may underdescribe runtime errors: admin access-control routes can also return `ACCOUNT_BLOCKED` / `ACCESS_EXPIRED`, and `RegistrationPolicy.updatedAt` is a serialized ISO date string or `null`. Runtime behavior is authoritative for these cases.
