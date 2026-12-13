import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    include: ['test/**/*.e2e-spec.ts'],
    fileParallelism: false,
    env: {
      API_BASE_URL: process.env.API_BASE_URL ?? 'http://localhost:3000',
    },
  },
});
