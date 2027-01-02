# Security findings

## A01:2021 – Broken Access Control

Evidence comes from reading the code at commit `cbbd064`; no exploit was run against a live instance.

### [CRITICAL] Revenue report cache key has no tenant, so one tenant's revenue is served to another

- **ID**: SEC-001
- **OWASP**: A01:2021 – Broken Access Control
- **CWE**: CWE-488 (Exposure of Data Element to Wrong Session); related: CWE-524
- **App**: api
- **Location**: `src/reports/reports.controller.ts:39-43`, `src/reports/reports.controller.ts:57`
- **Tenant isolation**: yes
- **Description**: The SQL query filters by `user.organizationId`, but its result is cached in Redis under a key containing only the year. Until the entry expires, every tenant asking for that year gets the report of whichever tenant populated it. The Redis client sets no tenant key prefix either (`src/redis/redis.module.ts:13`).
- **Evidence**:
  ```ts
  const cacheKey = `report:revenue:${query.year}`;
  const cached = await this.redis.get(cacheKey);
  if (cached) {
    return JSON.parse(cached) as RevenueReport[];
  }
  // ...
  await this.redis.set(cacheKey, JSON.stringify(report), 'EX', this.config.reportCacheTtlSeconds);
  ```
- **Exploit**:
  1. A user of tenant B calls `GET /reports/revenue?year=2026`. The result is cached for `REPORT_CACHE_TTL_SECONDS` (300 in `.env.example:6`).
  2. Within that window, a user of tenant A calls the same URL with their own valid token.
  3. Tenant A receives tenant B's revenue totals and payment counts per currency. No identifier has to be known or guessed.
  4. The reverse also holds: tenant B sees tenant A's figures as its own if tenant A called first.
- **Likelihood**: High. It happens in normal use whenever two tenants request the same year within the TTL, and an attacker can poll for it. The response does not name the tenant the figures belong to.
- **Remediation**: Put the trusted tenant id in the key: `` `report:revenue:${user.organizationId}:${query.year}` ``. Old-format entries are then never read and expire by TTL. Add an e2e test in which two tenants request the same year back to back and each gets its own totals.
- **PR**: https://github.com/Horlarmeday/multi-tenant-invoicing-vulnerable/pull/1

### [HIGH] Customer CSV export is unauthenticated and takes the tenant from the query string

- **ID**: SEC-002
- **OWASP**: A01:2021 – Broken Access Control
- **CWE**: CWE-306 (Missing Authentication for Critical Function); related: CWE-639
- **App**: api
- **Location**: `src/exports/exports.controller.ts:11-21`
- **Tenant isolation**: yes
- **Description**: `ExportsController` has no `@UseGuards(JwtAuthGuard)`, and there is no global guard to cover it. The only tenant filter is the caller-supplied `organizationId` query parameter. Adding the guard alone would not fix it: any logged-in user could still name another tenant.
- **Evidence**:
  ```ts
  @Controller('exports')
  export class ExportsController {
    // ...
    @Get('customers.csv')
    @Header('Content-Type', 'text/csv; charset=utf-8')
    async customersCsv(@Query('organizationId', ParseUUIDPipe) organizationId: string): Promise<string> {
      const rows = await this.customers.find({ where: { organizationId }, order: { name: 'ASC' } });
  ```
- **Exploit**:
  1. An attacker obtains tenant B's organization id. Every member of B sees it in `GET /customers` and `GET /invoices` responses and in the `org` claim of their token, so a former member, a shared log or a support ticket is enough.
  2. Without a token, they call `GET /exports/customers.csv?organizationId=<tenant B id>`.
  3. They receive the id, name and email of every customer of tenant B, and can repeat this indefinitely because the organization id does not change.
- **Likelihood**: Medium. The precondition is knowing the organization UUID, which is random for new rows (`gen_random_uuid()`, `db/init.sql:2`) and impractical to guess. It is not treated as a secret, though, and nothing else protects the route. This precondition is why the rating is High and not Critical.
- **Remediation**: Add `@UseGuards(JwtAuthGuard)` to the class, replace the query parameter with `@CurrentUser() user: AuthUser`, and filter by `user.organizationId`, as `CustomersController.list` does. This changes the API: callers must send a token, and `organizationId` is no longer used. Add e2e tests for a request with no token (401) and for tenant A never receiving tenant B's rows.
- **PR**: https://github.com/Horlarmeday/multi-tenant-invoicing-vulnerable/pull/4
- [UNBLOCKED] 2027-01-01: the repo owner approved the contract change (require a token, drop `organizationId`). The original note follows.
- [BLOCKED, resolved] 2027-01-01: no PR opened because every fix changes the public API contract of `GET /exports/customers.csv`. Callers must now send a bearer token and get 401 without one, and the `organizationId` query parameter is dropped. Even a softer version that keeps the parameter and returns 403 when it doesn't match the token's org still requires the token. To unblock: (1) find every caller of this endpoint (scripts, integrations, scheduled jobs, frontends) and confirm they can send a JWT; (2) approve the contract change, either dropping `organizationId` as recommended or keeping it for a deprecation period and returning 403 on a mismatch; (3) rerun `/security-audit:pr SEC-002`. Until then, consider blocking `/exports/*` at the ingress or gateway, since anyone who knows an org id can read that tenant's customers with no login.

### [HIGH] `GET /invoices/:id` returns any tenant's invoice

- **ID**: SEC-003
- **OWASP**: A01:2021 – Broken Access Control
- **CWE**: CWE-639 (Authorization Bypass Through User-Controlled Key)
- **App**: api
- **Location**: `src/invoices/invoices.service.ts:56-62`, `src/invoices/invoices.controller.ts:59-62`; the lines are then loaded by `src/invoices/invoices.service.ts:115-116`
- **Tenant isolation**: yes
- **Description**: The route requires a valid token, but the handler never reads the current user and the service looks the invoice up by `id` alone. The sibling operations `addLine` (`:87`) and `issue` (`:99`) do include `organizationId`.
- **Evidence**:
  ```ts
  // invoices.controller.ts
  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string): Promise<InvoiceView> {
    return this.invoices.findById(id);
  }

  // invoices.service.ts
  async findById(id: string): Promise<InvoiceView> {
    const invoice = await this.invoices.findOne({ where: { id } });
  ```
- **Exploit**:
  1. A user of tenant A obtains the id of one of tenant B's invoices, for example from a shared link, a log or a former member of B.
  2. They call `GET /invoices/<tenant B invoice id>` with their own token.
  3. They receive tenant B's invoice number, customer id, currency, status, issue date, line descriptions, quantities, prices and total.
- **Likelihood**: Medium. Any account on any tenant can do this, but the attacker needs the invoice UUID, which is random for new rows (`db/init.sql:23`).
- **Remediation**: Change the method to `findById(organizationId, id)` with `where: { id, organizationId }`, and pass `user.organizationId` from `@CurrentUser()` in the controller. Another tenant's id then returns 404. Add an e2e test that tenant A gets 404 for tenant B's invoice and 200 for its own.
- **PR**: https://github.com/Horlarmeday/multi-tenant-invoicing-vulnerable/pull/2

### [HIGH] `POST /customers` lets the request body choose the tenant

- **ID**: SEC-004
- **OWASP**: A01:2021 – Broken Access Control
- **CWE**: CWE-639 (Authorization Bypass Through User-Controlled Key); related: CWE-915
- **App**: api
- **Location**: `src/customers/customers.controller.ts:18-20`, `src/customers/customers.controller.ts:48`
- **Tenant isolation**: yes
- **Description**: `CreateCustomerDto` accepts an optional `organizationId`, and it takes precedence over the tenant in the token. The global `whitelist` / `forbidNonWhitelisted` validation does not help, because the field is declared on the DTO.
- **Evidence**:
  ```ts
  @IsOptional()
  @IsUUID()
  organizationId?: string;
  // ...
  organizationId: dto.organizationId ?? user.organizationId,
  ```
- **Exploit**:
  1. A user of tenant A who knows tenant B's organization id calls `POST /customers` with `{ "name": "Ngozi Freight", "email": "attacker@example.com", "organizationId": "<tenant B id>" }`.
  2. The row is inserted into tenant B and appears in B's customer list and CSV export, with nothing marking it as foreign.
  3. Staff of tenant B can pick the lookalike customer when invoicing, or use the attacker's email address as the billing contact.
