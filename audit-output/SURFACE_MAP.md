# Surface map: multi-tenant-invoicing-vulnerable

- Commit mapped: `cbbd064` (branch `main`)
- Scope: one NestJS API at the repo root. No frontend app.
- `package.json:4` describes the repo as deliberately vulnerable and not for deployment.
- Method: static reading only. Nothing was built, run or scanned.
- "Flag" marks a place for phase 3 to examine. It is not a finding and has no severity.
- Not read: `exploits/` (excluded; absent from this checkout), `dist/`, `node_modules/`.

## Tenancy model

### Isolation

| Item | Value |
|---|---|
| Model | Shared database and schema, tenant column per table |
| Column / property | `organization_id` / `organizationId` |
| Tenant root table | `organizations` (`db/init.sql:1`) |
| Row-level security | None in `db/init.sql` |
| Automatic scoping (subscriber, base repository, interceptor) | None; each query adds its own filter |
| Cross-table tenant constraints | None; foreign keys are on `id` only, so the DB does not enforce matching tenants between `invoices.customer_id`, `payments.invoice_id` and their parents |

### Trusted tenant id

| Step | Location |
|---|---|
| 1. Login signs `{ sub, org, role }` from the `users` row | `src/auth/auth.controller.ts:33-34` |
| 2. Guard verifies the bearer token and maps `org` to `request.user.organizationId` | `src/auth/jwt-auth.guard.ts:16-17` |
| 3. `@CurrentUser()` returns `request.user`, or 401 if unset | `src/auth/current-user.decorator.ts:4-10` |
| 4. Controllers pass `user.organizationId` to queries or services | per route, below |

### Tables and models

Entities: `src/database/entities.ts`. Schema: `db/init.sql`.

| Table | Entity | Tenant key | Notes |
|---|---|---|---|
| `organizations` | `Organization` | n/a (`id` is the tenant) | No route uses it |
| `users` | `User` | yes, NOT NULL | `email` is globally unique; holds `password_hash` |
| `customers` | `Customer` | yes, NOT NULL | Personal data: name, email |
| `invoices` | `Invoice` | yes, NOT NULL | Unique on `(organization_id, number)` |
| `invoice_lines` | `InvoiceLine` | **no** | Tenant only reachable through `invoice_id` |
| `payments` | `Payment` | yes, NOT NULL | |

### Tenant key read from request input

| Location | Input | Use |
|---|---|---|
| `src/exports/exports.controller.ts:17-18` | query `organizationId` | Sole tenant filter; route has no guard. Flag |
| `src/customers/customers.controller.ts:18-20,48` | body `organizationId` (optional) | Takes precedence over `user.organizationId` on insert. Flag |

### Queries on tenant data without a tenant filter

| Location | Filter | Context |
|---|---|---|
| `src/invoices/invoices.service.ts:57` | `id` | Reached from `GET /invoices/:id`; the handler does not take the user (`invoices.controller.ts:60`). Flag |
| `src/invoices/invoices.service.ts:106` | `invoiceId` | After tenant-scoped invoice lookup (`:99`) |
| `src/invoices/invoices.service.ts:116` | `invoiceId` | `toView`; only as safe as its caller. `findById` passes an unscoped invoice |
| `src/payments/payments.controller.ts:37` | `invoiceId` | After tenant-scoped, locked invoice lookup (`:27-30`) |
| `src/payments/payments.controller.ts:39` | `invoiceId` | Same |
| `src/payments/payments.controller.ts:53` | `id` (update) | Same |
| `src/auth/auth.controller.ts:29` | `email` | Login, before a tenant is known |

### Other stores of tenant data

| Store | Present | Keying |
|---|---|---|
| Redis cache | yes | `report:revenue:${year}`; **no tenant in key** (`src/reports/reports.controller.ts:39`, read `:40`, write `:57`). Flag |
| Queues | none | |
| File / object storage | none | |
| WebSocket rooms | none | |
| In-process cache | none | |

