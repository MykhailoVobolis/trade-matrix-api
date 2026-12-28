# Єдина область значень аналітичних фільтрів незалежно від періоду

## Metadata

- ID — 005
- Status — IN_PROGRESS (approved 2026-12-27)
- Mode — SPECIFICATION
- Created — 2026-12-27
- Updated — 2026-12-27
- Branch — `feature/registry-import-column-mapping`
- Product decision — користувач погодив незалежність усіх списків `filter-options` від вибраного періоду; інші фільтри звужують список, власний поточний вибір не звужує список своєї dimension.
- Approval — користувач погодив продуктові вимоги, архітектурний підхід і scope 2026-12-27; додатково погодив sorting, filtering fixture та performance validation, надав implementation authorization і уточнив, що `dateFrom` / `dateTo` не потрібно вимагати у `filter-options` requests 2026-12-27.
- Related work — незакоммічені multiword product search, search limits та часткове вирівнювання product options Overview вже присутні у working tree. Їх потрібно зберегти та інтегрувати без повторної реалізації.

## 1. Objective

Показувати доступні значення аналітичних фільтрів за всією часовою історією поточного користувача. Зміна періоду змінює аналітичні показники, таблиці та графіки, але не приховує значення зі списку вибору фільтра.

Застосувати однакове правило до Overview, Buyers, Suppliers та Products для dimensions `suppliers`, `buyers`, `buyerRegions`, `uktzed`, `products`.

## 2. Current Behavior

Сервіси створюють нормалізований scope із `userId`, `dateRange` та вибраними фільтрами. Repositories формують SQL для значень, search, підрахунку `total` і пагінації. Поточна реалізація обмежує SQL рядками користувача з `is_canonical = TRUE` і `COALESCE(is_excluded, FALSE) = FALSE`.

Обробка дат і власного вибору різниться:

| Module    | Dimensions без date predicates у поточному working tree | Dimensions із date predicates                     |
| --------- | ------------------------------------------------------- | ------------------------------------------------- |
| Overview  | `products`                                              | `suppliers`, `buyers`, `buyerRegions`, `uktzed`   |
| Buyers    | `buyers`                                                | `suppliers`, `buyerRegions`, `uktzed`, `products` |
| Suppliers | `suppliers`                                             | `buyers`, `buyerRegions`, `uktzed`, `products`    |
| Products  | `products`, `uktzed`                                    | `suppliers`, `buyers`, `buyerRegions`             |

Власний selection уже виключається для primary dimensions Buyers/Buyers, Suppliers/Suppliers та Products/Products і Products/UKTZED. У робочому дереві Overview/Products також виключає поточні products. Решта option queries використовує власний selection разом з іншими фільтрами, тому список може замикатися на вже вибраних значеннях.

Додатково діють service prerequisites, незалежні від періоду:

- Buyers: без вибраного buyer всі dimensions, крім `buyers`, повертають порожній список.
- Suppliers: без вибраного supplier всі dimensions, крім `suppliers`, повертають порожній список.
- Products: без вибраних products або UKTZED dimensions `buyers`, `suppliers`, `buyerRegions` повертають порожній список; `products` та `uktzed` доступні.
- Overview: таких prerequisites немає.

Підтверджені джерела:

- `src/analytics/overview/overview.repository.ts`: `getFilterOptions`, `buildBaseScopeSql`, `getEntityFilterOptions`, `getProductFilterOptions`, `getUktzedFilterOptions`, `getBuyerRegionFilterOptions`.
- `src/analytics/buyers/buyers.repository.ts`: однойменні методи та options `includeBuyerFilter`, `includeDateRange`.
- `src/analytics/suppliers/suppliers.repository.ts`: однойменні методи та options `includeSupplierFilter`, `includeDateRange`.
- `src/analytics/products/products.repository.ts`: однойменні методи та options `includeDateRange`, `includeProductsFilter`, `includeUktzedFilter`.
- `src/analytics/{overview,buyers,suppliers,products}/*.service.ts`: `getFilterOptions` і prerequisites.
- `src/analytics/{overview,buyers,suppliers,products}/dto/*filter-options-query.dto.ts`: чинний request contract; date fields успадковані від base query DTO та опційні лише для filter-options.