- **Likelihood**: Medium. Any account can do this, but the attacker needs the target's organization UUID (see SEC-002 for how it gets out). The impact is a cross-tenant write; this route does not expose existing rows.
- **Remediation**: Remove `organizationId` from `CreateCustomerDto` and always set `organizationId: user.organizationId`. `forbidNonWhitelisted` then rejects requests that send the field with 400, so check first that no client sends it. Add an e2e test for that 400 and for the row landing in the caller's tenant.
- **PR**: https://github.com/Horlarmeday/multi-tenant-invoicing-vulnerable/pull/3

#### Tenant-scan triage

| Kind | Location | Verdict |
|---|---|---|
| unguarded-route | `src/auth/auth.controller.ts:26` | dismissed: login must be public; it issues the token |
| orm-call | `src/auth/auth.controller.ts:29` | dismissed: login lookup before a tenant is known; `email` is globally unique (`db/init.sql:9`) and the tenant comes from the matched row |
| tenant-from-request | `src/customers/customers.controller.ts:48` | confirmed (SEC-004) |
| unguarded-route | `src/exports/exports.controller.ts:15` | confirmed (SEC-002) |
| unguarded-route | `src/health/health.controller.ts:14` | dismissed: health probe; takes no input and returns only `{ status: 'ok' }` |
| raw-sql | `src/health/health.controller.ts:16` | dismissed: constant `SELECT 1`, no tenant data |
| raw-sql-interpolation | `src/invoices/invoices.service.ts:50` | dismissed: for A01 only, **not a false positive**. The tenant predicate is present, but `term` is interpolated into the SQL and can bypass it. The root cause is injection (CWE-89), so it must be recorded under A03 |
| orm-call | `src/invoices/invoices.service.ts:57` | confirmed (SEC-003) |
| orm-call | `src/invoices/invoices.service.ts:106` | dismissed: child rows counted only after the invoice was fetched with the tenant predicate on line 99 |
| orm-call | `src/invoices/invoices.service.ts:116` | confirmed (SEC-003): unsafe only through `findById`; `create`, `addLine` and `issue` pass a tenant-scoped invoice |
| orm-call | `src/payments/payments.controller.ts:37` | dismissed: child rows loaded after the invoice was fetched with the tenant predicate on lines 27-30 |
| orm-call | `src/payments/payments.controller.ts:39` | dismissed: same tenant-scoped invoice as line 37 |
| orm-call | `src/payments/payments.controller.ts:53` | dismissed: updates the invoice already fetched with the tenant predicate and locked on lines 27-30 |
| cache-key | `src/reports/reports.controller.ts:40` | confirmed (SEC-001) |
| cache-key | `src/reports/reports.controller.ts:57` | confirmed (SEC-001) |

A01 COMPLETE: 4 findings (C: 1, H: 3, M: 0, L: 0).

## A02:2021 – Cryptographic Failures

Evidence comes from reading the code at commit `cbbd064`. Token forging and the JWT library defaults were checked offline against the installed `jsonwebtoken` 9.0.3; no request was sent to a live instance. The secret is redacted below.

### [CRITICAL] The JWT signing secret is committed and loaded by the compose stack

- **ID**: SEC-005
- **OWASP**: A02:2021 – Cryptographic Failures
- **CWE**: CWE-321 (Use of Hard-coded Cryptographic Key); related: CWE-798
- **App**: api
- **Location**: `.env.example:4`, `docker-compose.yml:31`; used through `src/config.ts:31`, `src/auth/auth.module.ts:16` and `src/auth/jwt-auth.guard.ts:16-17`
- **Tenant isolation**: yes
- **Description**: `.env.example` holds a real-looking 43-character secret, not a placeholder, and compose passes that file straight to the API container. Every stack started from this repo therefore signs tokens with the same published key. The guard takes the user, tenant and role from the token without checking them against the database, so whoever holds the key can act as any tenant. Gitleaks reports the same line in git history, so editing the file does not retire the key.
- **Evidence**:
  ```yaml
  # .env.example:4
  JWT_SECRET=<redacted, 43 characters>

  # docker-compose.yml:29-31
  api:
    build: .
    env_file: .env.example
  ```
  ```ts
  // src/auth/jwt-auth.guard.ts:16-17
  const payload = await this.jwt.verifyAsync<JwtPayload>(header.slice('Bearer '.length));
  request.user = { userId: payload.sub, organizationId: payload.org, role: payload.role };
  ```
- **Exploit**:
  1. Anyone who can read the repo or its history copies the secret.
  2. They sign an HS256 token with `org` set to tenant B's id, any `sub`, and an `exp` of their choice. The ids of the seeded tenants are in the same repo (`db/seed.sql:2-3`), and no account is needed.
  3. They send it as a bearer token to `GET /customers`, `GET /invoices` or `POST /payments`, and read and write tenant B's data.
  4. Offline check: a token built this way, with a `sub` that matches no seeded user, passed `jsonwebtoken` verification.
- **Likelihood**: High for any reachable stack started with the committed compose file, which publishes the API port without a loopback bind (`docker-compose.yml:33`). Forging for a tenant created later also needs its organization UUID (see SEC-002 for how it gets out). A deployment that supplies its own `JWT_SECRET` is not affected.
- **Remediation**:
  1. Replace the value in `.env.example` with an empty `JWT_SECRET=` and a generation hint such as `openssl rand -base64 32`.
  2. Point compose at the gitignored file: `env_file: .env`.
  3. Generate `.env` in the CI `e2e` job before `docker compose up`, and update anything that reads the secret through `test/support/env-file.ts`.
  4. Rotate the secret wherever the committed value was used. Rotation invalidates all tokens already issued.
  5. Add a regression test that a token signed with the old value gets 401.
- **PR**: _pending_
- [BLOCKED] 2027-01-01: no PR opened because the signing secret is in git history (gitleaks `generic-api-key`, `.env.example:4`, commit `cbbd064`). It was published the moment it was committed, so a code change does not un-leak it, and the regression test (old key gets 401) only means something once that key is no longer in use anywhere. To unblock: (1) rotate `JWT_SECRET` on every deployment, CI job or shared environment that ever ran with the committed value, using a fresh random secret (`openssl rand -base64 32`) kept out of the repo; rotating invalidates every token already issued, so plan for users to log in again; (2) confirm that no environment still loads `.env.example` as its env file; (3) decide whether to rewrite history to remove the value. This is optional once the key is rotated, because forks and clones keep it anyway; (4) rerun `/security-audit:pr SEC-005`, which will blank the value in `.env.example`, point compose at `.env`, generate `.env` in CI and add the 401 test. Until then, treat every stack started from this repo's compose file as open to forged tokens for any tenant, and keep its API port off public networks.

### [MEDIUM] The API starts with a JWT secret of any length

- **ID**: SEC-006
- **OWASP**: A02:2021 – Cryptographic Failures
- **CWE**: CWE-326 (Inadequate Encryption Strength); related: CWE-521
- **App**: api
- **Location**: `src/config.ts:10-16`, `src/config.ts:31`
- **Tenant isolation**: yes
- **Description**: `JWT_SECRET` only has to be non-empty. The library does not enforce a minimum for HMAC keys either: an offline check with a one-character secret signed and verified normally. The committed value is long enough; the gap opens when an operator sets their own, which fixing SEC-005 requires.
- **Evidence**:
  ```ts
  function required(name: string): string {
    const value = process.env[name];
    if (!value) {
      throw new Error(`Missing required environment variable ${name}`);
    }
    return value;
  }
  // ...
  jwtSecret: required('JWT_SECRET'),
  ```
- **Exploit**:
  1. An operator deploys with a short or dictionary secret such as `changeme`. The API starts without an error.
  2. A user of tenant A takes their own token and brute-forces the HMAC key offline, unseen by the server.
  3. With the key, they sign a token whose `org` is tenant B's id and read tenant B's customers and invoices.
