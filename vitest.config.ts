import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.d.ts'],
      reporter: ['text', 'lcov', 'html'],
      // Enforced by `npm run test:coverage`; the 1.x jest thresholds.
      thresholds: {
        branches: 95,
        functions: 92,
        lines: 99,
        statements: 99,
      },
    },
  },
});