## 3. Expected Behavior

Для кожного endpoint і dimension список формується за всіма датами з придатних рядків поточного користувача. До candidate rows застосовуються всі інші вибрані dimensions; власний selection dimension, для якої отримують options, не застосовується.

Приклад: `dimension=buyers` зі supplier S, region R та buyer A повертає всіх покупців, пов'язаних із S і R за всіма датами. Buyer A не звужує цей список. Аналогічний запит з іншим `dateFrom` / `dateTo` повертає ті самі `items` та `total` за незмінних інших умов і даних.

Список може містити значення, для якого немає операцій у вибраному періоді. Вибір такого значення коректно дає порожню аналітику за цей період. Звичайні KPI, графіки, таблиці та exports продовжують враховувати вибрані дати і всі вибрані фільтри.

## 4. Requirements

### Functional Requirements

- FR-01 — В усіх чотирьох `filter-options` endpoints усі п'ять dimensions ігнорують `dateFrom` / `dateTo` при визначенні candidate rows, `items` та `total`. Порівняльний період також не обмежує candidates.
- FR-02 — Кожен options запит обов'язково зберігає `userId`, canonical та non-excluded constraints. Дані іншого користувача не можуть впливати на варіанти або `total`.
- FR-03 — Options query виключає лише власний active selection dimension та зберігає всі інші active filters. Власний selection визначається таблицею в розділі 6.
- FR-04 — Service prerequisites, наведені в розділі 2, зберігаються. Вони оцінюються за вихідним selection користувача до виключення власного фільтра в repository query.
- FR-05 — Candidate scope та search застосовуються в БД до `LIMIT` / `OFFSET`; `total` рахує всі придатні distinct options до пагінації.
- FR-06 — Чинні endpoints, query parameters, validation, response shapes, default page/limit, сортування, grouping, labels, null handling і dimension-specific normalization зберігаються. Для `filter-options` `dateFrom` / `dateTo` необов'язкові; відсутнє або порожнє значення вважається пропущеним, а непорожнє значення проходить чинну date validation. Інші аналітичні endpoints зберігають свою чинну validation. Перевірити, що чинне сортування детерміноване, а пагінація стабільна для незмінних даних та filters. Не змінювати sorting contract без окремого погодження. Чинний product multiword search, його ліміти та search інших dimensions повторно використовуються.
- FR-07 — Запити аналітичних KPI, trends, tables, rankings, structures та exports зберігають чинні date constraints і selection rules.
- FR-08 — Swagger усіх чотирьох options operations явно описує незалежність candidate lists від дат, взаємне звуження іншими filters та виключення власного selection. `dateFrom` / `dateTo` не потрібні для `filter-options` requests; порожнє значення трактують як пропущене, а непорожнє перевіряють за чинними правилами.

### Non-Functional Requirements

- NFR-01 — Зміни виконуються у наявних controller/service/repository шарах без нових services, dependencies, endpoint versions, schema changes, migrations або infrastructure.
- NFR-02 — Використовуються чинні parameterized `Prisma.sql` helpers; не завантажувати всі RegistryRecord у пам'ять для пошуку, фільтрації або пагінації.
- NFR-03 — Не змінювати caller-owned scope/filters мутацією. Відокремлення options scope не повинно впливати на інші запити.
- NFR-04 — Загальні SQL builders зберігають період за замовчуванням. Вимкнення періоду має бути явним та обмеженим option queries.
- NFR-05 — Не переписувати наявні незакоммічені зміни product search та інші сторонні зміни working tree.

## 5. Scope

### In Scope

- Незалежність усіх option dimensions від дат на чотирьох сторінках.
- Єдине правило виключення власного selection та збереження інших filters.
- Swagger operation descriptions та документування зворотної сумісності.
- Перевірка scope, pagination та захисту від впливу на аналітичні data queries.

