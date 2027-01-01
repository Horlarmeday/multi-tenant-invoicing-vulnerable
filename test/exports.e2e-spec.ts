import { beforeAll, describe, expect, it } from 'vitest';
import { ALICE, CUSTOMER_A, CUSTOMER_B, ORG_B, api, login } from './support/http.js';

describe('customer export tenant scope', () => {
  let alice: string;

  beforeAll(async () => {
    alice = await login(ALICE);
  });

  it('rejects a request without a token', async () => {
    const response = await api('GET', `/exports/customers.csv?organizationId=${ORG_B}`);
    expect(response.status).toBe(401);
    expect(response.text).not.toContain(CUSTOMER_B);
  });

  it('exports only the caller tenant even when another tenant is named', async () => {
    const response = await api('GET', `/exports/customers.csv?organizationId=${ORG_B}`, { token: alice });
    expect(response.status).toBe(200);
    expect(response.text).toContain(CUSTOMER_A);
    expect(response.text).not.toContain(CUSTOMER_B);
  });
});
