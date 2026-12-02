// README examples run against the installed package (ESM).
import assert from 'node:assert/strict';
import querystring, {
  QueryBuilder,
  q,
  schema,
  PluginManager,
  createPlugin,
  parse,
  stringify,
} from '@oxog/querystring';

// Quick Start
assert.deepEqual(querystring.parse('name=John&age=30&tags=js&tags=ts'), {
  name: 'John',
  age: '30',
  tags: ['js', 'ts'],
});
assert.equal(
  querystring.stringify({ name: 'John', age: 30, tags: ['js', 'ts'] }),
  'name=John&age=30&tags=js&tags=ts'
);

// Parse examples
assert.deepEqual(
  querystring.parse('page=1&limit=10&active=true', { parseNumbers: true, parseBooleans: true }),
  { page: 1, limit: 10, active: true }
);
assert.deepEqual(querystring.parse('user.name=John&user.age=30', { allowDots: true }), {
  user: { name: 'John', age: '30' },
});
assert.deepEqual(querystring.parse('tags[]=js&tags[]=ts', { arrayFormat: 'brackets' }), {
  tags: ['js', 'ts'],
});

// Stringify examples
assert.equal(
  querystring.stringify({ tags: ['js', 'ts', 'node'] }, { arrayFormat: 'brackets' }),
  'tags[]=js&tags[]=ts&tags[]=node'
);
assert.equal(querystring.stringify({ z: 1, a: 2, m: 3 }, { sort: true }), 'a=2&m=3&z=1');
assert.equal(
  querystring.stringify({ name: 'John', password: 'secret', age: 30 }, { filter: ['name', 'age'] }),
  'name=John&age=30'
);

// Array formats
const obj = { items: ['a', 'b', 'c'] };
assert.equal(querystring.stringify(obj, { arrayFormat: 'repeat' }), 'items=a&items=b&items=c');
assert.equal(
  querystring.stringify(obj, { arrayFormat: 'brackets' }),
  'items[]=a&items[]=b&items[]=c'
);
assert.equal(
  querystring.stringify(obj, { arrayFormat: 'indices' }),
  'items[0]=a&items[1]=b&items[2]=c'
);
assert.equal(querystring.stringify(obj, { arrayFormat: 'comma' }), 'items=a,b,c');
assert.equal(
  querystring.stringify(obj, { arrayFormat: 'separator', arrayFormatSeparator: '|' }),
  'items=a|b|c'
);
assert.equal(
  querystring.stringify(obj, { arrayFormat: 'json' }),
  'items=' + encodeURIComponent('["a","b","c"]')
);

// QueryBuilder
const isLoggedIn = true;
const userId = 42;
const built = new QueryBuilder()
  .add('search', 'typescript')
  .addArray('tags', ['tutorial', 'guide'])
  .addObject('filters', { difficulty: 'beginner', duration: '< 30min' })
  .when(isLoggedIn, (b) => b.add('userId', userId))
  .build();
assert.equal(
  built,
  'search=typescript&tags=tutorial&tags=guide&filters[difficulty]=beginner&filters[duration]=%3C%2030min&userId=42'
);
const url = QueryBuilder.create()
  .add('page', 1)
  .add('limit', 20)
  .merge('sort=name&order=asc')
  .toUrl('https://api.example.com/items');
assert.equal(url, 'https://api.example.com/items?page=1&limit=20&sort=name&order=asc');

// Schema validation
const searchSchema = schema({
  q: q.string().min(1).max(100),
  page: q.number().min(1).default(1),
  limit: q.number().max(100).default(20),
  sort: q.enum('relevance', 'date', 'popularity').default('relevance'),
  filters: q
    .object()
    .shape({
      category: q.string().optional(),
      minPrice: q.number().min(0).optional(),
      maxPrice: q.number().min(0).optional(),
    })
    .optional(),
});
const { query } = querystring.parseUrl('/search?q=shoes&page=2&filters[minPrice]=10');
assert.deepEqual(JSON.parse(JSON.stringify(searchSchema.parse(query))), {
  q: 'shoes',
  page: 2,
  limit: 20,
  sort: 'relevance',
  filters: { minPrice: 10 },
});
const bad = searchSchema.safeParse(querystring.parse('page=0'));
assert.equal(bad.success, false);

// Plugin system
const uppercasePlugin = createPlugin({
  name: 'uppercase',
  beforeStringify: (o) => {
    const upper = {};
    for (const [key, value] of Object.entries(o)) upper[key.toUpperCase()] = value;
    return upper;
  },
});
const plugins = new PluginManager();
plugins.register(uppercasePlugin);
assert.equal(querystring.stringify({ foo: 'bar' }, { plugins }), 'FOO=bar');

// Security
const secureParser = querystring.createSecureParser({
  maxKeys: 100,
  maxDepth: 5,
  allowPrototypes: false,
  sanitize: true,
});
assert.deepEqual(secureParser('name=John'), { name: 'John' });
assert.throws(() => querystring.createSecureParser({ maxKeys: 1 })('a=1&b=2'), /Too many keys/);

// Prototype pollution and encoding
parse('__proto__[polluted]=1&a=1&a[__proto__][polluted]=1');
assert.equal({}.polluted, undefined);
assert.equal(''.polluted, undefined);
assert.deepEqual(parse(stringify({ role: ['user&admin=true'] })), { role: 'user&admin=true' });
assert.equal(
  querystring.version,
  JSON.parse(
    (await import('node:fs')).readFileSync(
      new URL('./node_modules/@oxog/querystring/package.json', import.meta.url),
      'utf8'
    )
  ).version
);

console.log('README examples (ESM) ok');