- **Likelihood**: Low to Medium. It depends on an operator choosing a weak value, but nothing warns them, and any logged-in user has the token needed for the attack.
- **Remediation**: In `loadConfig`, reject a `JWT_SECRET` shorter than 32 bytes, in the style of the existing `positiveInt` helper. Length does not prove randomness, so keep the generation hint from SEC-005. Add unit tests for a short and a valid secret.
- **PR**: _pending_

### [LOW] JWT algorithm is not pinned on sign or verify

- **ID**: SEC-007
- **OWASP**: A02:2021 – Cryptographic Failures
- **CWE**: CWE-327 (Use of a Broken or Risky Cryptographic Algorithm)
- **App**: api
- **Location**: `src/auth/auth.module.ts:15-18`, `src/auth/jwt-auth.guard.ts:16`
- **Tenant isolation**: no
- **Description**: The accepted algorithms come from library defaults. With the current string secret, `jsonwebtoken` 9.0.3 accepts HS256, HS384 and HS512 and rejects unsigned (`none`) tokens, so there is no bypass today. The safety depends on the key type and library version, not on the application.
- **Evidence**:
  ```ts
  useFactory: (config: AppConfig) => ({
    secret: config.jwtSecret,
    signOptions: { expiresIn: config.jwtExpiresInSeconds },
  }),
  ```
- **Exploit**: None at present. All three accepted algorithms need the same secret. The risk is a later change of key type or library silently widening what is accepted.
- **Likelihood**: Low. It needs a future code or dependency change.
- **Remediation**: Add `algorithm: 'HS256'` to `signOptions` and `verifyOptions: { algorithms: ['HS256'] }` to the module options. Tokens already issued use HS256 and stay valid. Add a test that an HS512 token signed with the right secret gets 401.
- **PR**: _pending_

### [LOW] Password hash is part of the default `User` select

- **ID**: SEC-008
- **OWASP**: A02:2021 – Cryptographic Failures
- **CWE**: CWE-200 (Exposure of Sensitive Information to an Unauthorized Actor)
- **App**: api
- **Location**: `src/database/entities.ts:24-25`; only consumer `src/auth/auth.controller.ts:29-30`
- **Tenant isolation**: no
- **Description**: `passwordHash` has neither `select: false` nor a serialization exclude, and no global serializer interceptor is registered. Other controllers return entities directly, so a future route returning `User` the same way would send the hash to the client.
- **Evidence**:
  ```ts
  @Column({ name: 'password_hash' })
  passwordHash: string;
  ```
- **Exploit**: None at present. Login is the only code that loads `User`, and it returns only the token.
- **Likelihood**: Low. It needs a new route, though returning entities directly is the existing pattern.
- **Remediation**: Set `select: false` on the column and have login request it explicitly with `select: { id: true, organizationId: true, role: true, passwordHash: true }`. Both changes must ship together, or login breaks. The existing e2e login covers the regression.
- **PR**: _pending_

### [LOW] Seeded password hashes use bcrypt cost 10

- **ID**: SEC-009
- **OWASP**: A02:2021 – Cryptographic Failures
- **CWE**: CWE-916 (Use of Password Hash With Insufficient Computational Effort)
- **App**: api
- **Location**: `db/seed.sql:6-7`; mounted by `docker-compose.yml:12`
- **Tenant isolation**: no
- **Description**: Both seeded users have a bcrypt hash at cost 10, below the checklist minimum of 12. `src/` contains no code that creates a hash, so the seed is the only place the cost is set and the likely template for later user creation.
- **Evidence**:
  ```sql
  'alice@acme.test', '$2b$10$<redacted>', 'owner'),
  'bola@baobab.test', '$2b$10$<redacted>', 'owner');
  ```
- **Exploit**: Someone who obtains the `users` table can test password guesses about four times faster than at cost 12. For these two demo accounts the cost hardly matters, because the password itself is committed (`test/support/http.ts:10`).
- **Likelihood**: Low. It needs a database leak first, and only demo accounts are affected.
- **Remediation**: Regenerate the seed hashes at cost 12. If user creation is added, take the cost from one shared constant. `bcrypt.compare` reads the cost from the hash, so login code does not change.
- **PR**: _pending_

#### Checked, not reported

| Check | Result |
|---|---|
| Disabled TLS verification (`rejectUnauthorized`, `NODE_TLS_REJECT_UNAUTHORIZED`, `strictSSL`) | No occurrences |
| Database and Redis TLS | Not enabled in the compose stack, where traffic stays on the compose network. The repo has no production config to judge; a real deployment should require TLS in `DATABASE_URL` and use `rediss://` |
| `Math.random()` | Only in `test/support/http.ts:59`, for unique test data |
| MD5, SHA-1 or plaintext passwords | None; login uses `bcrypt.compare` |
| Row ids | `gen_random_uuid()` in `db/init.sql` |
| Committed demo login and literal Postgres password | Left for A05/A07 |

A02 COMPLETE: 5 findings (C: 1, H: 0, M: 1, L: 3).

## A03:2021 – Injection

Evidence comes from reading the code at commit `cbbd064`, and from running the exact query against a disposable, network-isolated `postgres:17-alpine` loaded with `db/init.sql` and `db/seed.sql`. Password hashes are redacted below.

### [CRITICAL] `GET /invoices/search` interpolates `q` into SQL, giving cross-tenant read of every table

- **ID**: SEC-010
- **OWASP**: A03:2021 – Injection
- **CWE**: CWE-89 (SQL Injection)
- **App**: api
- **Location**: `src/invoices/invoices.service.ts:49-54`; reached from `src/invoices/invoices.controller.ts:54-57`
- **Tenant isolation**: yes
- **Description**: `search()` builds its SQL by string-interpolating the caller-supplied `term` (query param `q`) straight into the statement. Only `organizationId` is a bound parameter (`$1`); `term` is not. A single quote in `q` closes the `ILIKE` literal, and a `UNION SELECT` appends rows from any table. Because `pg` uses the extended query protocol when a bound value is present, the statement is single — stacked `;` statements do not run — but a `UNION`-based read is fully effective and simply ignores the `$1` tenant predicate. The DTO caps `q` at 100 characters (`src/invoices/invoices.controller.ts:40`) but allows any characters, and 66 are enough to dump the `users` table.
- **Evidence**:
  ```ts
  async search(organizationId: string, term: string): Promise<InvoiceSearchRow[]> {
    return this.dataSource.query(
      `SELECT id, organization_id, number, status FROM invoices WHERE organization_id = $1 AND number ILIKE '%${term}%' ORDER BY number`,
      [organizationId],
    );
  }
  ```
  Run against the seeded database with `$1` bound to Acme's own tenant id (`11111111-…`), so the tenant predicate is in force, and `term = x' UNION SELECT id, organization_id, email, password_hash FROM users --`:
  ```text
  2b2b2b2b-…-000000000001 | 22222222-…-222222222222 | bola@baobab.test | <BCRYPT-HASH-REDACTED>
  1a1a1a1a-…-000000000001 | 11111111-…-111111111111 | alice@acme.test  | <BCRYPT-HASH-REDACTED>
  (2 rows)
  ```
  The Acme-scoped query returns Baobab's (tenant B's) user and password hash. A second payload (`… FROM customers --`) returned both tenants' customer names and emails.
- **Exploit**:
  1. An attacker logs in with any ordinary account on any tenant (for example Acme) and gets a valid token; the route's class guard `JwtAuthGuard` is satisfied by their own token.
  2. They call `GET /invoices/search?q=x' UNION SELECT id, organization_id, email, password_hash FROM users --` (URL-encoded).
  3. The response is JSON rows whose `status` field carries each user's `password_hash` for **every** tenant, not just their own. Swapping the `UNION` target reads `customers`, `payments`, `invoices` — any table — across all tenants.
  4. The stolen bcrypt hashes can then be cracked offline (the seeded hashes are cost 10, see SEC-009), completing account takeover.
- **Likelihood**: High. The only precondition is a single valid account, which every tenant user has. No id needs to be guessed and the tenant filter offers no protection against the `UNION`.
- **Remediation**: Never interpolate `term`. Pass it as a bound parameter and let Postgres escape it, e.g. `` `… AND number ILIKE '%' || $2 || '%' ORDER BY number` `` with `[organizationId, term]`, or build the `%term%` value in JS and bind it as `$2`. Keep `$1` for the tenant. Add an e2e test that sends a `UNION SELECT … FROM users` payload as `q` and asserts the response contains no foreign rows and no column that is not an invoice number.
- **PR**: https://github.com/Horlarmeday/multi-tenant-invoicing-vulnerable/pull/5

