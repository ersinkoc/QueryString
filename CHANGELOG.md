# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.3.4] - 2026-12-04

### Fixed

- `q.object().shape()` / `schema()`: a shape key named like an `Object.prototype` member
  (`constructor`, `toString`, `valueOf`, ...) that was absent from the input was read from the
  prototype, so `q.string().optional()` or `.default()` failed with
  `Invalid value for key "constructor": Expected string, got function`. Such absent keys are now
  `undefined`, like any other absent key.

## [1.3.3] - 2026-12-04

### Fixed

- `parseDates` (and `typeCoercion` dates) turned impossible calendar dates into a different
  date: `d=2024-02-30` parsed to `2024-03-01`, `2023-02-29` to `2023-03-01`, `2024-04-31` to
  `2024-05-01`, because `new Date()` rolls the day over. Such values now stay strings, and
  `q.date()` rejects them with `Invalid date`.
- `QueryBuilder`: an option passed as `undefined` to `toString()`, `build()`, `toUrl()`,
  `buildUrl()` or `QueryBuilder.from(builder, options)` erased the builder's own option.
  `new QueryBuilder({ encode: false }).toString({ encode: undefined })` encoded the
  values, and `QueryBuilder.from(builder, { baseUrl: undefined }).toUrl()` threw
  `No base URL provided`. Undefined options now keep the builder's value.

## [1.3.2] - 2026-12-03

### Fixed

- `createSecureParser()`: input nested far beyond `maxDepth` (possible with the parse option
  `depth: Infinity`) threw `RangeError: Maximum call stack size exceeded` instead of
  `Security validation failed: Object too deep`. The depth is now measured iteratively and
  checked before the recursive checks and the sanitizer.

## [1.3.1] - 2026-12-02

## [1.3.0] - 2026-12-02

### Changed
- `sanitize: true` (`createSecureParser()`, `secureStringify()`) only sanitizes strings now.
  Numbers, booleans and `null` are kept as they are instead of being turned into the
  strings `'42'`, `'true'` and `'null'`, so `parseNumbers`, `parseBooleans` and
  `strictNullHandling` work together with `sanitize`. `undefined` values are dropped by
  `secureStringify()` as they are without `sanitize` (previously `'undefined'`). If you
  relied on sanitized results containing only strings, convert the values yourself.

## [1.2.1] - 2026-12-02

### Fixed
- `QueryBuilder#append()` pushed into the existing array in place, so it also changed
  arrays the builder shared with others: the object passed to `QueryBuilder.create()`
  or added with `addArray()`, and the builder a copy was made from with
  `QueryBuilder.from(builder)`, `pick()` or `filter()`. It now stores a new array.
- `createSecureParser({ sanitize: true })` and `secureStringify(obj, { sanitize: true })`
  turned `Date` values (for example from `parseDates: true`) into empty objects `{}`.
  Dates are now kept as they are.

## [1.2.0] - 2026-12-02

### Changed
- The package is now `"type": "module"`. The ESM build moved from `dist/index.mjs` to
  `dist/index.js` (types `dist/index.d.ts`) and the CommonJS build from `dist/index.js`
  to `dist/index.cjs` (types `dist/index.d.cts`); `main`, `module` and `types` point to
  the new files. `import` and `require` of `@oxog/querystring` resolve through
  `exports` as before and expose the same exports (including `default`). Tools that
  ignore `exports` and load `dist/index.js` directly now get the ESM build.
- Node.js 18 or newer is required (`engines` was `>=14.0.0`; Node 14 and 16 are
  end-of-life and were not tested).
- Class names are kept in the bundles (`keepNames`).

### Internal
- Tests run on vitest 4 instead of jest (every test kept, coverage thresholds
  unchanged); the base64 plugin tests now restore the globals they stub. Lint is
  ESLint 10 with typescript-eslint recommended-type-checked and sources are type-checked
  with `noUncheckedIndexedAccess` (type-only changes). Tooling follows the shared @oxog
  standard (managed CI, Trusted Publishing release workflow, packed-archive checks with
  publint and Are The Types Wrong).
- The CommonJS examples and the benchmark were renamed to `.cjs`.
- Tooling: adopted oxog-standard.

## [1.1.0] - 2026-11-30

### Fixed
- **ESM import was broken**: `import ... from '@oxog/querystring'` failed with `ERR_MODULE_NOT_FOUND`
  (`dist/index.mjs` imported extensionless files that did not exist). The package is now built with tsup
  into self-contained `index.mjs` (ESM) and `index.js` (CommonJS) bundles.
- **Prototype pollution in `parse()`**: `a=1&a[__proto__][x]=1` wrote `x` onto `String.prototype`
  (`Number.prototype`/`Boolean.prototype` with `parseNumbers`/`parseBooleans`), and
  `a=1&a[__proto__][__proto__][x]=1` replaced the prototype of `String.prototype`.
  `__proto__[x]=1` and `a[__proto__][b]=1` replaced the prototype of the returned objects.
  `__proto__` segments are now always dropped.
- `parse('a=1&a[b]=2')` threw `TypeError: Cannot create property 'b' on string '1'`.
- **Parameter injection in `stringify()`**: array items were not percent-encoded, so
  `stringify({ role: ['user&admin=true'] })` produced `role=user&admin=true`. Items are now encoded in
  every array format.
