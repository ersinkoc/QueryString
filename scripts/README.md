# Scripts

## check-package.mjs

`npm run test:package` packs the package, installs the archive into a temporary project and checks it the
way consumers use it:

- imports every `exports` entry with ESM and CommonJS,
- type-checks both resolutions with `moduleResolution: NodeNext`,
- runs the smoke tests in `tests/package/*.mjs|cjs` (including the README examples) against the installed archive.

## Releasing

Releases are published from GitHub Actions (`.github/workflows/publish.yml`, manual `workflow_dispatch`
with npm trusted publishing). Locally, `npm run prepublishOnly` runs the same checks:
lint, typecheck, tests with coverage, build and the package check.
