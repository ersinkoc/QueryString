// Main behaviour through require() against the installed package (CommonJS).
const assert = require('node:assert/strict');
const lib = require('@oxog/querystring');
const querystring = lib.default;

assert.equal(typeof lib.parse, 'function');
assert.equal(querystring.parse, lib.default.parse);
assert.deepEqual(lib.parse('a[b]=c&d=e+f'), { a: { b: 'c' }, d: 'e f' });
assert.equal(
  lib.stringify({ a: { b: ['x', 'y'] } }, { arrayFormat: 'indices', encodeValuesOnly: true }),
  'a[b][0]=x&a[b][1]=y'
);
assert.equal(new lib.QueryBuilder().add('a', 1).build(), 'a=1');
assert.equal(lib.q.number().parse('5'), 5);
lib.parse('constructor[prototype][polluted]=1');
assert.equal({}.polluted, undefined);
assert.equal(querystring.version, require('@oxog/querystring/package.json').version);

console.log('CommonJS smoke test ok');
