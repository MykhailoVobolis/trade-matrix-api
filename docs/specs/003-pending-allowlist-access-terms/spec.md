# Термін доступу для дозволених email до та після реєстрації

## Metadata

- ID — 003
- Status — IMPLEMENTED
- Approval — вимоги та API-контракт погоджені користувачем 2026-12-09
- Created — 2026-12-09
- Updated — 2026-12-09
- Mode — AUTO
- Base — `feature/role-based-access-registration`, `393ebe6`
- Related — `docs/specs/001-role-access-registration/spec.md`, `docs/specs/002-user-access-duration/spec.md`

## 1. Objective

Дозволити адміністратору задавати строк доступу через запис AllowedEmail до реєстрації та змінювати строк пов'язаного акаунта після реєстрації. Налаштований до реєстрації строк починається після першого успішного завершення реєстрації та застосовується один раз. Allowed emails стає єдиною точкою керування строком у новому frontend workflow.

Блокування та розблокування залишаються окремими діями в Users за `userId` і доступні для кожного зареєстрованого користувача незалежно від allowlist.

## 2. Current Behavior

- `AllowedEmail` містить лише `id`, `email` і `createdAt`.
- `POST /api/admin/allowed-emails` приймає `{ email }`; email обрізається та переводиться в нижній регістр.
- `GET /api/admin/allowed-emails` повертає пагінований список із сортуванням `email ASC`; дефолтний `limit` дорівнює 5.
- Строк доступу користувача задається через `PATCH /api/admin/users/:userId/access-term` і зберігається як `User.accessExpiresAt`.
- Локальна реєстрація створює непідтверджений User у `/api/auth/register`; реєстрація завершується після успішного `/api/auth/register/verify`.
- Google OAuth створює підтвердженого користувача під час першої реєстрації або може прив'язати Google до наявного непідтвердженого локального акаунта.
- Email профілю не змінюється через наявний profile API. Самостійне видалення User не видаляє AllowedEmail.
- Block/unblock відкликає активні сесії та pending 2FA в одній транзакції.

## 3. Expected Behavior

Адміністратор задає строк у записі allowlist. До завершення реєстрації строк має стан `PENDING`. Після першого успішного підтвердження email або першого успішного Google-завершення реєстрації строк атомарно застосовується до User, а стан стає `APPLIED`.

Якщо акаунт уже існує та підтверджений, явний строк у POST або PATCH оновлює `accessExpiresAt` негайно від поточного серверного часу. Додавання email без явного строку не змінює наявний доступ користувача.

Застосований строк не запускається повторно автоматично після видалення акаунта й повторної реєстрації того самого email. Адміністратор може явно налаштувати новий строк для невикористаного запису allowlist. Строк і блокування залишаються незалежними.

## 4. Requirements

### Функціональні вимоги