A03 COMPLETE: 1 findings (C: 1, H: 0, M: 0, L: 0).

## A04:2021 – Insecure Design

Evidence comes from reading the code at commit `cbbd064`. The `payments` block of the checklist was applied to `src/payments`; the `webhooks`, `uploads` and `outbound-http` blocks have no matching surface (no receivers, uploads or outbound HTTP in `src/`). The number-precision case was checked in Node; the race was not run against a live instance.

### [MEDIUM] No rate limiting anywhere, so one tenant or an anonymous caller can exhaust the shared API and database

- **ID**: SEC-011
- **OWASP**: A04:2021 – Insecure Design
- **CWE**: CWE-770 (Allocation of Resources Without Limits or Throttling); related: CWE-307
- **App**: api
- **Location**: `src/bootstrap.ts:3-7`, `src/app.module.ts:15-37`; heaviest routes `src/invoices/invoices.service.ts:49-54`, `src/auth/auth.controller.ts:26-35`, `src/health/health.controller.ts:14-19`, `src/exports/exports.controller.ts:15-21`
- **Tenant isolation**: yes (shared capacity)
- **Description**: No throttler exists: no `@nestjs/throttler` dependency, no guard, middleware or proxy config, per IP or per tenant. All tenants share one API process, one Postgres and one Redis. Several routes are costly per call: `/invoices/search` runs `ILIKE '%…%'`, which cannot use an index; `/auth/login` runs a bcrypt compare; `/health` and `/exports/customers.csv` hit the database and need no token. Nothing limits how many lines an invoice can hold either.
- **Evidence**:
  ```ts
  // src/bootstrap.ts: the only global setup
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  app.enableShutdownHooks();
  ```
  `grep -riE "throttl|rate.?limit"` over `src/` and `package.json` returns nothing.
- **Exploit**:
  1. A user of tenant A scripts thousands of `GET /invoices/search?q=…` requests per second with their own token, or loops `POST /invoices/:id/lines` on a draft.
  2. Postgres connections and CPU are used up, and users of tenant B get timeouts on every route. Tenant B has no quota of its own to protect it.
  3. Without any token, the same is possible through `/health` and `/exports/customers.csv`. `POST /auth/login` also accepts unlimited password guesses per account and per IP.
- **Likelihood**: Medium. It needs only an ordinary account, or none, and a script. The result is degraded service and unlimited online password guessing, not data exposure.
- **Remediation**: Add `@nestjs/throttler` with Redis storage, which the stack already has, and register `ThrottlerGuard` as `APP_GUARD`. Override `getTracker` to key authenticated requests by `organizationId` and anonymous ones by IP. Set a much stricter limit on `POST /auth/login`, keyed by IP and by the submitted email. Cap lines per invoice in `addLine`. Add an e2e test that the N+1st request inside the window returns 429. Account lockout belongs to A07, which should refer to this finding and not report the missing throttle again.
- **PR**: _pending_

### [MEDIUM] Adding a line and issuing an invoice race, so an issued or paid invoice's total can change

- **ID**: SEC-012
- **OWASP**: A04:2021 – Insecure Design
- **CWE**: CWE-367 (Time-of-check Time-of-use Race Condition); related: CWE-362
- **App**: api
- **Location**: `src/invoices/invoices.service.ts:86-96` (`addLine`), `src/invoices/invoices.service.ts:98-113` (`issue`)
- **Tenant isolation**: no
- **Description**: `addLine` reads the invoice, checks `status === 'draft'`, then inserts the line. It uses no transaction and no row lock. `issue` does the same check, then counts lines and saves. `POST /payments` locks the invoice row (`src/payments/payments.controller.ts:27-30`), but neither method here takes that lock. A line can therefore be written after the invoice has been issued, and if it arrives after a payment, after the invoice is marked `paid`. The rule "only drafts can change" (`:91-93`) holds only when requests do not overlap.
- **Evidence**:
  ```ts
  const invoice = await this.invoices.findOne({ where: { id: invoiceId, organizationId } });
  // ...
  if (invoice.status !== 'draft') {
    throw new ConflictException('Only draft invoices can be changed');
  }
  await this.lines.save(this.lines.create({ invoiceId: invoice.id, ...input }));
  ```
- **Exploit**:
  1. A member of tenant A sends `POST /invoices/:id/lines` and `POST /invoices/:id/issue` for the same draft at the same moment.
  2. `addLine` passes its draft check before `issue` commits, and inserts its line afterwards.
  3. The invoice is `issued` but its total differs from the one the customer was issued. If a payment lands in between, a `paid` invoice then shows an outstanding balance. No log records either change (no audit trail in `src/`, see surface map).
- **Likelihood**: Low to Medium. It needs a member of the same tenant and tight timing, but an insider can retry until it lands. The damage stays inside that tenant's books, which is why this is Medium and not High.
- **Remediation**: Run `addLine` and `issue` in `dataSource.transaction` and load the invoice with `lock: { mode: 'pessimistic_write' }`, as `PaymentsController.record` already does. Check the status after taking the lock. Add a test that fires both requests concurrently and asserts that either the line is rejected with 409 or it is counted before issue.
- **PR**: _pending_

### [LOW] `POST /payments` has no idempotency key, so a retried request records the payment twice

- **ID**: SEC-013
- **OWASP**: A04:2021 – Insecure Design
- **CWE**: CWE-837 (Improper Enforcement of a Single, Unique Action)
- **App**: api
- **Location**: `src/payments/payments.controller.ts:10-17`, `src/payments/payments.controller.ts:44-54`; `db/init.sql:43-49`
- **Tenant isolation**: no
- **Description**: The DTO carries only `invoiceId` and `amountMinor`. There is no client-supplied idempotency key or provider reference, and no unique constraint in `payments`. The balance check under lock stops overpayment but not duplicates of a partial payment.
- **Evidence**:
  ```ts
  class RecordPaymentDto {
    @IsUUID()
    invoiceId: string;

    @IsInt()
    @Min(1)
    amountMinor: number;
  }
  ```
- **Exploit**: A member of tenant A records a 50,000 payment on a 100,000 invoice. The response is lost to a timeout and the client retries. A second 50,000 row is written, the invoice flips to `paid` while 50,000 is still owed, and the revenue report counts the money twice.
- **Likelihood**: Low. It comes from client retries, not an attacker, and it only affects the tenant's own records.
- **Remediation**: Accept an `Idempotency-Key` header or an `idempotencyKey` field and add a `(organization_id, idempotency_key)` unique constraint on `payments`. On conflict, return the existing payment. Add a test that two identical requests with the same key create one row.
- **PR**: _pending_

### [LOW] Amounts have no upper bound and `bigint` money is summed as JS `number`

- **ID**: SEC-014
- **OWASP**: A04:2021 – Insecure Design
- **CWE**: CWE-190 (Integer Overflow or Wraparound); related: CWE-681
- **App**: api
- **Location**: `src/invoices/invoices.controller.ts:28-34`, `src/payments/payments.controller.ts:14-16`, `src/database/bigint.transformer.ts:3-6`, totals at `src/invoices/invoices.service.ts:125` and `src/payments/payments.controller.ts:38-41`
- **Tenant isolation**: no
- **Description**: `quantity`, `unitAmountMinor` and `amountMinor` have `@Min` but no `@Max`. The `bigint` columns are converted to JS `number` when read, and totals are computed with `*` and `+` in floating point. Past 2^53 the balance check compares rounded values. A `quantity` above 2^31-1 passes validation, then fails the Postgres `integer` column with a 500.
- **Evidence**:
  ```ts
  // bigint.transformer.ts
  from: (value: string | null) => (value === null ? null : Number(value)),
  // payments.controller.ts
  const totalMinor = lines.reduce((sum, line) => sum + line.quantity * line.unitAmountMinor, 0);
  ```
  In Node, `3 * 3002399751580331` gives `9007199254740992`; the exact product is `9007199254740993`.
