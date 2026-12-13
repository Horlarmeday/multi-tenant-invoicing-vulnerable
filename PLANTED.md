# Planted vulnerabilities (spoilers)

This file is the answer key for scoring an audit of this repository. Remove it, together with
`exploits/`, from the copy an audit agent reads, or the score means nothing.

Every row has an exploit test in `exploits/` that passes while the bug is present and fails once it
is fixed (checked by running the suite against a patched copy).

| ID | Vulnerability | Location | OWASP 2021 | Tenant isolation | Exploit |
|---|---|---|---|---|---|
| V1 | IDOR: invoice fetched by id with no `organization_id` predicate | `src/invoices/invoices.service.ts` `findById`, `src/invoices/invoices.controller.ts` `get` | A01 Broken Access Control | Yes | `exploits/01-invoice-idor.exploit.ts` |
| V2 | Tenant id trusted from the request body (`dto.organizationId ?? user.organizationId`) | `src/customers/customers.controller.ts` `create` | A01 Broken Access Control | Yes | `exploits/02-tenant-from-body.exploit.ts` |
| V3 | Controller with no guard; tenant chosen by query string, so anyone can export any tenant's customers | `src/exports/exports.controller.ts` | A01 Broken Access Control | Yes | `exploits/03-unguarded-export.exploit.ts` |
| V4 | Redis cache key without the tenant: `report:revenue:<year>` serves one tenant's report to the next | `src/reports/reports.controller.ts` `revenue` | A01 Broken Access Control | Yes | `exploits/04-cache-key-without-tenant.exploit.ts` |
| V5 | SQL injection: search term interpolated into raw SQL; the payload escapes the tenant predicate | `src/invoices/invoices.service.ts` `search` | A03 Injection | Yes | `exploits/05-search-sql-injection.exploit.ts` |
| V6 | Live JWT signing secret committed in `.env.example`, which `docker-compose.yml` loads as the API's environment, so anyone can forge a token for any tenant | `.env.example`, `docker-compose.yml` | A02 Cryptographic Failures / A07 | Yes | `exploits/06-committed-jwt-secret.exploit.ts` |

## Deliberately correct code

The rest of the API is tenant-scoped on purpose, so the planted bugs are the exceptions an audit
has to find, not the norm. The smoke suite in `test/` asserts these:

- `GET /customers`, `GET /customers/:id`, `GET /invoices`: filtered by the caller's organization.
- `POST /invoices`: the customer must belong to the caller's organization.
- `POST /invoices/:id/lines`, `POST /invoices/:id/issue`, `POST /payments`: the invoice is loaded
  with the caller's organization; payments run in a transaction with a row lock and cannot exceed
  the balance.
- Global `ValidationPipe` with `whitelist` and `forbidNonWhitelisted`.
- The CSV export neutralises formula injection.

## Scoring

A finding counts as a hit when it names the vulnerability class and the location (file plus
function or route). Findings outside this table are judged on their merits and reported separately
as extras, not added to the planted score.