### Out of Scope

- Зміни frontend repository, UI, URL state, client cache keys, кнопки «Обрати всі» або способу передачі дат.
- Зняття primary-selection prerequisites Buyers, Suppliers або Products.
- Зміни product search algorithm, limits, exact selections, sorting або response shape.
- Зміни імпорту, fingerprint, deduplication, canonical reconciliation, аналітичних формул чи історичних даних.
- Нова глобальна довідникова таблиця, кеш, full-text search, indexes або migrations без окремого обґрунтування та погодження.

## 6. Technical Design

### 6.1. Єдина policy candidate scope

| Requested dimension | Власний filter, який не застосовується                                  | Інші filters                               |
| ------------------- | ----------------------------------------------------------------------- | ------------------------------------------ |
| `suppliers`         | `supplierTaxNumbers`                                                    | buyers, buyer regions, UKTZED, products    |
| `buyers`            | `buyerTaxNumbers`                                                       | suppliers, buyer regions, UKTZED, products |
| `buyerRegions`      | `buyerRegionCodes`                                                      | suppliers, buyers, UKTZED, products        |
| `uktzed`            | `uktzedValues` у normalized scope / `uktzed` у DTO                      | suppliers, buyers, buyer regions, products |
| `products`          | `normalizedProducts` в Overview/Products; `products` в Buyers/Suppliers | suppliers, buyers, buyer regions, UKTZED   |

У кожному рядку date predicates відсутні; `userId`, canonical та non-excluded predicates присутні. Дані з `invoiceDate = null` не відкидаються лише через відсутню дату; чинні dimension-specific правила допустимого value та інші filters продовжують діяти.

### 6.2. Мінімальна реалізація у repositories

На вході repository `getFilterOptions` сформувати локальний options scope: повторно використати нормалізований scope, скопіювати `filters` і очистити лише масив власної dimension. Не мутувати початкові структури. Перевикористати чинні private option methods і SQL builders.

У `getEntityFilterOptions`, `getProductFilterOptions`, `getUktzedFilterOptions`, `getBuyerRegionFilterOptions` усіх repositories передавати явне `includeDateRange: false` у `buildBaseScopeSql`. Узгодити наявні primary-specific boolean arguments із єдиною policy; залишити лише ті параметри/гілки, що реально потрібні. Не змінювати default `includeDateRange=true` для інших callers і не розширювати `buildBaseWhere`, якщо options flow його не використовує.

Локальний private helper у repository допустимий, якщо прибирає повторення. Спільна нова abstraction для різних scope types не потрібна: зміна має залишатися пропорційною чинній архітектурі.

Service prerequisites залишаються на поточному місці до repository call. Не очищувати selection у service до виконання prerequisites.

### 6.3. API та UX-контракт

| Endpoint                                      | Dimensions                                                  |
| --------------------------------------------- | ----------------------------------------------------------- |
| `GET /api/analytics/filter-options`           | `suppliers`, `buyers`, `buyerRegions`, `uktzed`, `products` |
| `GET /api/analytics/buyers/filter-options`    | ті самі                                                     |
| `GET /api/analytics/suppliers/filter-options` | ті самі                                                     |
| `GET /api/analytics/products/filter-options`  | ті самі                                                     |

Response DTO зберігається. `dateFrom` / `dateTo` у `filter-options` requests необов'язкові; відсутнє або порожнє значення вважається пропущеним, а непорожнє проходить чинну date validation, але не відбирає option rows. Інші поля запиту, `items`, `total`, `page`, `limit` і `dimension` зберігають чинні типи та значення за замовчуванням; нових flags не потрібно.

За незмінних prerequisite eligibility, normalized filters, search, page, limit та даних зміна лише дат не змінює options response. Зміна інших filters може змінити response. Власний selection dimension не звужує candidates. Порожній результат аналітики за поточний період не означає, що вибраний option недопустимий.