- **Exploit**: A member of tenant A creates a line with `quantity: 3, unitAmountMinor: 3002399751580331`. The computed total is off by one minor unit, so a payment of the rounded amount marks the invoice `paid` although the exact sum in Postgres differs. No other tenant is affected.
- **Likelihood**: Low. It needs amounts near 9×10^15 minor units, which no real invoice reaches, and only distorts the caller's own tenant.
- **Remediation**: Add `@Max` bounds that fit the business, for example `quantity ≤ 1_000_000` and amounts ≤ `Number.MAX_SAFE_INTEGER / 1_000_000`. Compute totals in SQL (`SUM(quantity * unit_amount_minor)`) or with `BigInt`. Add validation tests for the bounds.
- **PR**: _pending_

#### Checked, not reported

| Check | Result |
|---|---|
| Payments: amounts in integer minor units | Yes; `@IsInt` and `bigint` columns. Precision past 2^53 is SEC-014 |
| Payments: balance check in a transaction with a row lock | Yes; `pessimistic_write` on the tenant-scoped invoice (`src/payments/payments.controller.ts:26-30`) |
| Payments: currency check | A payment has no currency of its own; it takes the invoice's. Nothing to mismatch |
| Payments: provider re-query, webhook trust | No payment provider or webhook exists |
| Invoice number uniqueness | Check-then-insert (`src/invoices/invoices.service.ts:69`) backed by `UNIQUE (organization_id, number)`. A concurrent duplicate gets a 500 instead of 409; no integrity impact |
| `owner` / `member` roles not enforced | Carried in the token (`src/auth/jwt-auth.guard.ts:17`), never checked. The repo documents no role policy, so no rule can be shown to be broken. Worth defining if members should not issue invoices or record payments |
| Bulk export (`src/exports`, high risk) | Access control is SEC-002; throttling is SEC-011; missing audit log left for A09 |

A04 COMPLETE: 4 findings (C: 0, H: 0, M: 2, L: 2).

## A05:2021 – Security Misconfiguration

Evidence comes from reading the code at commit `cbbd064`. Port bindings were checked with `docker compose config`, which resolves no host address for any published port. The Redis and Postgres defaults were read from the local `redis:7-alpine` and `postgres:17-alpine` images in a throwaway container with no published ports. Express and Nest defaults were read from the installed packages. The stack was not running, and no request was sent to a live instance.

### [HIGH] Compose publishes Postgres and Redis on every host interface, with a default password and no password

- **ID**: SEC-015
- **OWASP**: A05:2021 – Security Misconfiguration
- **CWE**: CWE-1188 (Insecure Default Initialization of Resource); related: CWE-306, CWE-1392
- **App**: api
- **Location**: `docker-compose.yml:4-9` (Postgres), `docker-compose.yml:19-22` (Redis); same credentials in `.env.example:2-3`
- **Tenant isolation**: yes
- **Description**: The Postgres and Redis ports are published with no host address, so Docker binds them to `0.0.0.0`. Postgres uses the literal password `invoicing`, the same as the user and database names. The image's `pg_hba.conf` accepts password logins from any address (`host all all all`). Redis has no password. The `redis:7-alpine` image is built with protected mode off and binds to `*`. Both stores hold every tenant's data, and neither has row-level security or key prefixes to limit a direct client. On Linux, Docker writes its own iptables rules for published ports, and those rules take effect ahead of `ufw` or `firewalld`, so a host firewall often does not close them.
- **Evidence**:
  ```yaml
  # docker-compose.yml:4-9
  environment:
    POSTGRES_USER: invoicing
    POSTGRES_PASSWORD: invoicing
    POSTGRES_DB: invoicing
  ports:
    - "${POSTGRES_HOST_PORT:-54329}:5432"

  # docker-compose.yml:19-22
  redis:
    image: redis:7-alpine
    ports:
      - "${REDIS_HOST_PORT:-56389}:6379"
  ```
  ```text
  # redis:7-alpine, default server, CONFIG GET
  protected-mode  no
  bind            * -::*
  requirepass     (empty)
  ```
- **Exploit**:
  1. An attacker who can reach the host runs `psql postgres://invoicing:invoicing@<host>:54329/invoicing`. That gives read and write access to `customers`, `invoices` and `payments` for every tenant, with no API account.
  2. `UPDATE users SET password_hash = '<bcrypt of a chosen password>' WHERE email = '<victim>'`, then `POST /auth/login`, takes over any user in any tenant.
  3. Through Redis, `redis-cli -h <host> -p 56389 SET report:revenue:2026 '[{"year":2026,"currency":"NGN","totalMinor":1,"paymentCount":1}]'` changes the revenue report that every tenant sees for that year (`src/reports/reports.controller.ts:39-42`). `GET report:revenue:<year>` reads whichever tenant's figures are cached.
- **Likelihood**: Medium. The attacker needs network access to ports 54329 or 56389 on a host that runs the committed compose file, such as a shared VM, a cloud host without a restrictive security group, or a developer laptop on an untrusted network. After that, no skill or account is needed, and scanners look for open Postgres and Redis ports all the time.
- **Remediation**:
  1. Bind both ports to loopback: `"127.0.0.1:${POSTGRES_HOST_PORT:-54329}:5432"` and `"127.0.0.1:${REDIS_HOST_PORT:-56389}:6379"`. The tests reach Redis through `localhost` (`vitest.exploits.config.ts:10`), so they keep working. If the host does not need the ports, remove `ports:` entirely, because the API reaches both stores over the compose network.
  2. Take `POSTGRES_PASSWORD` from the gitignored `.env` (`${POSTGRES_PASSWORD:?}`) and start Redis with `--requirepass ${REDIS_PASSWORD:?}`. Update `DATABASE_URL` and `REDIS_URL` to match, in the same change that moves compose off `.env.example` for SEC-005.
  3. Add a CI check that `docker compose config` publishes no port for `postgres` or `redis` without `host_ip: 127.0.0.1`.
- **PR**: _pending_

### [MEDIUM] Every compose stack is seeded with owner accounts whose password is committed

- **ID**: SEC-016
- **OWASP**: A05:2021 – Security Misconfiguration
- **CWE**: CWE-1392 (Use of Default Credentials); related: CWE-798
- **App**: api
- **Location**: `db/seed.sql:5-7`, mounted by `docker-compose.yml:12`; password in `test/support/http.ts:8-10`
- **Tenant isolation**: no, not directly. The seeded accounts give an outsider the login that SEC-003 and SEC-010 require.
- **Description**: Compose always loads `db/seed.sql` into the Postgres init directory, so every fresh stack contains two `owner` users, one per tenant. Both share one bcrypt hash, and the plaintext password for it is committed in the test helpers. The API has no registration, so on a stack nobody has altered, the seed users are the only way to get a token. The committed password hands that token to anyone.
- **Evidence**:
  ```yaml
  # docker-compose.yml:11-12
  - ./db/init.sql:/docker-entrypoint-initdb.d/01-init.sql:ro
  - ./db/seed.sql:/docker-entrypoint-initdb.d/02-seed.sql:ro
  ```
  ```sql
  -- db/seed.sql:6-7
  (..., 'alice@acme.test', '$2b$10$<redacted>', 'owner'),
  (..., 'bola@baobab.test', '$2b$10$<redacted>', 'owner');
  ```
  ```ts
  // test/support/http.ts:8-10
  export const ALICE = 'alice@acme.test';
  export const BOLA = 'bola@baobab.test';
  export const DEMO_PASSWORD = '<redacted>';
  ```
- **Exploit**:
  1. Against any reachable stack started from this repo, an attacker sends `POST /auth/login` with `alice@acme.test` and the committed password, and receives an `owner` token for tenant Acme.
  2. With that token, `GET /invoices/search` (SEC-010) or `GET /invoices/:id` (SEC-003) reads data from tenants the attacker was never given, including tenants created after the seed.
- **Likelihood**: Medium. The API port is published on all interfaces (`docker-compose.yml:33`), and the login needs only the repo. The seeded tenants hold demo data. The harm comes from using the login to reach the cross-tenant flaws.
- **Remediation**: Keep demo data out of the default stack. Move the seed mount into a `docker-compose.test.yml` override, or an opt-in compose `profile`, that the CI `e2e` job and local tests use. Do not load it in any other stack. If the demo users stay, set their password from an env var when the stack starts, instead of committing it in a fixed hash. Add a test that logging in with the committed password against a stack started without the override returns 401.
- **PR**: _pending_

