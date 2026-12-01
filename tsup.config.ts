import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/index.ts'],
  // ESM dist/index.js (+ index.d.ts) and CommonJS dist/index.cjs (+ index.d.cts).
  format: ['esm', 'cjs'],
  dts: true,
  sourcemap: true,
  clean: true,
  // Keep the syntax level of the 1.x builds.
  target: 'es2020',
  // Class names stay as written (QueryBuilder.name, schema classes, errors).
  keepNames: true,
});