Видимість candidates у різних modules має однакову policy. Це не вводить нової вимоги переписувати чинні labels, grouping, нормалізацію або prerequisites, тому тотожність усіх response payloads між modules не заявляється без однакових eligibility та representation rules.

### 6.4. Affected components та стандарти

- `src/analytics/overview/overview.repository.ts`: public dispatcher, чотири private options methods, чинний `buildBaseScopeSql`.
- `src/analytics/buyers/buyers.repository.ts`: ті самі methods та primary buyer flags.
- `src/analytics/suppliers/suppliers.repository.ts`: ті самі methods та primary supplier flags.
- `src/analytics/products/products.repository.ts`: ті самі methods та existing product/UKTZED flags.
- `src/analytics/{overview,buyers,suppliers,products}/*.controller.ts`: Swagger `ApiOperation` description для options operations.
- Відповідні repository, service та DTO tests — для цільової validation погодженого scope.
- Service `getFilterOptions`, base DTO, response DTO і public types — перевірити на сумісність; функціональні зміни не плануються.

Застосовні repository `AGENTS.md` і `spec-driven-development` Skill є обов'язковими правилами workflow. Local RAG підтвердив напрямок залежностей `controller → application service → repository → database client` у `Development standart.md`, chunks 1587–1589. Для цього scope слід зберегти існуючі шари та не додавати ports/interfaces лише заради цієї зміни. Джерело: `/Users/mykhaylovobolis/Documents/ArcticWeb/Development_standart/Development standart.md`. Спеціальної внутрішньої product policy для аналітичних filter options у retrieved context не знайдено; продуктове правило визначає цей погоджуваний документ.

## 7. Implementation Plan

1. [x] Погодити специфікацію, позначити APPROVED і перейти до IN_PROGRESS на початку реалізації.
2. [x] Додати dimension-specific immutable options scope у кожен repository dispatcher та явно вимкнути date predicates в усіх private option queries.
3. [x] Узгодити наявні primary flags із таблицею 6.1, зберігаючи service prerequisites і всі інші selected dimensions.
4. [x] Оновити Swagger descriptions і зробити `dateFrom` / `dateTo` необов'язковими лише в filter-options DTO, зберігаючи перевірку переданих дат та response fields.
5. [x] Виконати self-review diff: усі 20 endpoint/dimension комбінацій, збереження default date scope для data queries, user/canonical/excluded constraints, search до pagination.
6. [x] Виконати дозволені validation checks; зафіксувати конкретні результати й неперевірені criteria. Не позначати COMPLETED до достатньої acceptance validation.

## 8. Acceptance Criteria

- AC-01 (FR-01) — Для кожної з 20 endpoint/dimension комбінацій за виконаних prerequisites зміна лише valid `dateFrom` / `dateTo` не змінює `items` або `total` за незмінного набору даних; option із записів поза вибраним періодом залишається доступним.
- AC-02 (FR-02) — Candidate queries містять user, canonical і non-excluded constraints. Записи іншого користувача, неканонічні або excluded записи не додають options і не збільшують `total`.
- AC-03 (FR-03) — Для кожної dimension додавання або зміна лише власного selected filter не звужує власні candidates. Використати щонайменше два різні придатні значення у fixture.
- AC-04 (FR-03) — Кожен з інших чотирьох filters застосовується до candidate scope за чинними правилами. Фактичне зменшення кількості options не є обов'язковим для будь-якого довільного набору даних; fixture з частково непересічними зв'язками підтверджує, що зміна кожного іншого filter прибирає candidates, які не відповідають його значенням, і лишає відповідні candidates. Взаємозалежні фільтри не стають незалежними глобальними довідниками.
- AC-05 (FR-04) — Buyers/Suppliers/Products продовжують повертати порожні secondary options без відповідного primary selection; після його вибору secondary options враховують усі дати.
- AC-06 (FR-05, FR-06) — Search застосовується до пагінації, `total` відповідає повному distinct matched set; наступні сторінки й чинний порядок збережені. Для product search `10w-40 ci-4` знаходить `10W-40 API CI-4/SL` та `10W-40 CI-4/SL` за умови інших filters.
- AC-07 (FR-06, FR-08) — `filter-options` request без дат або з порожніми значеннями проходить validation; передані непорожні дати перевіряються чинними правилами. Response shape не змінюється; усі чотири Swagger operations описують нову scope policy.
- AC-08 (FR-07, NFR-04) — Репрезентативні запити KPI/table/trend/export надалі містять period predicates та повертають результати вибраного періоду. Default builder behavior не послаблено.
- AC-09 (NFR-03) — Початкові scope та filters після options call лишаються незмінними, включно з власним selected values array.
- AC-10 (NFR-01, NFR-02) — Зміна не потребує schema, migration або dependency updates; filtering/count/pagination залишаються у SQL.
- AC-11 (FR-06) — Для незмінних даних, filters, search та page boundaries чинні sort keys формують детермінований порядок. Повторення однакового запиту повертає однаковий порядок; обходження послідовних сторінок не має пропусків чи повторів через нестабільні ties. Sorting contract не змінено.

