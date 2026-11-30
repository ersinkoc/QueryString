module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>/tests'],
  testMatch: ['**/*.test.ts'],
  collectCoverageFrom: ['src/**/*.ts', '!src/**/*.d.ts'],
  // Keep at or above the measured baseline (statements 99.3 / branches 95.5 / functions 92.2 / lines 99.5).
  coverageThreshold: {
    global: {
      branches: 95,
      functions: 92,
      lines: 99,
      statements: 99
    }
  },
  moduleNameMapper: {
    '^@/(.*)$': '<rootDir>/src/$1'
  }
};