- FR-01 — AllowedEmail зберігає стан строку `UNLIMITED`, `DAYS` або `MONTHS`, числове значення для обмежених строків, ознаку явного налаштування строки, стан `PENDING`/`APPLIED` та необов'язкове посилання на User.
- FR-02 — `POST /api/admin/allowed-emails` приймає `{ email, accessTerm? }`. Відсутній `accessTerm` для нового email означає pending `UNLIMITED` і зберігає сумісність зі старими клієнтами.
- FR-03 — Для наявного підтвердженого користувача POST без `accessTerm` не змінює його поточний строк; POST з явним `accessTerm` змінює строк від поточного серверного часу та прив'язує AllowedEmail до User.
- FR-04 — Для наявного непідтвердженого користувача явний строк лишається `PENDING` до підтвердження email. POST без строки не змінює існуючий `accessExpiresAt` ні під час додавання allowlist, ні під час подальшого підтвердження.
- FR-05 — `GET /api/admin/allowed-emails` повертає строк зі станом, одиницею, значенням і `appliedAt`, а також `user: null` або дані пов'язаного акаунта: `id`, `emailVerified`, `accessExpiresAt`, `blockedAt`, `accessStatus`.
- FR-06 — `PATCH /api/admin/allowed-emails/:id/access-term` приймає той самий варіант строку. Для pending запису він змінює конфігурацію; для пов'язаного підтвердженого акаунта оновлює `accessExpiresAt`; для непідтвердженого лишає строк pending. Endpoint не змінює `blockedAt`.
- FR-07 — Локальний pending строк запускається під час успішного підтвердження email. Створення непідтвердженого User не споживає строк.
- FR-08 — Google OAuth застосовує строк один раз під час першого успішного підтвердження/створення User. Повторний login, linking уже підтвердженого акаунта, 2FA, refresh і повтор callback не запускають його повторно.
- FR-09 — Pending строк застосовується, якщо запис allowlist є, зокрема в режимі `OPEN`. Без запису allowlist зберігається поточний дефолтний безстроковий доступ.
- FR-10 — Pending строк споживається атомарно з завершенням реєстрації. Конкурентні реєстраційні запити та зміна строки адміністратором не можуть застосувати застаріле значення або застосувати його двічі.
- FR-11 — Міграція наявних AllowedEmail встановлює `UNLIMITED`. Якщо email вже належить User, запис прив'язується та позначається `APPLIED`; поля доступу User не змінюються.
- FR-12 — При видаленні User посилання `AllowedEmail.userId` очищується, але `APPLIED` зберігається. Повторна реєстрація не застосовує строк автоматично. Явне налаштування нового строку для такого запису повертає його у `PENDING`.
- FR-13 — Видалення AllowedEmail видаляє право майбутньої реєстрації та pending конфігурацію, але не змінює вже створений User, його строк, блокування чи сесії.
- FR-14 — Block/unblock за `userId` лишається без змін і доступним для всіх користувачів, незалежно від наявності AllowedEmail.
- FR-15 — `ADMIN_EMAIL` захищений від призначення чи зміни обмеженого строку через AllowedEmail; backend повертає `403 ADMIN_ACCOUNT_PROTECTED`.
- FR-16 — Старий `PATCH /api/admin/users/:userId/access-term` зберігається для сумісності. Новий frontend workflow змінює строки лише через AllowedEmail; GET повертає фактичний стан User.
- FR-17 — Пагінація, дефолт `limit=5`, діапазон 1..100, сортування `email ASC`, дублікати `409` і видалення відсутнього запису `404` зберігаються.

### Нефункціональні вимоги

- NFR-01 — Використати адитивну PostgreSQL-міграцію; не змінювати опубліковані міграції.
- NFR-02 — Валідувати `DAYS`/`MONTHS` як додатне safe integer JSON-число; для `UNLIMITED` поле `value` заборонене.
- NFR-03 — Розрахунок строку повторно використовує наявні правила `UserService`: день — 24 години, місяць — календарна арифметика UTC з обмеженням останнім днем місяця.
- NFR-04 — Контролер не звертається до Prisma напряму; використовуються наявні controller/service/repository шари, DTO validation і Swagger.
- NFR-05 — Зміна строку, зв'язування User та споживання pending стану виконуються транзакційно.

## 5. Scope

### In Scope

- Prisma-модель, адитивна міграція та безпечне перенесення наявних allowlist записів.
- POST/GET AllowedEmail розширення, PATCH строку за allowlist ID, DTO, Swagger та README.
- Застосування pending строку під час локального підтвердження email і першої Google-реєстрації.
- Зв'язок AllowedEmail з User і повернення фактичного стану пов'язаного акаунта.
- Збереження старого user-ID endpoint та поточної поведінки block/unblock.

### Out of Scope

- Зміни frontend репозиторію або UI.
- Попереднє блокування email до реєстрації.
- Автоматичне повторне застосування вже спожитого строку після видалення акаунта.
- Зміни формул розрахунку строку, режиму реєстрації, ролей, 2FA або Google OAuth контракту поза моментом застосування pending строку.
- Видалення чи переписування чинного `/api/admin/users/:userId/access-term` endpoint.

## 6. Technical Design

### Модель та міграція

Розширити `AllowedEmail` полями `accessTermUnit` (Prisma enum `UNLIMITED`/`DAYS`/`MONTHS`, default `UNLIMITED`), nullable `accessTermValue` (PostgreSQL `BIGINT` для safe integer), `accessTermExplicit` (розрізняє legacy/default Unlimited від явно заданого Unlimited), nullable `accessTermAppliedAt` і optional unique `userId` relation до `User` з `onDelete: SetNull`. Додати зворотне optional relation на User. Для legacy записів ознака явного налаштування має значення `false`, щоб підтвердження неперевіреного акаунта не очищало раніше заданий строк.