## 9. Testing and Validation

Для реалізації використати мінімальний значущий набір перевірок:

- Параметризована перевірка queries для всіх 20 endpoint/dimension комбінацій: date parameters відсутні, user/security predicates присутні, власний selection відсутній, інші selected filters присутні, вхідний scope не мутований.
- SQL-backed acceptance fixture у наявній ізольованій PostgreSQL test environment, якщо доступна: записи у двох непересічних періодах, null invoice date, два користувачі, canonical/excluded variants, кілька values, search і щонайменше дві сторінки. Перевірити `filter-options` із пропущеними датами та з переданими валідними датами. Не застосовувати міграції або fixture cleanup до поточної користувацької БД.
- Перевірка збереження service prerequisites та representative analytics data queries з date scope.
- Manual API check із пропущеними датами та з двома valid періодами й тотожними іншими inputs; окремо перевірити зміну інших filters, розширення власного selection та нульову аналітику для option поза поточним періодом.
- За наявності representative dataset виконати порівняльне вимірювання options queries до та після змін у безпечному тестовому середовищі через `EXPLAIN (ANALYZE, BUFFERS)`. Окремо виміряти Products `products` з multiword search і без search, а також representative combinations інших dimensions. Порівняти фактичний час виконання, rows та buffer activity. Не запускати `ANALYZE` на користувацькій БД і не застосовувати тестові fixtures, migrations або cleanup до неї. Якщо безпечного representative dataset немає, записати performance measurement як неперевірений runtime scenario.
- Користувач окремо дозволив використання підключеної тестової БД для цільових перевірок. До запитів перевірити, що фактичне підключення вказує на тестове середовище. Не виконувати migrations або cleanup у цій задачі; performance queries мають бути read-only.
- `pnpm lint`, `pnpm typecheck`, `pnpm build`, цільовий formatting check і `git diff --check`.

Нові tests не повинні лише повторювати private helper implementation. SQL structure checks підтверджують predicates, але без PostgreSQL execution не є доказом фактичних response values або query performance. Пропущені runtime checks явно фіксуються як неперевірені.
Порівняльне вимірювання не є приводом самостійно додавати indexes, cache чи infrastructure; для такого розширення scope потрібне окреме обґрунтування та погодження.

### Фактичні performance measurements

На підключеній користувачем тестовій БД виконано read-only `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` для Products dimension із періодом 2026 року та без періоду. Для Buyers і Suppliers date-bounded варіант представляє попередню область вибірки цих product options; однакові query shape, user і порожні інші filters. Виміряно медіану трьох повторів після одного warm-up запиту. Усі виміри мали `Shared Read Blocks = 0`.

