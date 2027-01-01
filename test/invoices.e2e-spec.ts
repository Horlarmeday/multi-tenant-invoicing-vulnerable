import { beforeAll, describe, expect, it } from 'vitest';
import { ALICE, BOLA, INVOICE_A, INVOICE_B, api, login } from './support/http.js';

interface InvoiceView {
  id: string;
  number: string;
}

describe('invoice read tenant isolation', () => {
  let alice: string;
  let bola: string;

  beforeAll(async () => {
    alice = await login(ALICE);
    bola = await login(BOLA);
  });

  it('returns the caller tenant invoice by id', async () => {
    const response = await api<InvoiceView>('GET', `/invoices/${INVOICE_A}`, { token: alice });
    expect(response.status).toBe(200);
    expect(response.body.id).toBe(INVOICE_A);
  });

  it('returns 404 for another tenant invoice by id', async () => {
    expect((await api('GET', `/invoices/${INVOICE_B}`, { token: alice })).status).toBe(404);
    expect((await api('GET', `/invoices/${INVOICE_A}`, { token: bola })).status).toBe(404);
  });
});