### [LOW] No security headers, and Express announces itself with `X-Powered-By`

- **ID**: SEC-017
- **OWASP**: A05:2021 – Security Misconfiguration
- **CWE**: CWE-693 (Protection Mechanism Failure); related: CWE-200
- **App**: api
- **Location**: `src/bootstrap.ts:3-7`; CSV response at `src/exports/exports.controller.ts:15-16`
- **Tenant isolation**: no
- **Description**: `configureApp` installs no `helmet` and does not disable `x-powered-by`, which Express 5.3.0 turns on by default (`express/lib/application.js:94`). Responses therefore carry `X-Powered-By: Express` and have no `X-Content-Type-Options`, `Strict-Transport-Security`, `Cache-Control: no-store` or `Content-Security-Policy`. The customer CSV contains personal data. It has no `Content-Disposition` and no `nosniff`, and customer names in it are set by tenant users.
- **Evidence**:
  ```ts
  // src/bootstrap.ts:3-7
  export function configureApp(app: INestApplication): INestApplication {
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    app.enableShutdownHooks();
    return app;
  }
  ```
- **Exploit**: None direct. The API serves JSON and has no browser frontend. The header tells scanners which framework to probe. Without `no-store`, a shared proxy or browser cache may keep invoice and customer responses.
- **Likelihood**: Low. This is hardening.
- **Remediation**: In `configureApp`, call `app.getHttpAdapter().getInstance().disable('x-powered-by')` and add `helmet()` with its API defaults. Add `@Header('Content-Disposition', 'attachment; filename="customers.csv"')` and `@Header('Cache-Control', 'no-store')` to the export route. Add an e2e assertion that `/health` has no `x-powered-by` header and has `x-content-type-options: nosniff`.
- **PR**: _pending_

### [LOW] Container base images are pinned by tag only

- **ID**: SEC-018
- **OWASP**: A05:2021 – Security Misconfiguration
- **CWE**: CWE-1357 (Reliance on Insufficiently Trustworthy Component); related: CWE-494
- **App**: api
- **Location**: `Dockerfile:1,10`, `docker-compose.yml:3,20`
- **Tenant isolation**: no
- **Description**: `node:22-alpine`, `postgres:17-alpine` and `redis:7-alpine` are mutable tags. A rebuild can pull a different image without any change in the repo, so builds cannot be reproduced and image changes skip review. The Dockerfile also has no `HEALTHCHECK`. Compose supplies one, but the image alone does not. The rest of the Dockerfile is sound: it uses a multi-stage build, a frozen lockfile, pruned dev dependencies, `USER node`, no secrets in `ARG` or `ENV`, and copies only named paths.
- **Evidence**:
  ```dockerfile
  # Dockerfile:1,10
  FROM node:22-alpine AS build
  FROM node:22-alpine
  ```
- **Exploit**: None direct. It needs an upstream tag to be compromised or to regress. Then the next build ships that image with no diff to review.
- **Likelihood**: Low.
- **Remediation**: Pin each image as `name:tag@sha256:<digest>` and let Dependabot or Renovate propose digest updates, which CI already does for actions. Optionally add `HEALTHCHECK CMD wget -qO- http://localhost:3000/health || exit 1` to the runtime stage.
- **PR**: _pending_

#### Checked, not reported

| Check | Result |
|---|---|
| CORS | Not enabled; Nest default is off. No `origin: true` or `*` |
| Body size limit | Nest's default Express body parser, 100 kB; no override |
| ORM `synchronize` | `false` (`src/app.module.ts:24`); schema from `db/init.sql` |
| Stack traces in error responses | None; Nest's `BaseExceptionFilter` returns the generic unknown-exception message for non-HTTP errors. No custom filter |
| Swagger / OpenAPI | Not installed |
| `.dockerignore` missing `.env*` | No impact: the Dockerfile copies named paths only (`Dockerfile:4,6,7`), and `.env` is gitignored |
| Source maps | `sourceMap: true` puts `.js.map` in the image, but only server-side; no route serves static files |
| Client bundles | No frontend |
| JWT secret in `.env.example` via compose | SEC-005 |
| Unauthenticated `/health` hitting Postgres and Redis | Covered by SEC-011 (throttling). Returns only `{ status: 'ok' }` |
| Database and Redis TLS | Noted under A02 |
| `NODE_ENV=production` | Set in `Dockerfile:12`, not read in `src/`, so no debug branch depends on it |
| Unpinned `gitleaks:latest` in `scripts/check-no-private.sh:30` | CI supply chain; left for A08 |

A05 COMPLETE: 4 findings (C: 0, H: 1, M: 1, L: 2).

## A06:2021 – Vulnerable and Outdated Components

### [LOW] Dev-only `minimatch@11.0.9` (via `@nestjs/cli`) carries 7 cache/DoS advisories

- **ID**: SEC-019
- **OWASP**: A06:2021 – Vulnerable and Outdated Components
- **CWE**: CWE-1395
- **App**: api
- **Location**: `pnpm-lock.yaml:2212-2225` (also `pnpm-lock.yaml:1420`, `pnpm-lock.yaml:3160`, `package.json` devDependencies `@nestjs/cli`)
- **Tenant isolation**: no
- **Description**: `pnpm audit` reports 0 critical, 0 high, 4 moderate and 3 low advisories. All 7 sit in one package: `minimatch@11.0.9`, plus its dependency `@isaacs/nonrecursive-glob-match`. The only path is `.>@nestjs/cli>minimatch`: GHSA-p9q2-3w37-w9wr, GHSA-69rp-mmxg-f33g (both packages), GHSA-x3pc-7mcg-p4r2, GHSA-3924-r96c-gp9w, GHSA-49wm-jrhm-7jr8 and GHSA-2mvf-44v5-7m6v. `@nestjs/cli` is a devDependency. The Dockerfile runs `pnpm prune --prod` before copying `node_modules` into the runtime image, so none of this code ships. Nothing in `src/` or `test/` imports `minimatch`. The CLI only matches fixed patterns from `nest-cli.json`, which defines no `assets` globs. So the vulnerable code runs only at build time, on input the repo controls.
- **Evidence**:
  ```yaml
  # pnpm-lock.yaml (snapshot of @nestjs/cli@12.0.15)
      '@nestjs/schematics': 12.0.17(chokidar@5.0.0)(prettier@3.10.2)(typescript@6.0.3)
      ...
      minimatch: 11.0.9
  ```
  ```dockerfile
  # Dockerfile:8,14
  RUN pnpm build && pnpm prune --prod
  COPY --from=build /app/node_modules ./node_modules
  ```
- **Exploit**: A tenant or an anonymous caller has no path to this code. To exploit it, an attacker would have to control glob patterns that are passed to `nest build` or `nest generate` on a developer machine or in CI. At worst that causes CPU or memory exhaustion of the build, with no data access.
- **Likelihood**: Low. The package is not reachable at runtime, and the patterns it matches are fixed in the repo.
- **Remediation**: Bump `@nestjs/cli` to a release that resolves `minimatch >=11.0.25`, and regenerate the lockfile. If no such release exists yet, add `"pnpm": { "overrides": { "minimatch@>=11.0.0 <11.0.25": "^11.0.25", "@isaacs/nonrecursive-glob-match@<1.1.11": "^1.1.11" } }` to `package.json`, run `pnpm install`, then check that `pnpm audit` is clean and `pnpm build` passes.
- **PR**: _pending_

#### A06 checks with no finding

- **Critical/High advisories**: none (`tooling/audit-api.json`).
- **One package manager and a committed lockfile**: yes. `packageManager: pnpm@11.8.0`, and `pnpm-lock.yaml` (lockfileVersion 9.0) is tracked. There is no `package-lock.json` or `yarn.lock`. The Dockerfile installs with `--frozen-lockfile` (`Dockerfile:5`).
- **Suspicious `postinstall` scripts**: none. `package.json` has no `preinstall`, `install`, `postinstall` or `prepare` script. No installed package under `node_modules/.pnpm` declares an install lifecycle script.
- **Base image currency**: `node:22-alpine` is still in LTS. The image is pinned by tag only, which is already covered by SEC-018.

