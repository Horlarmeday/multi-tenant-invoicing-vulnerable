# Tenant-scope candidates

Keys: `organizationId`, `organization_id` · files scanned: 29 · global guard: no

15 candidate(s) need review; 10 look scoped or informational.
These are leads, not findings: each must be confirmed or dismissed by reading the code.

| Risk | Kind | Location | Snippet |
|---|---|---|---|
| review-first | unguarded-route | `src/auth/auth.controller.ts:26` | `@Post('login') @HttpCode(200)` |
| review-first | orm-call | `src/auth/auth.controller.ts:29` | `.findOne({ where: { email: dto.email.toLowerCase() } })` |
| review-first | tenant-from-request | `src/customers/customers.controller.ts:48` | `organizationId: dto.organizationId ?? user.organizationId,` |
| review-first | unguarded-route | `src/exports/exports.controller.ts:15` | `@Get('customers.csv') @Header('Content-Type', 'text/csv; charset=utf-8')` |
| review-first | unguarded-route | `src/health/health.controller.ts:14` | `@Get()` |
| review-first | raw-sql | `src/health/health.controller.ts:16` | `.query('SELECT 1')` |
| review-first | raw-sql-interpolation | `src/invoices/invoices.service.ts:50` | `.query( 'SELECT id, organization_id, number, status FROM invoices WHERE organization_id = $1 AND number ILIKE '%${term}%' ORDER BY number', [organizationId], )` |
| review-first | orm-call | `src/invoices/invoices.service.ts:57` | `.findOne({ where: { id } })` |
| review-first | orm-call | `src/invoices/invoices.service.ts:106` | `.count({ where: { invoiceId: invoice.id } })` |
| review-first | orm-call | `src/invoices/invoices.service.ts:116` | `.find({ where: { invoiceId: invoice.id } })` |
| review-first | orm-call | `src/payments/payments.controller.ts:37` | `.find(InvoiceLine, { where: { invoiceId: invoice.id } })` |
| review-first | orm-call | `src/payments/payments.controller.ts:39` | `.find(Payment, { where: { invoiceId: invoice.id } })` |
| review-first | orm-call | `src/payments/payments.controller.ts:53` | `.update(Invoice, { id: invoice.id }, { status: 'paid' })` |
| review-first | cache-key | `src/reports/reports.controller.ts:40` | `redis.get(cacheKey) key='report:revenue:${query.year}'` |
| review-first | cache-key | `src/reports/reports.controller.ts:57` | `redis.set(cacheKey, JSON.stringify(report), 'EX', this.config.reportCacheTtlSeconds) key='report:revenue:${query.year}'` |
| scoped | orm-call | `src/customers/customers.controller.ts:30` | `.find({ where: { organizationId: user.organizationId }, order: { name: 'ASC' } })` |
| scoped | orm-call | `src/customers/customers.controller.ts:35` | `.findOne({ where: { id, organizationId: user.organizationId } })` |
| scoped | orm-call | `src/exports/exports.controller.ts:18` | `.find({ where: { organizationId }, order: { name: 'ASC' } })` |
| scoped | orm-call | `src/invoices/invoices.service.ts:46` | `.find({ where: { organizationId }, order: { createdAt: 'DESC' } })` |
| scoped | orm-call | `src/invoices/invoices.service.ts:65` | `.findOne({ where: { id: input.customerId, organizationId } })` |
| scoped | orm-call | `src/invoices/invoices.service.ts:69` | `.findOne({ where: { organizationId, number: input.number } })` |
| scoped | orm-call | `src/invoices/invoices.service.ts:87` | `.findOne({ where: { id: invoiceId, organizationId } })` |
| scoped | orm-call | `src/invoices/invoices.service.ts:99` | `.findOne({ where: { id: invoiceId, organizationId } })` |
| scoped | orm-call | `src/payments/payments.controller.ts:27` | `.findOne(Invoice, { where: { id: dto.invoiceId, organizationId: user.organizationId }, lock: { mode: 'pessimistic_write' }, })` |
| scoped | raw-sql | `src/reports/reports.controller.ts:44` | `.query( 'SELECT i.currency, SUM(p.amount_minor) AS total_minor, COUNT(*) AS payment_count FROM payments p JOIN invoices i ON i.id = p.invoice_id WHERE p.organization_id = $1 AND EXTRACT(YEAR FROM p.r…` |
