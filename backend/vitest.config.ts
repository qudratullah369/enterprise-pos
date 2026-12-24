import { defineConfig } from 'vitest/config';

const fallback = {
  NODE_ENV: 'test',
  JWT_SECRET: process.env.JWT_SECRET ?? 'only-for-tests-0123456789-0123456789-0123456789',
};

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          include: ['src/**/__tests__/**/*.test.ts'],
          env: { ...fallback, DATABASE_URL: 'postgresql://unused:unused@127.0.0.1:1/unused' },
        },
      },
      {
        // Needs PostgreSQL. Uses only a database whose name ends in _test, and empties it.
        test: {
          name: 'integration',
          include: ['tests/integration/**/*.test.ts'],
          globalSetup: ['tests/integration/prepare-db.ts'],
          env: fallback,
          testTimeout: 20_000,
          hookTimeout: 60_000,
        },
      },
    ],
  },
});