Pending означає `accessTermAppliedAt = null`; applied означає timestamp. Збереження `unit/value` після застосування не замінює джерело актуальної дати: фактичні `accessExpiresAt`, `blockedAt` і `accessStatus` читаються з User.

Для legacy AllowedEmail міграція встановлює `UNLIMITED`. Точний наявний email User зв'язується з рядком allowlist і позначається applied. Міграція не оновлює User.accessExpiresAt, User.blockedAt, сесії або 2FA.

### API-контракт

```ts
type AccessTermInput =
  { unit: 'DAYS' | 'MONTHS'; value: number } | { unit: 'UNLIMITED' };

type AllowedEmailAccessTerm = {
  state: 'PENDING' | 'APPLIED';
  unit: 'UNLIMITED' | 'DAYS' | 'MONTHS';
  value: number | null;
  appliedAt: string | null;
};

interface AllowedEmailAdminItem {
  id: string;
  email: string;
  createdAt: string;
  accessTerm: AllowedEmailAccessTerm;
  user: null | {
    id: string;
    emailVerified: boolean;
    accessExpiresAt: string | null;
    blockedAt: string | null;
    accessStatus: 'BLOCKED' | 'EXPIRED' | 'ACTIVE' | 'UNLIMITED';
  };
}
```

- `POST /api/admin/allowed-emails` приймає необов'язковий вкладений `accessTerm`; без нього — legacy-сумісний `UNLIMITED`.
- `GET /api/admin/allowed-emails` повертає розширений `AllowedEmailAdminItem` у списку.
- `PATCH /api/admin/allowed-emails/:id/access-term` приймає `AccessTermInput` і повертає оновлений item.
- `DELETE /api/admin/allowed-emails/:id` повертає поточний message response і не змінює User.
- Усі endpoints лишаються захищеними `ADMIN` роллю. DTO невідомих полів і невалідних строк повертають `400`; відсутній ID — `404`; email-дублікат — `409`; захищений ADMIN_EMAIL — `403 ADMIN_ACCOUNT_PROTECTED`.

### Реєстраційні транзакції

Винести наявну арифметику строку з приватного методу UserService у спільний типобезпечний helper. Підтвердження локального email атомарно: позначає User підтвердженим, зв'язує AllowedEmail, записує accessExpiresAt і accessTermAppliedAt. Для Google створення або першого підтвердження pending User виконує такі самі зміни транзакційно. Повторні входи не споживають строк повторно.

Адміністративні операції додавання, зміни строку та видалення серіалізуються з реєстраційним застосуванням для того самого нормалізованого email. Самостійне видалення User використовує таке саме блокування для змін у БД, щоб операції allowlist не посилалися на одночасно видалений акаунт. Використати короткі інтерактивні Prisma-транзакції та PostgreSQL-сумісну синхронізацію, щоб зміна pending строку не перезаписувалась застарілим значенням.

### Внутрішні стандарти

- Local RAG підтвердив використання repository pattern для Prisma-запитів та окремих controller/service/repository шарів.
- NestJS skill рекомендує constructor injection, DTO validation, HTTP exceptions і модульну відповідальність.
- Prisma Client interactive transactions використовуються лише для залежних операцій, які мають комітитись разом.
- Prisma migration залишається адитивною; не застосовувати її до бази даних у межах цього завдання.

## 7. Implementation Plan

1. Додати approved spec у `docs/specs/003-pending-allowlist-access-terms/`.
2. Додати enum/поля/зв'язок у Prisma schema та створити адитивну SQL-міграцію з backfill без зміни існуючих User access-полів.
3. Додати access-term DTO, AllowedEmail admin response DTO та Swagger описи для POST/GET/PATCH/DELETE.
4. Розширити AccessControlRepository/Service для транзакційного створення, списку, зміни і видалення allowlist запису; зберегти старі response і validation semantics там, де це потрібно для сумісності.
5. Винести спільний helper календарного розрахунку строку та застосувати pending стан у локальному verify і Google-first-registration/verification flow.
6. Забезпечити атомарне одноразове застосування, серіалізацію зміни строку з реєстрацією та `SetNull` при видаленні User.
7. Задокументувати фінальні межі DTO, response examples і помилки в README/Swagger.
8. Виконати self-review, Prisma validation, lint, typecheck і build; не застосовувати migration до бази даних.

## 8. Acceptance Criteria

