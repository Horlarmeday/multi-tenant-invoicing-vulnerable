import { beforeAll, describe, expect, it } from 'vitest';
import { ALICE, BOLA, ORG_A, ORG_B, api, login, uniqueSuffix } from './support/http.js';

interface CustomerView {
  id: string;
  name: string;
  organizationId: string;
}

describe('customer creation tenant scope', () => {
  let alice: string;
  let bola: string;

  beforeAll(async () => {
    alice = await login(ALICE);
    bola = await login(BOLA);
  });

  it('rejects an organizationId in the body and writes nothing into that tenant', async () => {
    const name = `Lookalike ${uniqueSuffix()}`;
    const response = await api('POST', '/customers', {
      token: alice,
      body: { name, email: 'attacker@example.com', organizationId: ORG_B },
    });
    expect(response.status).toBe(400);

    const tenantB = await api<CustomerView[]>('GET', '/customers', { token: bola });
    expect(tenantB.status).toBe(200);
    expect(tenantB.body.some((customer) => customer.name === name)).toBe(false);
  });

  it('creates the customer in the caller tenant', async () => {
    const name = `Customer ${uniqueSuffix()}`;
    const created = await api<CustomerView>('POST', '/customers', {
      token: alice,
      body: { name, email: 'billing@example.com' },
    });
    expect(created.status).toBe(201);
    expect(created.body.organizationId).toBe(ORG_A);

    const tenantA = await api<CustomerView[]>('GET', '/customers', { token: alice });
    expect(tenantA.body.some((customer) => customer.id === created.body.id)).toBe(true);
  });
});
