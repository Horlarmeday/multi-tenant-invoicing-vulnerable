export const ORG_A = '11111111-1111-4111-8111-111111111111';
export const ORG_B = '22222222-2222-4222-8222-222222222222';
export const CUSTOMER_A = 'a0000000-0000-4000-8000-000000000001';
export const CUSTOMER_B = 'b0000000-0000-4000-8000-000000000001';
export const INVOICE_A = 'a1000000-0000-4000-8000-000000000001';
export const INVOICE_B = 'b1000000-0000-4000-8000-000000000001';
export const USER_B = '2b2b2b2b-0000-4000-8000-000000000001';
export const ALICE = 'alice@acme.test';
export const BOLA = 'bola@baobab.test';
export const DEMO_PASSWORD = 'demo-password';

export function baseUrl(): string {
  const value = process.env.API_BASE_URL;
  if (!value) {
    throw new Error('API_BASE_URL is not set');
  }
  return value;
}

export interface ApiResponse<T> {
  status: number;
  body: T;
  text: string;
}

export async function api<T = unknown>(
  method: string,
  path: string,
  options: { token?: string; body?: unknown } = {},
): Promise<ApiResponse<T>> {
  const headers: Record<string, string> = {};
  if (options.token) {
    headers.authorization = `Bearer ${options.token}`;
  }
  if (options.body !== undefined) {
    headers['content-type'] = 'application/json';
  }
  const response = await fetch(`${baseUrl()}${path}`, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const text = await response.text();
  const isJson = response.headers.get('content-type')?.includes('application/json') ?? false;
  return { status: response.status, body: (isJson ? JSON.parse(text) : text) as T, text };
}

export async function login(email: string): Promise<string> {
  const response = await api<{ accessToken: string }>('POST', '/auth/login', {
    body: { email, password: DEMO_PASSWORD },
  });
  if (response.status !== 200) {
    throw new Error(`Login failed for ${email}: ${response.status} ${response.text}`);
  }
  return response.body.accessToken;
}

export function uniqueSuffix(): string {
  return `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`.toUpperCase();
}