- AC-01 / FR-01..02 — нова AllowedEmail має pending `UNLIMITED` за замовчуванням; POST приймає валідні `DAYS`, `MONTHS`, `UNLIMITED`.
- AC-02 / FR-03..04 — додавання наявного підтвердженого User з явним строком змінює лише access term; без строки поточний доступ зберігається; pending User отримує явний строк лише після підтвердження, а неявний Unlimited не очищає попередній `accessExpiresAt`.
- AC-03 / FR-05 — GET показує стан `PENDING`/`APPLIED`, term fields і фактичні поля пов'язаного User або `user: null`.
- AC-04 / FR-06 — PATCH змінює pending term або фактичний строк linked User, не змінюючи blockedAt.
- AC-05 / FR-07..10 — локальна перевірка email і перша Google-реєстрація застосовують строк рівно один раз; повторна верифікація, linking вже підтвердженого акаунта, login, 2FA та refresh не пересувають expiry.
- AC-06 / FR-09 — налаштований term застосовується й у режимі OPEN; користувач без allowlist лишається безстроковим.
- AC-07 / FR-11 — міграція зв'язує наявні email-збіги як applied, але не змінює User строки, блокування, сесії або 2FA.
- AC-08 / FR-12..13 — видалення User зберігає applied marker і не повторює term автоматично; видалення AllowedEmail не змінює linked User.
- AC-09 / FR-14..16 — block/unblock працює незалежно від allowlist; ADMIN_EMAIL не можна обмежити; старий user-ID endpoint лишається.
- AC-10 / FR-17 — пагінація, email ASC, duplicate 409, missing 404 і старий POST `{ email }` лишаються сумісними.
- AC-11 / NFR-02..05 — невалідні DTO відхиляються `400`; залежні записи оновлюються атомарно; строки використовують чинну UTC-арифметику.

## 9. Testing and Validation

Перевірити (без застосування міграції до БД):

- DTO межі для `DAYS`, `MONTHS`, `UNLIMITED`, неправильних типів і невідомих полів.
- POST legacy без term, POST з term для нового/непідтвердженого/підтвердженого User та захищеного ADMIN_EMAIL.
- GET відповідь для pending Unlimited/limited, applied account, unverified linked account і видаленого User.
- PATCH pending term, PATCH registered account, expired/blocked account та ADMIN_EMAIL.
- DELETE allowlist і підтвердження, що User доступ/блокування/сесії не змінюються.
- Одноразове застосування в локальній verify та Google create/link flow, повторні запити й видалення/повторна реєстрація.
- Prisma schema validation, lint, typecheck і build.

Автоматичні тести можуть не запускатися згідно з інструкцією сесії, якщо користувач окремо не попросив тестування.

## 10. Risks, Assumptions, and Open Questions

### Ризики

- Неатомарне споживання pending term може застосувати застаріле значення або застосувати його двічі.
- Backfill не повинен трактувати legacy `UNLIMITED` як інструкцію очистити строки вже зареєстрованих користувачів.
- `ADMIN_EMAIL` не можна обмежити через новий allowlist workflow.

### Погоджені рішення

- Строк email/password починається після підтвердження email.
- Після видалення User строк не застосовується автоматично повторно для того самого email.
- Frontend API-контракт із вкладеним `accessTerm`, PATCH за allowlist ID та `PENDING`/`APPLIED` станом погоджено користувачем.
- Email не змінюється через наявний profile API; зв'язок з User зберігається за userId.
- Block/unblock залишається у Users і не переноситься в Allow emails.

### Open Questions

- Немає блокувальних відкритих питань.

## 11. Implementation Checklist

- [x] Уточнити момент запуску строки, повторну реєстрацію та API-контракт.
- [x] Додати міграцію, Prisma модель і user relation.
- [x] Розширити AllowedEmail DTO, service, repository та Swagger.
- [x] Застосовувати term одноразово при успішній реєстрації.
- [x] Оновити README з API-прикладами й помилками.
- [x] Виконати доступні статичні перевірки.

## 12. Validation Results

- `pnpm exec prisma generate` — успішно.
- `pnpm exec prisma validate` — успішно.
- `pnpm typecheck` — успішно.
- `pnpm lint` — успішно.
- `pnpm build` — успішно.
- `git diff --check` — успішно.
- Автоматичні тести не запускалися.
- Міграцію створено, але не застосовували до бази даних.