- `a[999999999]=1` created an array with length 1,000,000,000 (and `JSON.stringify` of the result hung).
  Indices of `arrayLimit` (new option, default 20) and above now become object keys, as in `qs`.
- Quadratic-time regular expressions (ReDoS): `sanitizeInput`, `detectXSS`, `validateSecurity` and
  `createSecureParser({ sanitize: true })` took seconds on ~100-200 KB inputs such as `'on'.repeat(n)` or
  `'data:'.repeat(n)`, and `q.string().email()` was quadratic on long dotted input. All now run in linear time.
- `compressPlugin` un-escaped `%26` and `%3D` (and turned `+` into raw spaces), so its output parsed to
  different data (`q=a%26admin%3D1` became `q=a&admin=1`). It now only un-escapes `/ : ? @` and writes
  spaces as `+`.
- `lowercaseKeysPlugin` turned a `__PROTO__` key into a prototype replacement; `QueryBuilder.merge()`
  / `add()` with a `__proto__` key changed the builder's query prototype; `QueryBuilder.has('toString')`
  returned `true`.
- Malformed percent escapes made the whole value undecoded (`a=100%+off` gave `'100%+off'`); valid
  escapes and `+` around a malformed one are now decoded (`'100% off'`). Decoding never throws.
- `charset: 'iso-8859-1'` was ignored by `parse` and `stringify`; the `utf8=` charset sentinel was only
  stripped (and matched inside other keys) but never switched the charset.
- `interpretNumericEntities` deleted entities above U+FFFF (`&#128512;` became `''`).
- `stringify` threw `Invalid UTF-8` on a trailing lone surrogate and silently corrupted a lone surrogate
  followed by another character; lone surrogates are now encoded as U+FFFD, like `URLSearchParams`.
- Arrays of objects were written as JSON inside the value (`a[0]=%7B%22b%22%3A1%7D`); they are now
  written as `a[0][b]=1` and parse back to the same data.
- `depth` built empty objects and silently discarded the value; segments beyond `depth` are now kept as
  one literal key (`qs` semantics).
- `arrayFormat: 'indices'` ignored the indices (`a[1]=y&a[0]=x` gave `['y', 'x']`).
- `allowDots: true` stopped bracket keys from being parsed (`a[b]=1` gave `{ 'a[b]': '1' }`).
- Options that were accepted but ignored now work: `allowPrototypes`, `allowSparse`, `parseArrays: false`
  for bracket indices, `comma` (parse and stringify), `indices` (stringify), `commaRoundTrip`, and the
  return value of a `filter` function.
- Comma/separator formats split values after decoding, so an encoded `%2C` inside a value was split.
  Elements are no longer trimmed and type coercion (`parseNumbers`, ...) now applies to each element.
- `q.number()` accepted `''`, `'  '`, `null` and `[]` as `0`.
- `q.object().strict()` accepted keys such as `toString`.
- Named export `createSecureParser(options)` threw `baseParser is not a function`; it now uses the
  built-in parser when no parser is passed (the `(parser, options)` form still works).
- `stringifyUrl` put the query after a `#fragment` and doubled `?` with `addQueryPrefix`;
  `parseUrl` included the fragment in the last value.

### Added
- `arrayLimit` parse option.
- `exports` entries with separate type declarations for `import` (`index.d.mts`) and `require`
  (`index.d.ts`), and `./package.json`.
- Property-based round-trip tests and comparison tests against `qs` and `URLSearchParams`; packed-archive
  smoke tests (ESM, CommonJS, TypeScript NodeNext) including the README examples.
- GitHub Actions CI (Node 18-24) and a manual trusted-publishing release workflow.

### Changed
- Behaviour changes you may notice:
  - Keys named like `Object.prototype` members (`toString`, `hasOwnProperty`, `constructor`, ...) are
    dropped by `parse()` unless `allowPrototypes` or `plainObjects` is set (as in `qs`).
  - A trailing `[]` always yields an array: `a[]=x` parses to `{ a: ['x'] }`.
  - Sparse arrays are compacted (`a[2]=x` gives `['x']`) unless `allowSparse` is set.
  - `a=1&a[b]=2` gives `{ a: { b: '2' } }` (with `duplicates: 'first'` the scalar is kept).
  - `createSecureParser` without `sanitize` rejects keys with `__proto__`/`constructor`/`prototype` segments.
  - `RFC1738` output now also encodes `!'()*`.
- README: removed the CLI section (no CLI was ever shipped), the unverified "2x faster" table, the
  "100% coverage" claim and examples that did not compile (`parse<T>()`, `QueryBuilder<T>`).
- Removed the local publish scripts (`publish:npm`, `publish:bump`, `publish:check`); releases run in
  GitHub Actions. `npm test` runs once; coverage is `npm run test:coverage`.

## [1.0.0] - 2025-07-19

### Added
- Initial release
- Core parser and stringifier functionality
- Multiple array format support
- TypeScript support with full type definitions
- QueryBuilder API for fluent query construction
- Plugin system for extensibility
- Schema validation with runtime type checking
- Security features including DoS protection
- CLI tool for command-line usage
- Comprehensive test suite with 100% coverage
- Performance benchmarks
- Zero runtime dependencies