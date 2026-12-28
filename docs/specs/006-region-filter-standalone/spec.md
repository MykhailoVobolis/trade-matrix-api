# Регіон покупця як самостійний фільтр аналітики

## Metadata

- ID — 006
- Status — IN_PROGRESS (approved 2026-12-27; implementation authorized)
- Mode — SPECIFICATION
- Created — 2026-12-27
- Updated — 2026-12-28
- Branch — `feature/registry-import-column-mapping`
- Approval — користувач погодив продуктову логіку, функціональні/non-functional requirements, architecture, scope clarifications, цільові checks і backend implementation 2026-12-27; 2026-12-28 уточнив prerequisites secondary filter-options для region-only та company+region.
- Related work — специфікація 005 та незакоммічені зміни all-date filter-options і product search. Цей документ визначає наступну зміну prerequisites, які 005 зберігала. Документ 005 не редагується.

## 1. Objective

Дозволити користувачу отримувати Buyers і Suppliers dashboard/table за регіоном покупця без попереднього вибору конкретної компанії. Списки компаній мають враховувати вибрані регіони, а записи без коду регіону повинні бути доступні через значення `unknown` з підписом `Не визначено`.

Регіон на сторінці Suppliers означає регіон покупця у відповідних операціях, а не адресу або регіон постачальника.

## 2. Current Behavior

Поведінка до реалізації специфікації 006:

- `BuyersService.getBuyers` і `getBuyersTable` повертають порожню відповідь, якщо `BuyersRepository.hasSelectedBuyers` не знаходить `buyerTaxNumbers`. Наявності `buyerRegionCodes` недостатньо.
- `SuppliersService.getSuppliers` і `getSuppliersTable` мають аналогічну перевірку через `hasSelectedSuppliers` та `supplierTaxNumbers`.
- Обидва services окремо застосовують company-only prerequisites до rankings, export і secondary filter-options.
- `buyerRegionCodes` вже є optional string array у base query DTO чотирьох analytics modules; додавання нового query parameter не потрібне.
- `createBaseScope` у чотирьох repositories нормалізує регіони. `buildBaseScopeSql` уже застосовує вибрані регіони до всіх relevant data/options SQL queries.
- Фактичні зміни 005 у working tree: усі чотири `getFilterOptions` очищають власний selection, залишаючи інші filters у scope; repository options queries викликають `buildBaseScopeSql(..., { includeDateRange: false })`. Filter-options DTO дозволяють відсутні дати; якщо дату передано, чинний `@IsDateString` зберігає validation. Controllers документують, що дати не впливають на candidates. Ці зміни вже є незакомміченими; 006 має повторно їх використати.
- `getFilterOptions` у BuyersService без вибраного buyer дозволяє лише dimension `buyers`, у SuppliersService без supplier — лише `suppliers`. Зокрема, `buyerRegions` та другий список компаній зараз заблоковані. Це окреме від SQL обмеження; погоджена availability policy наведена в розділах 3 і 6.2.
- `buildResolvedRegionGroupSql` повертає `NULL` для null/empty/blank коду; непридатні або невідомі непорожні коди відображає в `unknown`. До 006 region options виключали `NULL`, тому пропущені коди не додавали option `unknown`.
- Чинні constants: `ANALYTICS_UNKNOWN_REGION_CODE = 'unknown'`, `ANALYTICS_UNKNOWN_REGION_NAME = 'Не визначено'`. Products використовує aliases цих constants. Filter option зберігає чинний підпис `Не визначено`.
- `buildBaseWhere` існує в усіх чотирьох repositories, але виконувані analytics queries використовують SQL builders. OverviewService створює результат цього Prisma builder і відкидає його через `void where`; додавати новий query path для цієї задачі не потрібно.

Джерела: `src/analytics/{buyers,suppliers}/*.service.ts`, `src/analytics/{overview,buyers,suppliers,products}/*.repository.ts`, відповідні `dto/*base-query.dto.ts`, `overview/constants/overview.constants.ts`, `products/constants/products.constants.ts`.

## 3. Expected Behavior

З валідним періодом і `buyerRegionCodes=['10']`:

