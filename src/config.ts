export interface AppConfig {
  port: number;
  databaseUrl: string;
  redisUrl: string;
  jwtSecret: string;
  jwtExpiresInSeconds: number;
  reportCacheTtlSeconds: number;
}

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable ${name}`);
  }
  return value;
}

function positiveInt(name: string): number {
  const value = Number(required(name));
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer`);
  }
  return value;
}

export function loadConfig(): AppConfig {
  return {
    port: positiveInt('PORT'),
    databaseUrl: required('DATABASE_URL'),
    redisUrl: required('REDIS_URL'),
    jwtSecret: required('JWT_SECRET'),
    jwtExpiresInSeconds: positiveInt('JWT_EXPIRES_IN_SECONDS'),
    reportCacheTtlSeconds: positiveInt('REPORT_CACHE_TTL_SECONDS'),
  };
}

export const APP_CONFIG = Symbol('APP_CONFIG');