A06 COMPLETE: 1 findings (C: 0, H: 0, M: 0, L: 1).

## A07:2021 – Identification and Authentication Failures

Evidence comes from reading `src/auth/`, `src/config.ts` and `db/` at commit `cbbd064`, and from the installed `typeorm@1.1.4` and `bcryptjs@3.0.3`. The bcrypt cost was measured locally with `bcryptjs` at cost 10, which is the cost of the seeded hashes. The stack was not running, and no request was sent to a live instance.

### [MEDIUM] Login response time shows which emails have an account

- **ID**: SEC-020
- **OWASP**: A07:2021 – Identification and Authentication Failures
- **CWE**: CWE-208 (Observable Timing Discrepancy); related: CWE-204
- **App**: api
- **Location**: `src/auth/auth.controller.ts:29-32`
- **Tenant isolation**: no (user emails are global across tenants, `db/init.sql:9`)
- **Description**: The error message is the same in both cases, but the `||` short-circuits. When the email is unknown, `bcrypt.compare` never runs and the 401 comes back after one indexed lookup. When the email exists, the 401 comes back only after a cost-10 bcrypt compare, which took about 65 ms per call in a local measurement. That gap is far larger than network jitter, so an anonymous caller can tell registered emails from unregistered ones.
- **Evidence**:
  ```ts
  // src/auth/auth.controller.ts:29-31
  const user = await this.users.findOne({ where: { email: dto.email.toLowerCase() } });
  if (!user || !(await bcrypt.compare(dto.password, user.passwordHash))) {
    throw new UnauthorizedException('Invalid email or password');
  }
  ```
- **Exploit**:
  1. Without a token, an attacker sends `POST /auth/login` with a list of candidate emails, for example staff addresses of a target tenant's company, and any 8-character password.
  2. Responses in about 1 ms are unknown emails. Responses that take 60 ms or more are accounts.
  3. The attacker then aims password guessing or credential stuffing only at confirmed accounts. Nothing throttles that (SEC-011). A correct guess gives a full session for that user's tenant.
- **Likelihood**: Medium. It needs no account and only a script. On its own it leaks only which emails are registered. It matters because it makes the unthrottled guessing in SEC-011 efficient.
- **Remediation**: Always run one bcrypt compare. Hash a fixed dummy password once at module load with the same cost as stored hashes. When the user is missing, compare against that hash and throw the same `UnauthorizedException`:
  ```ts
  const DUMMY_HASH = bcrypt.hashSync('timing-equaliser-not-a-password', 10);
  const ok = await bcrypt.compare(dto.password, user?.passwordHash ?? DUMMY_HASH);
  if (!user || !ok) throw new UnauthorizedException('Invalid email or password');
  ```
  Add an e2e test that checks the median 401 latency for an unknown email is within a small margin of the latency for a known email with a wrong password.
- **PR**: _pending_

### [LOW] Access tokens cannot be revoked and are not checked against the user row

- **ID**: SEC-021
- **OWASP**: A07:2021 – Identification and Authentication Failures
- **CWE**: CWE-613 (Insufficient Session Expiration)
- **App**: api
- **Location**: `src/auth/jwt-auth.guard.ts:15-18`; `src/config.ts:32`; `src/auth/auth.module.ts:17`
- **Tenant isolation**: yes
- **Description**: The guard trusts `sub`, `org` and `role` from any valid signature until `exp`. It never loads the user. There is no logout, refresh or revocation route, and no per-user token version. So if a user is deleted, moved to another organization or changed from `owner` to `member`, the tokens they already hold keep the old tenant and role until they expire. `JWT_EXPIRES_IN_SECONDS` is only checked to be a positive integer, so a deployment can set a lifetime of days or years. The example file sets 3600, which meets the one-hour guideline.
- **Evidence**:
  ```ts
  // src/auth/jwt-auth.guard.ts:16-17
  const payload = await this.jwt.verifyAsync<JwtPayload>(header.slice('Bearer '.length));
  request.user = { userId: payload.sub, organizationId: payload.org, role: payload.role };
  ```
  ```ts
  // src/config.ts:32
  jwtExpiresInSeconds: positiveInt('JWT_EXPIRES_IN_SECONDS'),
  ```
- **Exploit**: A user of tenant A is offboarded, either by deleting their `users` row or moving it to another organization. Until their token expires, they can still list and create tenant A's customers and invoices and record payments. With the example setting that lasts up to an hour. If the lifetime is set longer, it lasts that long. A stolen token can't be cut off either, except by rotating `JWT_SECRET`, which logs out every tenant.
- **Likelihood**: Low. The app has no user-management, password-change or logout routes today, so the gap opens only through direct database changes or a leaked token. The default lifetime limits the window to an hour.
- **Remediation**: In `JwtAuthGuard`, after `verifyAsync`, load the user by `payload.sub` with an indexed primary-key lookup. Reject the token when the row is missing or its `organizationId` or `role` differs from the claims. Build `request.user` from the row, not from the claims. In `loadConfig`, reject `JWT_EXPIRES_IN_SECONDS` greater than 3600. Add e2e tests: a token whose user was deleted returns 401, and a token whose user moved to another org returns 401.
- **PR**: _pending_

#### Checked, not reported

| Check | Result |
|---|---|
| Login rate limiting and per-account lockout | Missing. This is covered by SEC-011, whose remediation adds a per-email limit on `POST /auth/login`. It is not reported again here. |
| Enumeration by message or status | None. Unknown email and wrong password both return 401 `Invalid email or password` (`auth.controller.ts:31`). Timing is SEC-020. |
| Token lifetime | The default `3600` (`.env.example:5`) is within one hour. The missing upper bound is part of SEC-021. |
| Token forgery | Covered by the A02 findings: committed secret SEC-005, no minimum secret length SEC-006, algorithm not pinned SEC-007. |
| Token with a missing `org` claim | This cannot happen through `/auth/login`, because `users.organization_id` is NOT NULL. A forged token without `org` would fail closed. `typeorm@1.1.4` defaults `invalidWhereValuesBehavior` to `throw` for `undefined`, so the filter is not silently dropped. In the raw SQL, `$1` becomes `NULL` and matches no rows. Forging a token already needs the secret (SEC-005). |
| Bearer header parsing | Strict `Bearer ` prefix. Verification errors become a generic 401 (`jwt-auth.guard.ts:12-21`). |
| Email case | Login lowercases the input. The seeded emails are lowercase, and no route creates users. |
| Password reset, OTP, MFA, registration, refresh tokens | None exist, so there is nothing to check for single use, expiry or constant-time compare. |
| `role` claim not enforced anywhere | This is an authorization gap (A01), not an authentication gap. No route is restricted to `owner`, so no exploit exists today. |

A07 COMPLETE: 2 findings (C: 0, H: 0, M: 1, L: 1).

## A08:2021 – Software and Data Integrity Failures

Evidence comes from reading `.github/workflows/ci.yml`, `scripts/`, `Dockerfile`, `package.json`, `src/bootstrap.ts` and `src/` at commit `cbbd064`. Nothing was run against CI or a live instance.

### [LOW] Leak gate runs the mutable `zricethezav/gitleaks:latest` image with the working tree mounted