## App: api (`.`)

### Runtime and versions

| Item | Value | Source |
|---|---|---|
| Node (image) | `node:22-alpine`, tag only, no digest | `Dockerfile:1,10` |
| Node (CI) | 22 | `.github/workflows/ci.yml:19,33` |
| `engines` / `.nvmrc` | not set / absent | |
| pnpm | 11.8.0 | `package.json:52` |
| `@nestjs/common`, `core`, `platform-express` | 12.6.3 | `pnpm-lock.yaml` |
| `@nestjs/jwt` / `jsonwebtoken` | 12.0.5 / 9.0.3 | `pnpm-lock.yaml` |
| `@nestjs/typeorm` / `typeorm` | 12.0.3 / 1.1.4 | `pnpm-lock.yaml` |
| `express` / `multer` | 5.3.0 / 2.5.0 (multer not used in `src/`) | `pnpm-lock.yaml` |
| `pg` / `ioredis` | 8.23.1 / 6.1.1 | `pnpm-lock.yaml` |
| `bcryptjs` | 3.0.3 | `pnpm-lock.yaml` |
| `class-validator` / `class-transformer` | 0.15.1 / 0.5.1 | `pnpm-lock.yaml` |
| Postgres / Redis | `postgres:17-alpine` / `redis:7-alpine` | `docker-compose.yml:3,20` |

### Bootstrap

| Control | State |
|---|---|
| Global validation pipe | `whitelist`, `forbidNonWhitelisted`, `transform` all on (`src/bootstrap.ts:4`) |
| Global guard (`APP_GUARD` / `useGlobalGuards`) | none; guards are opt-in per controller |
| `@Public()` style marker | none exists |
| Rate limiting / throttler | none |
| Security headers (helmet) | none |
| CORS | not configured (Nest default: off) |
| Global exception filter, interceptors, middleware | none |
| Application logging / audit trail in `src/` | none |
| API prefix / versioning | none |

### Routes

Guard is `JwtAuthGuard` at class level wherever present. There are no method-level or global guards.

| Method and path | Handler | Guard | Input | Tenant source |
|---|---|---|---|---|
| `POST /auth/login` | `src/auth/auth.controller.ts:26` | **none** | body `LoginDto` | n/a, issues token |
| `GET /health` | `src/health/health.controller.ts:14` | **none** | none | n/a |
| `GET /exports/customers.csv` | `src/exports/exports.controller.ts:15` | **none** | query `organizationId` (UUID) | **request query** |
| `GET /customers` | `src/customers/customers.controller.ts:28` | class | none | JWT |
| `GET /customers/:id` | `src/customers/customers.controller.ts:33` | class | param UUID | JWT |
| `POST /customers` | `src/customers/customers.controller.ts:42` | class | body `CreateCustomerDto` | **body, else JWT** |
| `GET /invoices` | `src/invoices/invoices.controller.ts:49` | class | none | JWT |
| `GET /invoices/search` | `src/invoices/invoices.controller.ts:54` | class | query `q` (1-100 chars) | JWT, in raw SQL |
| `GET /invoices/:id` | `src/invoices/invoices.controller.ts:59` | class | param UUID | **none** |
| `POST /invoices` | `src/invoices/invoices.controller.ts:64` | class | body `CreateInvoiceDto` | JWT |
| `POST /invoices/:id/lines` | `src/invoices/invoices.controller.ts:69` | class | param UUID, body `AddLineDto` | JWT |
| `POST /invoices/:id/issue` | `src/invoices/invoices.controller.ts:78` | class | param UUID | JWT |
| `POST /payments` | `src/payments/payments.controller.ts:24` | class | body `RecordPaymentDto` | JWT |
| `GET /reports/revenue` | `src/reports/reports.controller.ts:37` | class | query `year` (2000-2100) | JWT in SQL, **none in cache key** |

