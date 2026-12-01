import { oxogConfig } from './eslint.base.mjs';

export default [
  ...oxogConfig(),
  {
    // Repo policy kept from the 1.x config: explicit return types and no stray
    // console output in library code.
    files: ['src/**/*.ts'],
    rules: {
      '@typescript-eslint/explicit-function-return-type': 'error',
      'no-console': ['error', { allow: ['warn', 'error'] }],
    },
  },
];