- `GET /api/analytics/buyers` та `/buyers/table` повертають дані всіх придатних операцій регіону поточного користувача без `buyerTaxNumbers`.
- `GET /api/analytics/suppliers` та `/suppliers/table` повертають дані всіх придатних операцій цього регіону без `supplierTaxNumbers`.
- Якщо додатково вибрана компанія, застосовується перетин компанії та регіону. Регіон не підставляє прихований список tax numbers.
- Company options, коли запит дозволений service prerequisites, містять лише компанії, пов'язані з операціями вибраного регіону; options залишаються незалежними від періоду згідно з 005.

`buyerRegionCodes=['unknown']` відбирає пропущений код регіону разом із чинною групою невідомих непорожніх кодів. `['10', 'unknown']` означає об'єднання цих двох регіональних груп, перетнуте з рештою filters.

Регіон доступний для вибору до компанії на обох сторінках. Buyers page спочатку дозволяє вибрати регіон і покупців; список постачальників залишається недоступним, доки не вибрано покупця. Suppliers page аналогічно спочатку дозволяє регіон і постачальників, а buyers list залишається залежним від вибраного постачальника. Після вибору головної компанії вторинний список враховує і регіон, і компанію. Region-only selection одразу показує відповідну аналітику та таблицю.

## 4. Requirements

### Functional Requirements

- FR-01 — Buyers dashboard і table виконують аналітичні запити, якщо нормалізований scope має хоча б один `buyerTaxNumbers` **або** хоча б один `buyerRegionCodes`. Region-only scope не повертає synthetic empty response через відсутність buyer selection.
- FR-02 — Suppliers dashboard і table використовують аналогічне правило `supplierTaxNumbers OR buyerRegionCodes`.
- FR-03 — Якщо немає ані primary company, ані регіону, dashboard/table зберігають чинну empty-response behavior. Інші filters самі по собі не надають нової eligibility.
- FR-04 — У Buyers filter-options `suppliers`, `products`, `uktzed`, а у Suppliers filter-options `buyers`, `products`, `uktzed` дозволені, якщо вибрано primary company **або** `buyerRegionCodes`. За region-only запиту candidate scope звужується регіоном; за company+region — їхнім перетином. Якщо немає ні primary company, ні регіону, ці secondary dimensions повертають порожні options. Primary company options та `buyerRegions` залишаються доступними без selection; поведінка Overview/Products prerequisites не змінюється. Own-dimension exclusion і решта filter scope залишаються за policy 005.
- FR-05 — Для всіх чотирьох modules `buyerRegions` options представляє наявні в candidate scope пропущені коди як один distinct option `{ value: 'unknown', label: 'Не визначено' }`. Option проходить чинний search, ordering, count і pagination. За відсутності відповідних candidates його штучно не додавати.
- FR-06 — В усіх analytics SQL scopes `buyerRegionCodes` з `unknown` збігається з source `NULL`, порожнім рядком і рядком зі звичайних пробілів. Уже наявні невідомі непорожні коди та буквальне `unknown` продовжують потрапляти до цієї групи; відомі коди зберігають чинну нормалізацію.
- FR-07 — Multi-select регіонів має OR semantics усередині dimension та AND semantics між dimensions. Повторені normalized codes не множать records, options або агрегати.
- FR-08 — Data endpoints зберігають чинний період і comparison logic. Options залишаються all-date, із search/count до pagination, та зберігають виключення власного selection за 005.
- FR-09 — Swagger описує region-only eligibility чотирьох dashboard/table endpoints, узгоджені service prerequisites options і sentinel `unknown`. Request/response shapes і чинні pagination/sorting parameters зберігаються.
- FR-10 — Підтримка `unknown` у filter predicate не змінює чинні analytical grouping, distinct-region KPI calculations, null output fields або підписи регіонів поза filter-options. Це зміна відбору рядків; чинні формули виконуються над відібраними рядками. Погоджене виправлення PR: коли unknown явно вибрано, missing codes входять у bucket unknown лише у full region rankings і відповідних comparison rankings Buyers/Suppliers; без explicit unknown чинний grouping збережено.

- FR-11 — Rankings усіх dimensions та CSV/XLSX export Buyers/Suppliers дозволені при primary company OR buyerRegionCodes. За company+region застосовується перетин з іншими filters і періодом. Без обох selections зберігаються empty responses. Rankings зберігають чинні sorting/pagination, export охоплює всі відповідні рядки.