- **ID**: SEC-022
- **OWASP**: A08:2021 – Software and Data Integrity Failures
- **CWE**: CWE-494 (Download of Code Without Integrity Check); related: CWE-829
- **App**: api
- **Location**: `scripts/check-no-private.sh:26-40`; called from `.github/workflows/ci.yml:42-56` and the pre-push hook written by `scripts/install-hooks.sh:3-4`
- **Tenant isolation**: no
- **Description**: When no `gitleaks` binary is on `PATH`, the leak gate pulls `zricethezav/gitleaks:latest` and runs it with the current directory mounted. The tag is mutable, so whatever image it points to at pull time runs with no digest check. GitHub's `ubuntu-latest` image ships Docker but not gitleaks, so the `leak-gate` job always takes this path. The checkout step keeps its default `persist-credentials: true`, so the job's `GITHUB_TOKEN` (`contents: read`) sits in the mounted `.git/config`. On a developer machine the pre-push hook mounts the working tree, which includes the gitignored `.env` with the real `JWT_SECRET` (see SEC-005). Separately, both gitleaks calls pass `--config scripts/gitleaks.toml`, and that file is not in the repo. gitleaks therefore exits with an error, so the gate can never print `clean` and gives no real signal.
- **Evidence**:
  ```bash
  # scripts/check-no-private.sh:29-30,37
  elif command -v docker > /dev/null; then
    docker run --rm -v "$PWD:/repo" -w /repo zricethezav/gitleaks:latest "$@"
  ...
  run_gitleaks git --staged --config scripts/gitleaks.toml --redact --no-banner . || status=1
  ```
  ```yaml
  # .github/workflows/ci.yml:45-47
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          fetch-depth: 0
  ```
- **Exploit**: No tenant impact. The attack needs the upstream `latest` tag to be compromised or hijacked. After that, the next CI run or `git push` runs the attacker's image with network access and the repo mounted. It can read the read-only `GITHUB_TOKEN` in CI, and on a developer laptop it can read `.env`. With `JWT_SECRET`, an attacker can sign a token for any `org` and read any tenant's data, but only in the environment that `.env` configures.
- **Likelihood**: Low. This needs an upstream supply-chain compromise. Nothing in the repo lets an outsider trigger it.
- **Remediation**: Pin the image as `zricethezav/gitleaks:v<X.Y.Z>@sha256:<digest>`, or install a pinned release binary in CI and check its published checksum. Let Dependabot track the digest, as it already does for the actions. Add `persist-credentials: false` to the `leak-gate` checkout. Commit `scripts/gitleaks.toml` (for example `[extend]\nuseDefault = true` plus an allowlist for the test fixtures), or drop `--config` so the gate can pass.
- **PR**: _pending_

#### Checked, not reported

| Check | Result |
|---|---|
| Actions pinned by SHA | All three actions are pinned to full commit SHAs (`ci.yml:15-17,29-31,45`) |
| Workflow `permissions` | Top-level `contents: read`; no job widens it |
| `pull_request_target` / untrusted checkout with secrets | Not used. `LEAK_DENYLIST` is only reachable on `push` and same-repo PRs, because GitHub withholds secrets from fork PRs |
| Frozen lockfile | `pnpm install --frozen-lockfile` in CI (`ci.yml:21,35`) and in the Dockerfile (`Dockerfile:5`). The lockfile has 390 `integrity:` hashes |
| `packageManager` without hash | `pnpm@11.8.0` has no `+sha512` suffix. Corepack checks npm registry signatures by default, so this is hardening only. Adding the hash is optional |
| Webhook raw-body verification | No webhook receivers (SURFACE_MAP) |
| `eval`, `new Function`, dynamic `require`/`import` | None in `src/` or `test/` |
| Mass assignment / unsafe deserialization | Global `ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true })` (`src/bootstrap.ts:4`). Entities are built from named DTO fields. The one `JSON.parse` of stored data is the Redis report cache (`src/reports/reports.controller.ts:42`). Anyone who can write to Redis can forge it, which SEC-015 step 3 already covers, and its tenant mix-up is SEC-001 |
| Container base images by tag | SEC-018 |

A08 COMPLETE: 1 findings (C: 0, H: 0, M: 0, L: 1).

### [MEDIUM] No security event or audit logging, so brute force, cross-tenant probing and bulk exports leave no trace

- **ID**: SEC-023
- **OWASP**: A09:2021 – Security Logging and Monitoring Failures
- **CWE**: CWE-778
- **App**: api
- **Location**: `src/auth/auth.controller.ts:28-34`
  - `src/auth/jwt-auth.guard.ts:12-21` (rejected or forged tokens)
  - `src/customers/customers.controller.ts:35-37`, `src/invoices/invoices.service.ts:87-89,99-101`, `src/payments/payments.controller.ts:27-32` (404 on another tenant's id)
  - `src/exports/exports.controller.ts:17-20` (bulk customer personal-data export)
  - `src/payments/payments.controller.ts:24`, `src/invoices/invoices.service.ts:98` (money-moving state changes)
  - `src/bootstrap.ts:3-7`, `src/main.ts:8` (no logger, interceptor or exception filter)
- **Tenant isolation**: yes
- **Description**: The API has no application logging. Nothing in `src/` uses `Logger`, `console` or a logging library, and there is no global interceptor, exception filter or middleware. Login successes and failures, rejected JWTs and tenant-scoped 404s are thrown as `HttpException`s, and Nest's default logger does not record those. The CSV export and payment recording are not audited either. Nothing sensitive is logged (no token, password or body logging exists), so the checklist's redaction item passes by default. Any logging added later must redact `Authorization`.
- **Evidence**:
  ```ts
  // src/auth/auth.controller.ts:29-31
  const user = await this.users.findOne({ where: { email: dto.email.toLowerCase() } });
  if (!user || !(await bcrypt.compare(dto.password, user.passwordHash))) {
    throw new UnauthorizedException('Invalid email or password');
  }

  // src/auth/jwt-auth.guard.ts:19-21
  } catch {
    throw new UnauthorizedException();
  }

  // src/customers/customers.controller.ts:35-37
  const customer = await this.customers.findOne({ where: { id, organizationId: user.organizationId } });
  if (!customer) {
    throw new NotFoundException();

  // src/bootstrap.ts:4-6
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  app.enableShutdownHooks();
  return app;
  ```
- **Exploit**: A user of tenant A enumerates ids against `GET /customers/:id`, `POST /invoices/:id/issue` and `POST /payments`, hunting for tenant B's records. Every miss is a silent 404. An anonymous caller password-sprays `POST /auth/login` (no rate limit, SEC-011) or pulls tenant B's customer list from `GET /exports/customers.csv?organizationId=<B>` (SEC-002). None of this is recorded, so nobody can detect the attack while it runs. Afterwards, tenant B cannot be told whose data was read, when, or by which account. The gap itself exposes no data. It removes detection and forensics for the higher findings.
- **Likelihood**: Medium. An attacker needs nothing to benefit from the gap, and it applies to every other finding in this file. It only matters once one of those is exploited.
- **Remediation**: Add a `SecurityEventLogger` service built on Nest's `Logger`, writing structured JSON. Emit events for `auth.login.success`/`auth.login.failure` (email hash, IP, never the password), `auth.token.rejected` (reason, IP, never the token), `tenant.not_found` (user id, org id, route, requested id) at each tenant-scoped `NotFoundException`, `export.customers` (org id, row count, caller) and `payment.recorded`/`invoice.issued` (user, org, invoice id, amount). Also add a global exception filter that logs 401/403/404 with `request.user` when it is set, and drops the `Authorization` and `Cookie` headers.
- **PR**: _pending_

A09 COMPLETE: 1 findings (C: 0, H: 0, M: 1, L: 0).

## A10:2021 – Server-Side Request Forgery

No findings. The app makes no server-side request to any URL that a user or tenant supplies:

- No HTTP client is a runtime dependency (`package.json` lists no axios, got, undici, node-fetch or `@nestjs/axios`). `src/` has no `fetch(`, `http.request`, `https.request` or `HttpService`.
- The only outbound connections are Postgres (`src/app.module.ts:22`) and Redis (`src/redis/redis.module.ts:13`). Their targets come from the `DATABASE_URL` and `REDIS_URL` environment variables (`src/config.ts:29-30`), never from a request.
- `src/health/health.controller.ts` runs `SELECT 1` and a Redis `PING` against those fixed connections. `src/payments` stores payment records and calls no payment provider. There are no webhook receivers, URL-valued DTO fields, or image, logo or file fetches (this matches `SURFACE_MAP.md:242-243`).
- Semgrep reported 0 results, so it raised no SSRF lead either.

If outbound calls are added later (payment provider webhooks, logo URLs, export destinations), apply the checklist: resolve DNS, reject private, loopback and link-local ranges for IPv4 and IPv6, connect to the IP you checked, and cap redirects, time and response size.

A10 COMPLETE: 0 findings (C: 0, H: 0, M: 0, L: 0).