Routes with no guard: 3 of 14
- `POST /auth/login`: expected to be open
- `GET /health`: conventionally open; queries Postgres and Redis on each call
- `GET /exports/customers.csv`: returns customer personal data. Flag

### Data access

| Consumer | Access |
|---|---|
| `AuthController` | `Repository<User>` |
| `CustomersController`, `ExportsController` | `Repository<Customer>` |
| `InvoicesService` | `Repository<Invoice>`, `Repository<InvoiceLine>`, `Repository<Customer>`, `DataSource` |
| `PaymentsController` | `DataSource.transaction`, entity manager, pessimistic write lock on the invoice |
| `ReportsController`, `HealthController` | `DataSource.query` |

Raw queries (all of them):

| Location | Parameters | Interpolation |
|---|---|---|
| `src/invoices/invoices.service.ts:50-53` | `$1` = tenant | **`term` (query `q`) interpolated into the SQL string**. Flag |
| `src/reports/reports.controller.ts:44-50` | `$1` = tenant, `$2` = year | none |
| `src/health/health.controller.ts:16` | none | none |

- Query builders: none
- Migrations: none; `synchronize: false` (`src/app.module.ts:24`), schema comes from `db/init.sql`
- Response shape: customer, invoice list and payment routes return entities directly, including `organizationId`; no route returns `User`

### Money and state rules (input for A04)

| Rule | Location |
|---|---|
| Only draft invoices accept lines | `src/invoices/invoices.service.ts:91` |
| Issue needs draft status and at least one line | `src/invoices/invoices.service.ts:103-109` |
| Draft check and write are not in a transaction or lock (`addLine`, `issue`) | `src/invoices/invoices.service.ts:86-113` |
| Number uniqueness: check then insert, backed by a DB unique constraint | `src/invoices/invoices.service.ts:69`, `db/init.sql:31` |
| Payment needs issued status and may not exceed the balance; runs under lock | `src/payments/payments.controller.ts:26-56` |
| `quantity` and `unitAmountMinor` have minimums but no maximums | `src/invoices/invoices.controller.ts:28-34` |
| `bigint` amounts are converted to JS `number` | `src/database/bigint.transformer.ts:5` |
| Payments have no idempotency key | `src/payments/payments.controller.ts:10-17` |

### Frontend

None: no React, React Router, Next.js or Astro code.

### Containers

| Item | State |
|---|---|
| Build | Multi-stage, `--frozen-lockfile`, dev dependencies pruned (`Dockerfile:5,8`) |
| Runtime user | `node` (`Dockerfile:16`) |
| Files in final image | `package.json`, `node_modules`, `dist` |
| `.dockerignore` | `node_modules`, `dist`, `.git`, `exploits`, `test`; does not list `.env` (the Dockerfile copies named paths only) |
| Published ports | API 3000, Postgres 54329, Redis 56389 by default; no loopback bind address (`docker-compose.yml:9,22,33`) |
| Postgres credentials | Literal in `docker-compose.yml:5-7`, repeated in `.env.example:2` |
| Redis | No password or TLS (`docker-compose.yml:19-22`, `.env.example:3`) |
| Seed data | `db/seed.sql` mounted into Postgres init; 2 demo users with the same bcrypt hash; demo password in `test/support/http.ts:10` |

### CI (`.github/workflows/ci.yml`)

| Job | Steps |
|---|---|
| `static` | install, typecheck, lint, build |
| `e2e` | install, compose up, `pnpm test`, `pnpm test:exploits` |
| `leak-gate` | Writes the denylist from secret `LEAK_DENYLIST`, runs `scripts/check-no-private.sh` |

- Triggers: push to `main`, `pull_request`; no `pull_request_target`
- Token permissions: `contents: read`
- Actions: all pinned to commit SHA
- Dependency audit, SAST, image scan: none
- `scripts/check-no-private.sh:30` falls back to `zricethezav/gitleaks:latest` (unpinned)
- `scripts/check-no-private.sh:37,39` uses `scripts/gitleaks.toml`, which is not in the repo
- `exploits/` is used by `lint`, `format` and `test:exploits` but is not in the repo