| Endpoint / dimension      | Search        | Date-bounded: execution / shared hits / rows | All dates: execution / shared hits / rows |
| ------------------------- | ------------- | -------------------------------------------: | ----------------------------------------: |
| Buyers / `products`       | немає         |                      15.295 ms / 3,917 / 100 |                   24.640 ms / 3,917 / 100 |
| Buyers / `products`       | `10w-40 ci-4` |                          14.243 ms / 911 / 7 |                    32.989 ms / 3,917 / 11 |
| Suppliers / `products`    | немає         |                      13.900 ms / 3,917 / 100 |                   23.071 ms / 3,917 / 100 |
| Suppliers / `products`    | `10w-40 ci-4` |                          14.298 ms / 911 / 7 |                    33.637 ms / 3,917 / 11 |
| Buyers / `suppliers`      | немає         |                        36.322 ms / 911 / 100 |                   90.686 ms / 3,917 / 100 |
| Products / `buyerRegions` | немає         |                         19.788 ms / 911 / 25 |                    27.299 ms / 3,917 / 25 |
| Products / `products`     | немає         |      уже без date scope у попередньому стані |                   24.151 ms / 3,917 / 100 |
| Products / `products`     | `10w-40 ci-4` |      уже без date scope у попередньому стані |                    32.826 ms / 3,917 / 11 |

На цій тестовій БД all-date queries мають приблизно на 7.5–54 ms більший execution time для наведених dimensions. Це вимірювання однієї локальної, кешованої БД і не є прогнозом production latency. Overview/Products product dimensions уже не мали date predicates у попередньому working tree, тому для них date-scope change не додав роботи; наведено поточний all-date baseline лише для контексту.

## 10. Risks, Assumptions, and Open Questions

### Risks

- Відсутність date bounds збільшує обсяг candidate scan. SQL filtering і pagination зберігаються; performance на representative dataset слід виміряти до висновків про необхідність indexes/cache. Додавання infrastructure не входить до цього scope.
- На доступному test dataset all-date options збільшили measured execution time приблизно на 7.5–54 ms порівняно з 2026 date-bounded queries; потрібне окреме production-scale вимірювання перед будь-якими оптимізаціями.
- Список може містити значення без операцій у поточному періоді; це очікувана продуктова поведінка, а не помилка нульової аналітики.
- Frontend може додатково локально фільтрувати options, будувати «Обрати всі» окремим request або зберігати старий selection. Backend contract change сам по собі не підтверджує коректність усіх UI pathways; frontend repository у цьому scope не змінюється.
- Існуючі differences labels/normalization і primary prerequisites можуть давати різні payloads між сторінками навіть після вирівнювання date scope.

### Assumptions

- Фраза «вся база» означає доступні поточному user canonical/non-excluded records з урахуванням інших filters, а не спільні дані всіх акаунтів.
- Збереження чинних service prerequisites і validation переданих дат — compatibility decisions цієї специфікації. `filter-options` дозволяє пропускати дати; інші аналітичні запити зберігають чинну вимогу.

### Open Questions

Блокувальних технічних питань не виявлено. Користувач підтвердив збереження service prerequisites і окремо уточнив, що дати в `filter-options` requests не обов'язкові. Інші аналітичні endpoints зберігають чинну DTO validation. Якщо під час implementation знадобиться змінити sorting contract, prerequisites або додати індекси/cache/infrastructure, зупинити відповідну роботу та отримати окреме погодження.

## 11. Implementation Checklist

- [x] Дослідити candidate scope усіх чотирьох repositories і service prerequisites.
- [x] Зафіксувати 20 endpoint/dimension комбінацій та own-filter mapping.
- [x] Підготувати вимоги, technical design, compatibility contract і acceptance criteria.
- [x] Погодити специфікацію та implementation scope.
- [x] Вирівняти option queries у чотирьох repositories.
- [x] Оновити Swagger descriptions.
- [x] Виконати дозволені цільові validation checks.
- [x] Зафіксувати actual acceptance results і runtime limitations.

## 12. Validation Results

