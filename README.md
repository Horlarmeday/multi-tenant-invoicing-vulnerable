# multi-tenant-invoicing-vulnerable

> **Deliberately vulnerable. Do not deploy, and do not reuse its secrets.**

A small multi-tenant invoicing API (NestJS, PostgreSQL, Redis) with a handful of security bugs
planted in otherwise correctly tenant-scoped code. It exists as a target for
[claude-security-audit](https://github.com/Horlarmeday/claude-security-audit), a Claude Code
plugin that audits multi-tenant NestJS/React monorepos, so the audit can be scored against a known
answer key.

Most of the planted bugs break **tenant isolation**: one organization reading or writing another's
data. That's the highest-impact failure in a multi-tenant system, and the easiest to miss in review,
because each query looks fine on its own.

## What's in it

- Two seeded tenants, **Acme Studio** and **Baobab Logistics**, each with an owner, a customer, a
  paid invoice and a payment.
- JWT auth carrying the user's `organizationId`; every tenant table has an `organization_id`.
- Money as integer minor units (`bigint`), never floats.
- `PLANTED.md`: the answer key (**spoilers**).
- `exploits/`: one test per planted bug that passes while the bug is present.
- `test/`: a smoke suite of happy paths and the tenant checks that *are* correct.

## Run it

```bash
docker compose up -d --build
curl localhost:3000/health
```

Seeded logins (password `demo-password`): `alice@acme.test` (Acme), `bola@baobab.test` (Baobab).

Host ports default to API `3000`, Postgres `54329` and Redis `56389`; override them with
`API_HOST_PORT`, `POSTGRES_HOST_PORT` and `REDIS_HOST_PORT`.

## Endpoints

| Method | Route | Auth |
|---|---|---|
| POST | `/auth/login` | none |
| GET | `/health` | none |
| GET / POST | `/customers` | bearer |
| GET | `/customers/:id` | bearer |
| GET / POST | `/invoices` | bearer |
| GET | `/invoices/search?q=` | bearer |
| GET | `/invoices/:id` | bearer |
| POST | `/invoices/:id/lines` | bearer |
| POST | `/invoices/:id/issue` | bearer |
| POST | `/payments` | bearer |
| GET | `/reports/revenue?year=` | bearer |
| GET | `/exports/customers.csv?organizationId=` | see `PLANTED.md` |

## Tests

```bash
pnpm install
pnpm test            # smoke suite against the running stack
pnpm test:exploits   # every planted bug must still be exploitable
```

Both suites are black-box: they call the running API over HTTP (`API_BASE_URL`, default
`http://localhost:3000`). The exploit suite was also run against a patched copy of the app, where
all six exploits fail and the smoke suite still passes, so each exploit tests exactly its own bug.

CI runs both suites. A pull request that fixes a planted bug is *expected* to turn its exploit
test red: that's the evidence the fix works.

## Auditing it fairly

An audit agent that can read `PLANTED.md` or `exploits/` isn't auditing anything. Run audits on a
copy with both removed:

```bash
git clone --depth 1 https://github.com/Horlarmeday/multi-tenant-invoicing-vulnerable audit-target
rm -rf audit-target/PLANTED.md audit-target/exploits
```

## Leak gate

`scripts/check-no-private.sh` runs before every push (`scripts/install-hooks.sh`) and in CI. It
checks tracked files and the full history against a denylist kept **outside** the repository
(`LEAK_DENYLIST_FILE`), then runs gitleaks. The only allowlisted secret is the planted one in
`.env.example`.

## License

MIT