### Non-Functional Requirements

- NFR-01 — Зберегти user isolation, canonical/non-excluded predicates, authentication і parameterized SQL.
- NFR-02 — Реалізувати в існуючих services/repositories/DTO documentation без нових services, dependencies, schema changes, migrations, indexes або infrastructure.
- NFR-03 — Використовувати наявні нормалізацію регіонів і SQL helpers. Не матеріалізувати всі компанії або records у service для формування region-only analytics.
- NFR-04 — Зберегти незакоммічені зміни та чинну policy 005 поза явно погодженими prerequisites. Не змінювати frontend repository.
- NFR-05 — Не змінювати import mapping, converters, fingerprints, deduplication або історичні records. `unknown` є API selection value; записувати його замість null у DB не потрібно.

## 5. Scope

### In Scope

- Region-only eligibility Buyers/Suppliers dashboard і table.
- Company options region scope та уточнені service prerequisites.
- Consistent `unknown` filtering та region options у Overview/Buyers/Suppliers/Products.
- Swagger і цільові backend contract/regression tests.

### Out of Scope

- Frontend implementation, label cache, URL state, local persisted selections, automatic selection/reset і «Обрати всі».
- PDF export: формується на frontend; backend змін не потребує.
- Нова region-only eligibility Products dashboard/table; Overview вже не має primary-selection gate.
- Зміни business formulas, grouping/count semantics регіонів, company identity, sorting contract або search limits.
- Виправлення legacy/dead Prisma query paths, які не використовуються для виконання аналітичних запитів; unrelated refactoring.

## 6. Technical Design

### 6.1. Eligibility

У Buyers і Suppliers додати мінімальну явно названу перевірку eligibility: відповідна primary company **або** normalized region selection. Перевикористати її у dashboard, table, rankings, CSV/XLSX export і secondary filter-options. Зберегти repository selection helpers для перевірки primary company.

Eligibility перевіряється після `createBaseScope`, до expensive repository queries. Date validation і `resolve*Context` залишаються чинними. Для region-only scope всі buyer/supplier identities формуються з actual records, як у поточних repository methods.

### 6.2. Company та region options prerequisites

SQL уже містить region filter для company options. Перевірити всі чотири module/dimension paths, перш ніж змінювати predicates.

| Page      | Selection state   | `buyers` options                       | `suppliers` options                   | `buyerRegions` options                     | `products` options                     | `uktzed` options                       |
| --------- | ----------------- | -------------------------------------- | ------------------------------------- | ------------------------------------------ | -------------------------------------- | -------------------------------------- |
| Buyers    | none              | available                              | gated: buyer required                 | available                                  | gated: buyer required                  | gated: buyer required                  |
| Buyers    | region only       | available, narrowed by region          | available, narrowed by region         | available; own region selection is ignored | available, narrowed by region          | available, narrowed by region          |
| Buyers    | buyer only        | available; own selection ignored       | available, narrowed by buyer          | available, narrowed by buyer               | available, narrowed by buyer           | available, narrowed by buyer           |
| Buyers    | buyer + region    | available, narrowed by region          | available, narrowed by buyer + region | available, narrowed by buyer               | available, narrowed by buyer+region    | available, narrowed by buyer+region    |
| Suppliers | none              | gated: supplier required               | available                             | available                                  | gated: supplier required               | gated: supplier required               |
| Suppliers | region only       | available, narrowed by region          | available, narrowed by region         | available; own region selection is ignored | available, narrowed by region          | available, narrowed by region          |
| Suppliers | supplier only     | available, narrowed by supplier        | available; own selection ignored      | available, narrowed by supplier            | available, narrowed by supplier        | available, narrowed by supplier        |
| Suppliers | supplier + region | available, narrowed by supplier+region | available, narrowed by region         | available, narrowed by supplier            | available, narrowed by supplier+region | available, narrowed by supplier+region |

«Available» означає, що service виконує options query. У кожному рядку діють чинні own-dimension exclusion і міжвимірні filters за 005. На Buyers/Suppliers pages secondary options (`suppliers`/`buyers`, `products`, `uktzed`) дозволені, якщо вибрано primary company **або** region; за наявності обох параметрів repository формує candidate intersection. Без обох виборів secondary options повертають порожній результат. Region-only selection не змінює prerequisites Overview/Products.