## Cross-cutting

### Auth

| Item | Value |
|---|---|
| Strategy | Bearer JWT, custom `CanActivate` guard (no Passport) |
| Signing | Shared secret; no explicit algorithm, issuer or audience on sign or verify (`src/auth/auth.module.ts:15-18`, `src/auth/jwt-auth.guard.ts:16`) |
| Lifetime | `JWT_EXPIRES_IN_SECONDS`; example value 3600 |
| Refresh, logout, revocation | none |
| User re-check per request | none; claims are trusted until expiry |
| Password check | bcrypt compare, skipped when the email is unknown (`src/auth/auth.controller.ts:30`) |
| Login lockout / throttling | none |
| Roles | `owner` and `member` are carried in the token; no code enforces them |
| Registration, password reset, MFA | none |

Secret path: `.env.example:4` (committed literal value) -> `docker-compose.yml:31` (`env_file: .env.example`) -> `src/config.ts:31` -> `src/auth/auth.module.ts:16`. Flag

- `.env` is gitignored, but compose reads `.env.example` directly
- `src/config.ts` requires `JWT_SECRET` to be non-empty; no length or placeholder check

### Environment variables

| Variable | Consumer |
|---|---|
| `PORT` | `src/config.ts:28` -> `src/main.ts:9` |
| `DATABASE_URL` | `src/config.ts:29` -> `src/app.module.ts:22` |
| `REDIS_URL` | `src/config.ts:30` -> `src/redis/redis.module.ts:13`; also `vitest.exploits.config.ts:10` |
| `JWT_SECRET` | `src/config.ts:31` -> `src/auth/auth.module.ts:16` |
| `JWT_EXPIRES_IN_SECONDS` | `src/config.ts:32` -> `src/auth/auth.module.ts:17` |
| `REPORT_CACHE_TTL_SECONDS` | `src/config.ts:33` -> `src/reports/reports.controller.ts:57` |
| `NODE_ENV` | Set in `Dockerfile:12`; not read in `src/` |
| `API_BASE_URL` | `vitest.config.ts:9`, `vitest.exploits.config.ts:9`, `test/support/http.ts:13` |
| `POSTGRES_HOST_PORT`, `REDIS_HOST_PORT`, `API_HOST_PORT` | `docker-compose.yml:9,22,33`; `REDIS_HOST_PORT` also `vitest.exploits.config.ts:10` |
| `LEAK_DENYLIST_FILE` | `scripts/check-no-private.sh:4` |
| `LEAK_DENYLIST` (CI secret) | `.github/workflows/ci.yml:50` |

### Integrations

| Surface | Present |
|---|---|
| Outbound HTTP from `src/` | none |
| Webhook receivers | none |
| File uploads | none |
| Scheduled jobs / workers | none |
| File downloads | `GET /exports/customers.csv`; cells are quoted and formula prefixes neutralised (`src/exports/exports.controller.ts:6-9`) |
| Payment provider | none; `POST /payments` only records a payment |

### Existing test coverage of tenant boundaries (`test/smoke.e2e-spec.ts`)

| Boundary | Covered |
|---|---|
| `GET /customers`, `GET /customers/:id` | yes (`:36`, `:43`) |
| `POST /invoices` with another tenant's customer | yes (`:48`) |
| `POST /payments` on another tenant's invoice | yes (`:94`) |
| Missing token on `/customers`, `/invoices` | yes (`:31`) |
| `GET /invoices/:id`, `POST /invoices/:id/lines`, `POST /invoices/:id/issue` across tenants | no |
| `POST /customers` with a foreign `organizationId` | no |
| `GET /exports/customers.csv` | no |
| `GET /reports/revenue` across tenants | no |

SURFACE MAP COMPLETE. Next: /security-audit:tooling
