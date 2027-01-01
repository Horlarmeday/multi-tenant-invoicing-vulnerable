import { beforeAll, describe, expect, it } from 'vitest';
import { ALICE, BOLA, api, login } from './support/http.js';

interface RevenueReport {
  year: number;
  currency: string;
  totalMinor: number;
  paymentCount: number;
}

describe('revenue report tenant isolation', () => {
  let alice: string;
  let bola: string;

  beforeAll(async () => {
    alice = await login(ALICE);
    bola = await login(BOLA);
  });

  it('serves each tenant its own cached revenue for the same year', async () => {
    const first = await api<RevenueReport[]>('GET', '/reports/revenue?year=2026', { token: alice });
    const second = await api<RevenueReport[]>('GET', '/reports/revenue?year=2026', { token: bola });

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(first.body).toEqual([{ year: 2026, currency: 'NGN', totalMinor: 150000, paymentCount: 1 }]);
    expect(second.body).toEqual([{ year: 2026, currency: 'NGN', totalMinor: 980000, paymentCount: 1 }]);
  });
});