### 6.3. `unknown` без зміни analytical grouping

Для region **filter/options** expression повторно використати `buildResolvedRegionGroupSql` і coalesce його null-result до existing sentinel `unknown`. Застосувати expression у `buyerRegionCodes` predicate та у distinct candidates `getBuyerRegionFilterOptions` чотирьох repositories.

Не змінювати загальний region grouping helper так, щоб він почав повертати `unknown` замість null для всіх callers: він також використовується для analytics grouping і distinct-region metrics. Така зміна непотрібно змінила б business semantics. Локальний private helper для повторення expression допустимий; нова спільна abstraction між modules не потрібна.

У response mapping filter-options sentinel відображається в `{value:'unknown', label:'Не визначено'}`. Пошук за чинним label `Не визначено` продовжує повертати цю option. Не перейменовувати глобально `ANALYTICS_UNKNOWN_REGION_NAME`, якщо це змінить unrelated response labels.

Порожні коди нормалізуються на рівні SQL за чинним `NULLIF(BTRIM(COALESCE(column, '')), '')`. Нормалізацію tabs/нестандартного Unicode whitespace або довільних numeric formats не розширювати в цій задачі без фактичної потреби й погодження. Новий `unknown` у selection не відкидається normalizer; repeated values дедуплікуються після нормалізації або не впливають на SQL set semantics.

### 6.4. API contract

```text
GET /api/analytics/buyers?dateFrom=2026-01-01&dateTo=2026-12-31&buyerRegionCodes=10
GET /api/analytics/suppliers/table?dateFrom=2026-01-01&dateTo=2026-12-31&buyerRegionCodes=unknown
GET /api/analytics/buyers/filter-options?dimension=buyers&buyerRegionCodes=10&page=1&limit=50
GET /api/analytics/buyers/filter-options?dimension=buyers&dateFrom=2026-01-01&dateTo=2026-12-31&buyerRegionCodes=10&page=1&limit=50
```

`dateFrom` і `dateTo` обов'язкові та перевіряються за чинними DTO у Buyers/Suppliers dashboard і table. Вони необов'язкові лише у `filter-options`; якщо передані, мають пройти чинну ISO date validation, але не впливають на options candidate scope (specification 005). Тому перші два приклади мають період, а filter-options приклад показано і без дат, і з валідними датами. Існуючі DTO array transforms/serialization зберігаються; приклади показують один елемент. `unknown` застосовується до регіону покупця незалежно від назви analytics page. HTTP response types і option shape залишаються чинними.

### 6.5. Affected components та стандарти

- `src/analytics/buyers/buyers.service.ts`: `getBuyers`, `getBuyersTable`, узгоджений `getFilterOptions`.
- `src/analytics/suppliers/suppliers.service.ts`: `getSuppliers`, `getSuppliersTable`, узгоджений `getFilterOptions`.
- `src/analytics/{overview,buyers,suppliers,products}/*.repository.ts`: region filter predicate, `getBuyerRegionFilterOptions`, optional local filter/options helper; existing company queries перевірити на consistency.
- Відповідні controllers і `dto/*base-query.dto.ts`: Swagger description/examples; runtime request fields уже існують.
- `overview/constants/overview.constants.ts` / products aliases: перевикористати sentinel, не змінювати dictionary або global analytics labels без необхідності.
- Targeted service/repository/DTO/API tests, якщо авторизовані для implementation.

Local RAG підтвердив напрямок `controller → application service → repository → database client` і допустимість concrete repositories для простих проєктів: `/Users/mykhaylovobolis/Documents/ArcticWeb/Development_standart/Development standart.md`, chunks 1587–1589. Це застосовний architecture guideline; нові ports/interfaces для цього scope не потрібні. Repository `AGENTS.md` і SDD workflow обов'язкові. Спеціальної внутрішньої business policy для region-only analytics у retrieved context не знайдено; її визначає погоджена специфікація.

## 7. Implementation Plan

