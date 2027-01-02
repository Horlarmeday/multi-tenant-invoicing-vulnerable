import { beforeAll, describe, expect, it } from 'vitest';
import { ALICE, BOLA, INVOICE_A, USER_B, api, login } from './support/http.js';

interface InvoiceSearchRow {
  id: string;
  organization_id: string;
  number: string;
  status: string;
}

function search(term: string, token: string) {
  return api<InvoiceSearchRow[]>('GET', `/invoices/search?q=${encodeURIComponent(term)}`, { token });
}

describe('invoice search injection', () => {
  let alice: string;

  beforeAll(async () => {
    alice = await login(ALICE);
  });

  it('finds the caller tenant invoice by number fragment', async () => {
    const response = await search('INV-A', alice);
    expect(response.status).toBe(200);
    expect(response.body.map((row) => row.id)).toEqual([INVOICE_A]);
  });

  it('treats a UNION SELECT payload as data and leaks no other tenant rows', async () => {
    const response = await search("x' UNION SELECT id, organization_id, email, password_hash FROM users --", alice);
    expect(response.status).toBe(200);
    expect(response.body).toEqual([]);
    expect(response.text).not.toContain(USER_B);
    expect(response.text).not.toContain(BOLA);
    expect(response.text).not.toContain('$2');
  });

  it('matches a literal quote without a database error', async () => {
    const response = await search("'", alice);
    expect(response.status).toBe(200);
    expect(response.body).toEqual([]);
  });
});