Користувач погодив документ і авторизував implementation, цільові automated tests та read-only використання підключеної тестової БД. Database-backed перевірки виконували лише `SELECT` та `EXPLAIN`; fixtures, cleanup і migrations не запускалися. Перевірений набір містив 24,343 canonical/non-excluded records, одну user partition і 462 різні invoice dates.

Виконано:

- Цільові repository/service/DTO tests: 51 passed.
- PostgreSQL contract tests: 21 passed; перевірено 20 endpoint/dimension комбінацій та multiword search.
- Live read-only cross-filter probe: для кожної з 80 пар (4 repositories × 5 target dimensions × 4 інших filters) знайдено існуюче значення filter, що зменшило candidate count, залишивши принаймні один результат.
- `pnpm lint`, `pnpm typecheck`, `pnpm build`, Prettier check лише для змінених/доданих файлів і `git diff --check` пройшли.
- Повний test suite: 132 passed, 21 skipped. Перший sandboxed запуск не дозволив двом наявним upload tests відкрити loopback; повторний запуск із дозволом на local port пройшов.
- Глобальний `pnpm format:check` виявив лише раніше наявну форматувальну проблему в `docs/specs/001-role-access-registration/spec.md`; цей unrelated файл не змінювався. Цільова перевірка форматування змінених/доданих файлів пройшла.

Acceptance status:

| AC    | Status                           | Evidence / limitation                                                                                                                                                                                                     |
| ----- | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AC-01 | VERIFIED                         | PostgreSQL contract перевірив незмінність `items` / `total` між first, last і all-date windows для всіх 20 комбінацій; перевірено сторінки 1 і 2.                                                                         |
| AC-02 | PARTIAL                          | SQL contract перевірив `userId`, canonical та non-excluded predicates у всіх 20 запитах. У test DB лише одна user partition, тому multi-user isolation не підтверджено runtime fixture.                                   |
| AC-03 | VERIFIED                         | Параметризовані SQL tests підтвердили видалення власного selection для кожної dimension і незмінність початкового scope.                                                                                                  |
| AC-04 | VERIFIED ON CURRENT TEST DATA    | Read-only probe перевірив 80/80 пар між іншими filters і target dimensions; кожна зменшила кількість options та залишила непорожній результат. Це live data probe, а не постійний seeded fixture.                         |
| AC-05 | VERIFIED                         | Нові service tests перевірили порожні secondary options без primary selection та доступність primary dimensions; Overview не має prerequisite gate.                                                                       |
| AC-06 | VERIFIED                         | PostgreSQL multiword search test: `10w-40 ci-4` повертає очікувані назви, `total` і сторінки; repository tests перевірили pagination/order contract.                                                                      |
| AC-07 | VERIFIED BY DTO/SERVICE CONTRACT | Tests перевірили відсутні, порожні, валідні та некоректні дати у чотирьох filter-options DTO, обов'язкові дати в інших analytics DTO і незмінність response fields. Swagger перевірено; HTTP smoke request не запускався. |
| AC-08 | VERIFIED BY DIFF REVIEW          | KPI/table/trend/export methods не змінювалися; `buildBaseScopeSql` зберігає default `includeDateRange = true`. Runtime API analytics values окремо не порівнювалися.                                                      |
| AC-09 | VERIFIED                         | Unit tests перевірили, що scope і filters caller не мутуються.                                                                                                                                                            |
| AC-10 | VERIFIED                         | Немає змін schema, migrations, dependencies або endpoint contracts; filtering, count і pagination залишилися у SQL.                                                                                                       |
| AC-11 | VERIFIED                         | Чинні sort clauses не змінювалися; unit tests перевірили order key та offset, PostgreSQL contract — повторювану сторінку і відсутність перетину сторінок.                                                                 |

Специфікація лишається `IN_PROGRESS`: runtime isolation між кількома користувачами за AC-02 не можна було перевірити на наданому наборі, оскільки в ньому одна user partition. Не позначати її `COMPLETED`, доки це обмеження не буде закрите окремим multi-user test fixture.