1. [x] Перевірити фактичний implementation і незакоммічений diff specification 005; зберегти наявні зміни та повторно використати готові all-date / own-dimension option scopes.
2. [x] Уточнити availability matrix, unknown compatibility, ranks/export prerequisites та застосувати погоджений company-or-region gate.
3. [x] Отримати погодження документа та implementation; перейти APPROVED → IN_PROGRESS перед кодовими змінами.
4. [x] Додати focused eligibility dashboard/table у Buyers/Suppliers без зміни інших callers.
5. [x] Реалізувати погоджені option prerequisites; перевірити region narrowing company candidates за 005.
6. [x] Додати filter/options-only `unknown` expression у чотирьох repositories та exact option label/search.
7. [x] Оновити Swagger contract/examples, перевірити request/response compatibility.
8. [x] Виконати авторизовані цільові validation checks, self-review і зафіксувати статус кожного AC.

## 8. Acceptance Criteria

- AC-01 (FR-01/02) — Кожен із чотирьох dashboard/table endpoints з region-only scope повертає очікувані rows/aggregates fixture, без synthetic empty response через відсутність primary company.
- AC-02 (FR-03) — Без primary company і region dashboard/table зберігають чинні empty responses; валідна company-only поведінка не змінюється.
- AC-03 (FR-04/07) — Company + region повертає їхній перетин. На fixture з частково непересічними зв'язками кожен eligible buyer/supplier options query виключає компанії без records у вибраному регіоні, зберігаючи own-selection exclusion.
- AC-04 (FR-05/06) — Candidate records з кодами `NULL`, `''`, `'   '`, `'unknown'` і чинним invalid nonempty code створюють один option `unknown` з exact label `Не визначено`; `total` враховує один distinct option. Відсутність таких candidates не створює synthetic option.
- AC-05 (FR-06/07) — `buyerRegionCodes=unknown` відбирає всі названі unknown records і не відбирає відомий регіон; `[known,unknown]` включає обидві групи. Повторені normalized values не дублюють результати.
- AC-06 (FR-08) — Data responses змінюються відповідно до вибраного періоду; options з незмінними іншими inputs зберігаються між періодами. Search/count виконуються до pagination; own region selection не звужує region options.
- AC-07 (FR-10) — Без region filter чинні KPI/grouping/null region fields і analytics labels збігаються з baseline; row filter підтримує missing regions без глобальної зміни grouping helper.
- AC-08 (NFR-01) — Інший user, excluded та noncanonical records не впливають на analytics/options; SQL залишається parameterized.
- AC-09 (FR-09/NFR-02/04/05) — Swagger описує нову behavior; DTO і responses сумісні; schema/migrations/dependencies/import/frontend не змінені; existing working tree збережено.
- AC-10 (FR-04) — Service tests підтверджують, що за відсутності company і region Buyers/Suppliers повертають порожні options для відповідних secondary dimensions. Region-only відкриває всі відповідні secondary dimensions і передає region scope до repository. Company+region також відкриває secondary dimensions і передає обидва filters, щоб repository сформував їхній перетин. Primary company options та `buyerRegions` доступні без selection.
- AC-11 — Buyers/Suppliers rankings для всіх dimensions та CSV/XLSX export дозволені за primary company OR buyerRegionCodes. Company+region застосовуються як перетин разом із товарами, УКТЗЕД, secondary company і періодом; unknown має чинну semantics. Rankings зберігає sorting/pagination; export повертає всі відповідні агреговані рядки без pagination. Без company та region — чинні empty responses.
- AC-12 (FR-05) — Search `Не визначено` повертає `unknown` option з exact label `Не визначено`, зберігаючи чинну сумісність пошуку.

## 9. Testing and Validation

Виконані перевірки implementation:

- Service tests чотирьох dashboard/table paths: company-only, region-only, company+region, no selection; перевірити фактичний repository call/empty response та period/comparison inputs.
- Service options tests за фінальною matrix; regression для unchanged Products prerequisites і Buyers/Suppliers non-company secondary dimensions.
- SQL execution fixture в ізольованому test scope: щонайменше два users, два відомі регіони, null/empty/blank/invalid/literal unknown, частково непересічні buyer/supplier зв'язки, records у двох періодах, excluded/noncanonical variants. Не створювати fixture або cleanup у user DB без окремої авторизації.
- Repository/API checks region filtering усіх чотирьох modules, unknown option label/search/total/pagination, multiple region OR та cross-dimension AND, own-selection exclusion й input immutability.
- Baseline comparison агрегатів без region filter для виявлення ненавмисної зміни grouping/count/null semantics. HTTP checks region-only endpoints і валідності дат бажані; SQL structure tests самі по собі не доводять фактичні aggregates.
- На representative dataset у безпечному test середовищі виміряти `EXPLAIN (ANALYZE, BUFFERS)` для region-only dashboard, multiple-region selection, unknown filtering, table pagination та all-date region options. Для all-date region options порівняти до/після query shape; для region-only dashboard/table зазначити, що раніше service gate не запускав SQL. Особливо зафіксувати plans, execution time і buffer reads. Не використовувати user DB для fixtures/cleanup і не додавати indexes, cache чи infrastructure без окремого обґрунтування й погодження.
- Цільові lint/typecheck/build/formatting і `git diff --check` після реалізації.

## 10. Risks, Assumptions, and Open Questions

### Risks

- Зміна shared `hasSelected*` або region grouping helpers без аудиту callers може розблокувати exports/rankings і змінити KPI; design навмисно обмежує нову eligibility та filter expression.
- Region-only queries охоплюють більше компаній за вибраний період. Repositories зберігають SQL filtering/pagination; optimization/infrastructure не додається без measurement і погодження.
- Region-only export може охоплювати більше рядків; використовується чинний механізм CSV/XLSX export.
- Frontend має окремо підтримати погоджений region-first enablement і sentinel. Backend implementation не змінить локальні disabled states або збережений label cache.

### Assumptions

- `unknown` розширює наявну unknown group missing codes; уже наявні invalid nonempty codes не втрачають чинний membership.
- Вимога exact `Не визначено` стосується filter option label; підписи в інших analytics response fields не перейменовуються.
- Існуючі region/company filters обмежують операції поточного користувача; global довідник усіх акаунтів не створюється.

### Open Questions

- Відкритих блокувальних питань немає. Користувач 2026-12-28 дозволив region-only rankings для всіх dimensions і CSV/XLSX export.

## 11. Implementation Checklist

- [x] Перевірити DTO, service gates, company/region options і region SQL helpers.
- [x] Визначити user-isolation, period та grouping compatibility constraints.
- [x] Підготувати backend contract, implementation plan і acceptance criteria.
- [x] Уточнити availability matrix для регіонів та компаній.
- [x] Погодити специфікацію та implementation scope.
- [x] Реалізувати service eligibility, option scope і unknown contract.
- [x] Оновити Swagger та виконати дозволені checks.
- [x] Записати фактичні validation results і AC statuses.

## 12. Validation Results

Фактичний diff 005 перевірено до змін: дати не включаються до filter-options candidate scope, але передані дати залишаються валідованими; власний dimension selection очищається, інші filters лишаються. Наявні зміни 005 не переписувалися.

- AC-01 — PASS: unit tests пройшли; на тестовій БД region-only Buyers/Suppliers dashboards і tables виконалися для buyer region `4`, по 2,461 відповідному рядку.
- AC-02 — PASS: без компанії та регіону service повертає чинні порожні dashboards/tables; rankings/export порожні без primary company та region.
- AC-03 — PARTIAL: SQL scope tests підтвердили збереження вибраних компанії та регіону разом і own-dimension exclusion. Не було fixture з частково непересічними зв'язками компаній для підтвердження фактичного звуження кожного options list.
- AC-04 — PARTIAL: exact label та unique option mapping перевірені для чотирьох modules; production SQL expression перевірено на `NULL`, empty, blank, invalid, known і literal `unknown`. У вибраного акаунта на test DB не було source rows із пропущеним region code, тому full options candidate behavior на persisted missing rows лишається неперевіреним.
- AC-05 — PARTIAL: generated SQL та region filter expression перевірені; live database не містила missing-region rows у вибраному акаунті для перевірки mixed known/unknown result set.
- AC-06 — PASS: 005 scope contract tests підтвердили all-date options, стабільні pages і відсутність дат у candidate SQL; regression suite пройшла.
- AC-07 — PARTIAL: grouping helper і formulas не змінювалися, але повне baseline comparison агрегатів без region filter не виконувалося.
- AC-08 — PASS: SQL tests підтвердили user scope, canonical predicate, excluded predicate та parameterized filters.
- AC-09 — PASS: Swagger оновлений; DTO/response shape і schema не змінювалися. Не змінювалися migrations, dependencies або frontend.
- AC-10 — PASS: service availability matrix перевірена для обох сторінок і всіх п’яти dimensions; region-only та company+region scope передаються без очищення в repository, де чинні SQL predicates формують region scope або його перетин із компанією.
- AC-11 — UPDATED 2026-12-28: region-only rankings/export реалізовано; результати цільових перевірок наведено нижче.
- AC-12 — PASS: пошук за чинним label повертає exact option `unknown` / `Не визначено` у всіх чотирьох modules; live filter-options queries це підтвердили.

