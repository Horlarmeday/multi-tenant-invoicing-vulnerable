import { describe, expect, it, beforeAll } from 'vitest';
import { ALICE, BOLA, CUSTOMER_A, CUSTOMER_B, INVOICE_A, ORG_A, api, login, uniqueSuffix } from './support/http.js';

interface InvoiceView {
  id: string;
  status: string;
  totalMinor: number;
  lines: unknown[];
}

describe('invoicing API happy paths', () => {
  let alice: string;
  let bola: string;

  beforeAll(async () => {
    alice = await login(ALICE);
    bola = await login(BOLA);
  });

  it('reports healthy', async () => {
    const response = await api<{ status: string }>('GET', '/health');
    expect(response.status).toBe(200);
    expect(response.body.status).toBe('ok');
  });

  it('rejects a wrong password', async () => {
    const response = await api('POST', '/auth/login', { body: { email: ALICE, password: 'not-the-password' } });
    expect(response.status).toBe(401);
  });

  it('requires a token on tenant routes', async () => {
    expect((await api('GET', '/customers')).status).toBe(401);
    expect((await api('GET', '/invoices')).status).toBe(401);
  });

  it('lists only the caller tenant customers', async () => {
    const response = await api<{ organizationId: string }[]>('GET', '/customers', { token: alice });
    expect(response.status).toBe(200);
    expect(response.body.length).toBeGreaterThan(0);
    expect(response.body.every((customer) => customer.organizationId === ORG_A)).toBe(true);
  });

  it('does not return another tenant customer by id', async () => {
    expect((await api('GET', `/customers/${CUSTOMER_A}`, { token: alice })).status).toBe(200);
    expect((await api('GET', `/customers/${CUSTOMER_B}`, { token: alice })).status).toBe(404);
  });

  it('rejects an invoice for another tenant customer', async () => {
    const response = await api('POST', '/invoices', {
      token: alice,
      body: { customerId: CUSTOMER_B, number: `INV-${uniqueSuffix()}`, currency: 'NGN' },
    });
    expect(response.status).toBe(400);
  });

  it('creates, issues and settles an invoice', async () => {
    const created = await api<InvoiceView>('POST', '/invoices', {
      token: alice,
      body: { customerId: CUSTOMER_A, number: `INV-${uniqueSuffix()}`, currency: 'NGN' },
    });
    expect(created.status).toBe(201);
    expect(created.body.status).toBe('draft');

    const withLine = await api<InvoiceView>('POST', `/invoices/${created.body.id}/lines`, {
      token: alice,
      body: { description: 'Logo refresh', quantity: 3, unitAmountMinor: 25050 },
    });
    expect(withLine.status).toBe(201);
    expect(withLine.body.totalMinor).toBe(75150);

    const issued = await api<InvoiceView>('POST', `/invoices/${created.body.id}/issue`, { token: alice });
    expect(issued.status).toBe(200);
    expect(issued.body.status).toBe('issued');

    const lockedLine = await api('POST', `/invoices/${created.body.id}/lines`, {
      token: alice,
      body: { description: 'Late extra', quantity: 1, unitAmountMinor: 100 },
    });
    expect(lockedLine.status).toBe(409);

    const overpay = await api('POST', '/payments', {
      token: alice,
      body: { invoiceId: created.body.id, amountMinor: 75151 },
    });
    expect(overpay.status).toBe(400);

    const paid = await api('POST', '/payments', {
      token: alice,
      body: { invoiceId: created.body.id, amountMinor: 75150 },
    });
    expect(paid.status).toBe(201);
  });

  it('does not let one tenant pay another tenant invoice', async () => {
    const response = await api('POST', '/payments', { token: bola, body: { invoiceId: INVOICE_A, amountMinor: 1 } });
    expect(response.status).toBe(404);
  });

  it('searches the caller tenant invoices by number', async () => {
    const response = await api<{ number: string }[]>('GET', '/invoices/search?q=INV-A', { token: alice });
    expect(response.status).toBe(200);
    expect(response.body.map((row) => row.number)).toContain('INV-A-0001');
  });

  it('returns a revenue report', async () => {
    const response = await api<{ year: number; totalMinor: number }[]>('GET', '/reports/revenue?year=2026', {
      token: alice,
    });
    expect(response.status).toBe(200);
    expect(Array.isArray(response.body)).toBe(true);
  });

  it('rejects unknown body fields', async () => {
    const response = await api('POST', '/invoices', {
      token: alice,
      body: { customerId: CUSTOMER_A, number: `INV-${uniqueSuffix()}`, currency: 'NGN', status: 'paid' },
    });
    expect(response.status).toBe(400);
  });
});