Validation: targeted tests — 72 passed; full Jest suite — 13 suites passed, 2 skipped, 153 passed tests, 21 skipped. Повний suite спершу не міг відкрити localhost sockets у sandbox; повторний запуск із дозволеним localhost завершився успішно. `pnpm typecheck`, `pnpm lint`, `pnpm build`, Prettier check змінених файлів і `git diff --check` пройшли.

`EXPLAIN (ANALYZE, BUFFERS)` виконано в READ ONLY транзакціях на `trade_matrix` (24,343 records). Region-only dashboard median execution: Buyers 31.0 ms, Suppliers 35.3 ms; multiple regions: 56.7 ms / 57.6 ms; unknown: 92.3 ms / 90.4 ms; paged table: 36.1 ms / 30.6 ms. All-date region options для Overview/Products/Buyers/Suppliers — 31–37 ms, 3,917 shared-hit blocks і 0 shared-read blocks. Порівняння reconstructed pre-change query shape із новою опцією дало медіани відповідно: Overview 37.9→32.9 ms, Buyers 26.5→33.4 ms, Suppliers 23.7→32.1 ms, Products 22.9→33.2 ms; усі плани мали 3,917 shared-hit blocks і 0 shared-read blocks. Час одиничних повторів залежить від warmed cache; індекси чи cache не додавалися.

Специфікація залишається `IN_PROGRESS`: AC-03, AC-04, AC-05 та AC-07 мають позначені runtime/fixture gaps; автоматично не позначати їх повністю виконаними.

### Уточнення 2026-12-28: rankings та export

Користувач авторизував розширення region-only eligibility на всі ranking dimensions Buyers/Suppliers та CSV/XLSX export. API, авторизація, user isolation, період, sorting та pagination залишаються чинними. Реалізація обмежена service gates та Swagger; repository SQL повторно використовується. Статус IN_PROGRESS збережено через раніше зазначені runtime gaps.

Перевірки уточнення rankings/export 2026-12-28: три цільові suites — 116 tests passed. Після виправлення типізації test assertions region suite повторно — 44 passed; lint, typecheck, build, Prettier та git diff --check пройшли. Tests перевірили всі ranking dimensions, передачу повного scope, page/limit, CSV/XLSX contents для region-only/company+region та unknown; без company/region repository не викликається. Live HTTP/DB end-to-end перевірки нового export flow не виконувалися; попередні partial AC залишаються partial.

### PR review correction: explicit unknown region rankings

For Buyers/Suppliers full region rankings and comparison queries, explicit `buyerRegionCodes` containing `unknown` uses the filter/options coalesced region expression so missing codes are included in that bucket. Other grouping/KPI helpers and ranking queries without explicit unknown retain existing null handling. Read-only PostgreSQL CTE fixtures exercise NULL, empty, spaces, invalid/literal unknown, known and mixed selections without writing RegistryRecord data.

Validation of PR corrections: full Jest regression — 200 passed, 24 PostgreSQL cases skipped without TEST_DATABASE_URL. The two new PostgreSQL suites were separately executed against the authorized connected test database using read-only transactions: all 3 cases passed (six-second same-key lock wait; Buyers/Suppliers current/comparison rankings with missing, literal/invalid unknown, mixed and no-region selection). No persisted fixtures or migrations. Lint, typecheck, build and changed-file formatting checks passed. Maximum-size import finalization under representative production data/lock contention is still unmeasured; the lock-budget test does not prove throughput at the 120-second boundary.
