import { describe, it, expect, afterEach } from 'vitest';
import querystring, {
  parse,
  stringify,
  parseUrl,
  stringifyUrl,
  QueryBuilder,
  PluginManager,
  compressPlugin,
  lowercaseKeysPlugin,
  q,
  detectXSS,
  sanitizeInput,
  validateSecurity,
  createSecureParser,
} from '../../src';
import { decode, encode } from '../../src/utils/encoding';

function elapsed(fn: () => unknown): number {
  const start = process.hrtime.bigint();
  fn();
  return Number(process.hrtime.bigint() - start) / 1e6;
}

function expectPrototypesUntouched(): void {
  const probe = {} as Record<string, unknown>;
  expect(probe.polluted).toBeUndefined();
  expect(Object.getPrototypeOf(String.prototype)).toBe(Object.prototype);
  expect(Object.getPrototypeOf(Number.prototype)).toBe(Object.prototype);
  expect(Object.getPrototypeOf(Boolean.prototype)).toBe(Object.prototype);
  expect(Object.getPrototypeOf(Array.prototype)).toBe(Object.prototype);
  expect(('str' as unknown as Record<string, unknown>).polluted).toBeUndefined();
  expect((5 as unknown as Record<string, unknown>).polluted).toBeUndefined();
  expect((true as unknown as Record<string, unknown>).polluted).toBeUndefined();
  expect(([] as unknown as Record<string, unknown>).polluted).toBeUndefined();
}

describe('parse: prototype pollution', () => {
  afterEach(() => {
    expectPrototypesUntouched();
  });

  const attacks = [
    '__proto__[polluted]=1',
    '__proto__.polluted=1',
    'constructor[prototype][polluted]=1',
    'a[__proto__][polluted]=1',
    'a[constructor][prototype][polluted]=1',
    // A scalar followed by a nested key used to walk into String/Number/Boolean.prototype.
    'a=1&a[__proto__][polluted]=1',
    'a=1&a[__proto__][__proto__][polluted]=1',
    'a=true&a[__proto__][polluted]=1',
    'a[]=1&a[__proto__][polluted]=1',
    'a[0]=1&a[0][__proto__][polluted]=1',
    '__proto__=polluted',
    '%5F%5Fproto%5F%5F[polluted]=1',
    '__proto__[__proto__][polluted]=1',
  ];

  const optionSets = [
    {},
    { allowDots: true },
    { parseNumbers: true, parseBooleans: true },
    { plainObjects: true },
    { allowPrototypes: true },
    { arrayFormat: 'indices' as const },
    { arrayFormat: 'brackets' as const },
    { duplicates: 'last' as const },
    { duplicates: 'first' as const },
    { depth: 1 },
  ];

  for (const attack of attacks) {
    for (const options of optionSets) {
      it(`${attack} with ${JSON.stringify(options)} does not pollute or change the result prototype`, () => {
        const result = parse(attack, options);
        const expectedProto = options.plainObjects ? null : Object.prototype;
        expect(Object.getPrototypeOf(result)).toBe(expectedProto);
        expect((result as Record<string, unknown>).polluted).toBeUndefined();
        const a = (result as Record<string, unknown>).a;
        if (a && typeof a === 'object') {
          const proto = Object.getPrototypeOf(a);
          expect([Object.prototype, Array.prototype, null]).toContain(proto);
          expect((a as Record<string, unknown>).polluted).toBeUndefined();
        }
      });
    }
  }

  it('drops keys that shadow Object.prototype members by default, like qs', () => {
    expect(parse('toString=1&hasOwnProperty=2&valueOf=3&ok=4')).toEqual({ ok: '4' });
    expect(parse('a[hasOwnProperty]=1&a[b]=2')).toEqual({ a: { b: '2' } });
  });

  it('keeps such keys as own properties with allowPrototypes or plainObjects', () => {
    const allowed = parse('toString=1&constructor=2', { allowPrototypes: true });
    expect(Object.keys(allowed)).toEqual(['toString', 'constructor']);
    expect(Object.getPrototypeOf(allowed)).toBe(Object.prototype);
    const plain = parse('toString=1', { plainObjects: true });
    expect(plain.toString).toBe('1');
  });

  it('never keeps a __proto__ key, even with allowPrototypes', () => {
    const result = parse('__proto__[x]=1&a=2', { allowPrototypes: true });
    expect(Object.keys(result)).toEqual(['a']);
    expect(Object.getPrototypeOf(result)).toBe(Object.prototype);
  });
});

describe('parse: conflicting scalar and nested keys', () => {
  it('does not throw when a scalar is followed by a nested key', () => {
    expect(() => parse('a=1&a[b]=2')).not.toThrow();
    expect(parse('a=1&a[b]=2')).toEqual({ a: { b: '2' } });
    expect(parse('a=1&a[b]=2', { duplicates: 'first' })).toEqual({ a: '1' });
    expect(parse('a=1&a[b]=2', { parseNumbers: true })).toEqual({ a: { b: 2 } });
  });

  it('keeps the nested object when a scalar follows it', () => {
    expect(parse('a[b]=1&a=2')).toEqual({ a: { b: '1' } });
    expect(parse('a[b]=1&a=2', { duplicates: 'last' })).toEqual({ a: '2' });
  });
});

describe('parse: DoS limits', () => {
  it('does not build a huge sparse array for a large index (arrayLimit)', () => {
    const result = parse('a[999999999]=1');
    expect(Array.isArray(result.a)).toBe(false);
    expect(result).toEqual({ a: { '999999999': '1' } });
    expect(JSON.stringify(result)).toBe('{"a":{"999999999":"1"}}');
  });

  it('honours a custom arrayLimit', () => {
    expect(parse('a[5]=x', { arrayLimit: 10 })).toEqual({ a: ['x'] });
    expect(parse('a[5]=x', { arrayLimit: 4 })).toEqual({ a: { '5': 'x' } });
    expect(parse('a[0]=x&a[30]=y')).toEqual({ a: { '0': 'x', '30': 'y' } });
  });

  it('compacts sparse arrays unless allowSparse is set', () => {
    expect(parse('a[1]=b&a[3]=c')).toEqual({ a: ['b', 'c'] });
    const sparse = parse('a[1]=b&a[3]=c', { allowSparse: true });
    expect((sparse.a as unknown[]).length).toBe(4);
    expect(1 in (sparse.a as unknown[])).toBe(true);
    expect(0 in (sparse.a as unknown[])).toBe(false);
  });

  it('parses indices in index order', () => {
    expect(parse('a[1]=y&a[0]=x', { arrayFormat: 'indices' })).toEqual({ a: ['x', 'y'] });
  });

  it('turns an array into an object when a non-index key is added', () => {
    expect(parse('a[0]=x&a[foo]=y')).toEqual({ a: { '0': 'x', foo: 'y' } });
  });

  it('respects parseArrays: false for bracket indices', () => {
    expect(parse('a[0]=x', { parseArrays: false })).toEqual({ a: { '0': 'x' } });
  });

  it('collapses segments beyond depth into one key instead of dropping the value', () => {
    expect(parse('a[b][c][d][e][f][g]=x')).toEqual({
      a: { b: { c: { d: { e: { f: { '[g]': 'x' } } } } } },
    });
    expect(parse('a[b][c]=x', { depth: 0 })).toEqual({ 'a[b][c]': 'x' });
    expect(parse('a.b.c=x', { allowDots: true, depth: 1 })).toEqual({ a: { b: { '[c]': 'x' } } });
  });

  it('throws when parameterLimit is exceeded without splitting the whole input', () => {
    const input = 'a=1' + '&'.repeat(1_000_000);
    let error: unknown;
    const ms = elapsed(() => {
      try {
        parse(input);
      } catch (e) {
        error = e;
      }
    });
    expect((error as Error).message).toMatch('Parameter limit exceeded');
    expect(ms).toBeLessThan(1000);
    expect(parse('a=1&b=2', { parameterLimit: Infinity })).toEqual({ a: '1', b: '2' });
  });

  it('parses deep nesting without recursion and in linear time', () => {
    const deep = 'a' + '[b]'.repeat(200_000) + '=1';
    let result: unknown;
    const ms = elapsed(() => {
      result = parse(deep, { depth: 100_000 });
    });
    expect(ms).toBeLessThan(2000);
    expect(result).toHaveProperty('a.b.b');
    expect(
      elapsed(() => parse('a' + '.b'.repeat(200_000) + '=1', { allowDots: true }))
    ).toBeLessThan(2000);
  });

  it('parses many parameters in linear time', () => {
    const pairs: string[] = [];
    for (let i = 0; i < 100_000; i++) pairs.push(`k${i % 50}[${i % 7}]=v%20${i}`);
    const input = pairs.join('&');
    const ms = elapsed(() => parse(input, { parameterLimit: Infinity }));
    expect(ms).toBeLessThan(3000);
  });

  it('handles long values and malformed escapes in linear time', () => {
    const long =
      'a=' + '%E0%A4'.repeat(100_000) + '&b=' + '%'.repeat(200_000) + '&c=' + '+'.repeat(200_000);
    expect(elapsed(() => parse(long))).toBeLessThan(2000);
  });
});

describe('parse: decoding', () => {
  it('decodes + as space and valid escapes, keeping malformed escapes as written', () => {
    expect(parse('a=100%+off&b=%E0%A4%A&c=%zz+x+%41&d=%&e=%2')).toEqual({
      a: '100% off',
      b: '%E0%A4%A',
      c: '%zz x A',
      d: '%',
      e: '%2',
    });
    expect(decode('%E2%9C%93%FF%41')).toBe('✓%FFA');
    // stray continuation, truncated, overlong and surrogate sequences stay as written
    expect(decode('%80%E2%9C%C3%A9')).toBe('%80%E2%9Cé');
    expect(decode('%C0%AF%ED%A0%80%F0%9F%98%80')).toBe('%C0%AF%ED%A0%80😀');
    expect(decode('%F4%90%80%80x')).toBe('%F4%90%80%80x');
  });

  it('keeps %00 and multi-byte UTF-8', () => {
    expect(parse('a=%00&b=%E2%9C%93&c=%F0%9F%98%80&d=a+b&%C3%A9=1')).toEqual({
      a: '\u0000',
      b: '✓',
      c: '😀',
      d: 'a b',
      é: '1',
    });
  });

  it('decodes iso-8859-1 when asked to', () => {
    expect(parse('a=%E4%F6', { charset: 'iso-8859-1' })).toEqual({ a: 'äö' });
  });

  it('switches charset from the utf8 sentinel and removes only the exact sentinel pair', () => {
    expect(parse('utf8=%26%2310003%3B&a=%E4', { charsetSentinel: true })).toEqual({ a: 'ä' });
    expect(
      parse('utf8=%E2%9C%93&a=%C3%A4', { charsetSentinel: true, charset: 'iso-8859-1' })
    ).toEqual({ a: 'ä' });
    expect(parse('xutf8=%E2%9C%93&a=1', { charsetSentinel: true })).toEqual({ xutf8: '✓', a: '1' });
  });

  it('interprets numeric entities outside the BMP', () => {
    expect(
      parse('a=%26%23128512%3B', { charset: 'iso-8859-1', interpretNumericEntities: true })
    ).toEqual({ a: '😀' });
  });

  it('passes the charset to a custom decoder', () => {
    const seen: string[] = [];
    parse('a=b', {
      charset: 'iso-8859-1',
      decoder: (str, defaultDecoder, charset) => {
        seen.push(charset);
        return defaultDecoder(str);
      },
    });
    expect(seen).toEqual(['iso-8859-1', 'iso-8859-1']);
  });

  it('accepts dots and brackets together with allowDots', () => {
    expect(parse('a[b]=1&c.d=2&e[f].g=3', { allowDots: true })).toEqual({
      a: { b: '1' },
      c: { d: '2' },
      e: { f: { g: '3' } },
    });
  });

  it('splits comma values before decoding and coerces each element', () => {
    expect(parse('a=x%2Cy,z', { arrayFormat: 'comma' })).toEqual({ a: ['x,y', 'z'] });
    expect(
      parse('a=1,2,true', { arrayFormat: 'comma', parseNumbers: true, parseBooleans: true })
    ).toEqual({ a: [1, 2, true] });
    expect(parse('a= x , y ', { arrayFormat: 'comma' })).toEqual({ a: [' x ', ' y '] });
  });

  it('appends [] values to an existing object at the next free index', () => {
    expect(parse('a[b]=1&a[]=2&a[]=3')).toEqual({ a: { b: '1', '0': '2', '1': '3' } });
    expect(parse('a=1&a[]=2')).toEqual({ a: ['1', '2'] });
  });

  it('treats a trailing [] as an array even with a single value', () => {
    expect(parse('a[]=x')).toEqual({ a: ['x'] });
    expect(parse('a[]=x', { arrayFormat: 'brackets' })).toEqual({ a: ['x'] });
  });
});

describe('stringify: encoding', () => {
  it('encodes array values (no parameter injection)', () => {
    const formats = [
      'repeat',
      'brackets',
      'indices',
      'comma',
      'separator',
      'bracket-separator',
      'json',
    ] as const;
    for (const arrayFormat of formats) {
      const out = stringify({ role: ['user&admin=true', 'x'] }, { arrayFormat });
      expect(out).not.toContain('&admin=true');
      expect(parse(out, { arrayFormat })).toEqual({ role: ['user&admin=true', 'x'] });
    }
  });

  it('encodes per RFC 3986 by default and RFC 1738 on request', () => {
    expect(stringify({ 'a b': "!'()*~ -._" })).toBe('a%20b=%21%27%28%29%2A~%20-._');
    expect(stringify({ 'a b': 'c d' }, { format: 'RFC1738' })).toBe('a+b=c+d');
  });

  it('encodes unicode as UTF-8 and lone surrogates as U+FFFD', () => {
    expect(stringify({ k: 'é😀' })).toBe('k=%C3%A9%F0%9F%98%80');
    expect(stringify({ k: '\uD800x' })).toBe('k=%EF%BF%BDx');
    expect(() => stringify({ k: '\uD83D' })).not.toThrow();
    expect(encode('\uDE00')).toBe('%EF%BF%BD');
  });

  it('encodes iso-8859-1 with numeric entities for other characters', () => {
    expect(stringify({ a: 'ä☺😀' }, { charset: 'iso-8859-1' })).toBe(
      'a=%E4%26%239786%3B%26%23128512%3B'
    );
    expect(stringify({ a: 'ä' }, { charset: 'iso-8859-1', charsetSentinel: true })).toBe(
      'utf8=%26%2310003%3B&a=%E4'
    );
  });

  it('writes arrays of objects with indexed keys in every bracket format', () => {
    const obj = { a: [{ b: '1' }, { b: '2', c: ['x', 'y'] }] };
    const out = stringify(obj, { encodeValuesOnly: true });
    expect(out).toBe('a[0][b]=1&a[1][b]=2&a[1][c]=x&a[1][c]=y');
    expect(parse(out)).toEqual(obj);
    expect(parse(stringify(obj, { arrayFormat: 'indices' }))).toEqual(obj);
  });

  it('serializes Dates (top-level, nested, in arrays) and skips invalid ones', () => {
    const d = new Date(Date.UTC(2020, 0, 2, 3, 4, 5));
    expect(stringify({ d, n: { d }, a: [d] }, { encodeValuesOnly: true })).toBe(
      'd=2020-01-02T03%3A04%3A05.000Z&n[d]=2020-01-02T03%3A04%3A05.000Z&a=2020-01-02T03%3A04%3A05.000Z'
    );
    expect(stringify({ d: new Date(NaN), x: 1 })).toBe('x=1');
    expect(stringify({ d }, { serializeDate: (v) => String(v.getTime()) })).toBe(
      `d=${d.getTime()}`
    );
  });

  it('handles null and undefined', () => {
    expect(stringify({ a: null, b: undefined, c: 1 })).toBe('a=&b=&c=1');
    expect(stringify({ a: null, b: undefined, c: 1 }, { skipNulls: true })).toBe('c=1');
    expect(stringify({ a: null }, { strictNullHandling: true })).toBe('a');
    expect(
      parse(stringify({ a: null }, { strictNullHandling: true }), { strictNullHandling: true })
    ).toEqual({ a: null });
    expect(stringify({ a: [null, 'x'] }, { skipNulls: true })).toBe('a=x');
    expect(stringify({ a: [null, 'x'] }, { arrayFormat: 'indices' })).toBe('a[0]=&a[1]=x');
  });

  it('skips functions and symbols inside arrays', () => {
    expect(stringify({ a: [() => 1, Symbol('s'), 'x'], b: [() => 1], c: 'y' })).toBe('a=x&c=y');
  });

  it('supports indices: true when no arrayFormat is given', () => {
    expect(stringify({ a: ['x', 'y'] }, { indices: true, encodeValuesOnly: true })).toBe(
      'a[0]=x&a[1]=y'
    );
    expect(stringify({ a: ['x', 'y'] }, { indices: true, arrayFormat: 'repeat' })).toBe('a=x&a=y');
  });

  it('applies a custom encoder to array values and passes the part type', () => {
    const types: string[] = [];
    const out = stringify(
      { a: ['x'] },
      {
        encoder: (str, defaultEncoder, _charset, type) => {
          types.push(type);
          return defaultEncoder(str).toUpperCase();
        },
      }
    );
    expect(out).toBe('A=X');
    expect(types).toEqual(['key', 'value']);
  });

  it('comma: true selects the comma format for parse and stringify', () => {
    expect(stringify({ a: ['x', 'y'] }, { comma: true })).toBe('a=x,y');
    expect(parse('a=x,y', { comma: true })).toEqual({ a: ['x', 'y'] });
    expect(parse('a=x,y', { comma: true, arrayFormat: 'repeat' })).toEqual({ a: 'x,y' });
  });

  it('commaRoundTrip keeps single-element arrays as arrays', () => {
    const out = stringify({ a: ['x'] }, { arrayFormat: 'comma', commaRoundTrip: true });
    expect(out).toBe('a[]=x');
    expect(parse(out, { arrayFormat: 'comma' })).toEqual({ a: ['x'] });
  });

  it('uses the filter function return value', () => {
    expect(
      stringify(
        { a: 1, b: 2 },
        { filter: (prefix, value) => (prefix === 'b' ? (value as number) * 10 : value) }
      )
    ).toBe('a=1&b=20');
  });

  it('skips circular references', () => {
    const obj: Record<string, unknown> = { a: 'x' };
    obj.self = obj;
    const arr: unknown[] = [{ v: 1 }];
    arr.push(arr);
    obj.arr = arr;
    expect(stringify(obj, { encodeValuesOnly: true })).toBe('a=x&arr[0][v]=1');
  });
});

describe('URLs', () => {
  it('stringifyUrl keeps the fragment last and does not double the ?', () => {
    expect(stringifyUrl('https://x.test/p#frag', { a: 1 })).toBe('https://x.test/p?a=1#frag');
    expect(stringifyUrl('https://x.test/p?b=2#frag', { a: 1 })).toBe(
      'https://x.test/p?b=2&a=1#frag'
    );
    expect(stringifyUrl('https://x.test/p?', { a: 1 })).toBe('https://x.test/p?a=1');
    expect(stringifyUrl('https://x.test/p', { a: 1 }, { addQueryPrefix: true })).toBe(
      'https://x.test/p?a=1'
    );
  });

  it('parseUrl ignores the fragment', () => {
    expect(parseUrl('https://x.test/p?a=1#frag')).toEqual({
      url: 'https://x.test/p',
      query: { a: '1' },
    });
    expect(parseUrl('https://x.test/p#frag?a=1')).toEqual({ url: 'https://x.test/p', query: {} });
  });
});

describe('plugins', () => {
  it('compressPlugin output parses back to the same data', () => {
    const pm = new PluginManager();
    pm.register(compressPlugin);
    const data = {
      q: 'a&admin=1',
      path: '/x:y?z',
      mail: 'me@x.test',
      sp: 'a b',
      plus: 'a+b',
      pct: '100%',
    };
    const out = querystring.stringify(data, { plugins: pm });
    expect(out).toBe('q=a%26admin%3D1&path=/x:y?z&mail=me@x.test&sp=a+b&plus=a%2Bb&pct=100%25');
    expect(querystring.parse(out)).toEqual(data);
  });

  it('lowercaseKeysPlugin cannot be used to replace the prototype', () => {
    const pm = new PluginManager();
    pm.register(lowercaseKeysPlugin);
    const result = querystring.parse('__PROTO__[admin]=1&A=2', { plugins: pm });
    expect(Object.getPrototypeOf(result)).toBe(Object.prototype);
    expect((result as Record<string, unknown>).admin).toBeUndefined();
    expect(result).toEqual({ a: '2' });
  });
});

describe('QueryBuilder', () => {
  it('has/get only see own keys', () => {
    const builder = new QueryBuilder();
    expect(builder.has('toString')).toBe(false);
    expect(builder.get('constructor')).toBeUndefined();
    builder.add('a', 1);
    expect(builder.has('a')).toBe(true);
  });

  it('merging a JSON object with __proto__ does not change the prototype', () => {
    const builder = new QueryBuilder().merge(JSON.parse('{"__proto__":{"admin":true},"a":"1"}'));
    expect(builder.get('admin')).toBeUndefined();
    expect(Object.getPrototypeOf(builder.toObject())).toBe(Object.prototype);
    builder.add('__proto__', { admin: true });
    expect(builder.get('admin')).toBeUndefined();
  });
});

describe('schema', () => {
  it('q.number() rejects empty, blank and null input instead of returning 0', () => {
    expect(() => q.number().parse('')).toThrow('Expected number');
    expect(() => q.number().parse('  ')).toThrow('Expected number');
    expect(() => q.number().parse(null)).toThrow('Expected number, got null');
    expect(() => q.number().parse([])).toThrow('Expected number');
    expect(q.number().parse('42')).toBe(42);
    expect(q.number().parse(7)).toBe(7);
    expect(q.number().optional().parse(undefined)).toBeUndefined();
    expect(q.number().default(3).parse(undefined)).toBe(3);
  });

  it('q.string().email() runs in linear time and still validates', () => {
    expect(q.string().email().safeParse('user@example.com').success).toBe(true);
    expect(q.string().email().safeParse('user@sub.example.co').success).toBe(true);
    expect(q.string().email().safeParse('user@example').success).toBe(false);
    expect(q.string().email().safeParse('user@@example.com').success).toBe(false);
    const evil = 'a@' + '.'.repeat(100_000) + ' ';
    expect(elapsed(() => q.string().email().safeParse(evil))).toBeLessThan(500);
  });

  it('object().strict() treats inherited names as unknown keys', () => {
    const result = q
      .object()
      .shape({ a: q.string() })
      .strict()
      .safeParse({ a: 'x', toString: 'y' });
    expect(result.success).toBe(false);
  });

  it('passthrough/no-shape copies keep a __proto__ key as data', () => {
    const input = JSON.parse('{"__proto__":{"admin":true}}');
    const result = q.object().parse(input);
    expect(Object.getPrototypeOf(result)).toBe(Object.prototype);
    expect(result.admin).toBeUndefined();
  });
});

describe('security helpers run in linear time', () => {
  const inputs: Array<[string, string]> = [
    ['<script', '<script'.repeat(30_000)],
    ['on', 'on'.repeat(100_000)],
    ['<iframe>', '<iframe>'.repeat(30_000)],
    ['<style>', '<style>'.repeat(30_000)],
    ['<embed', '<embed'.repeat(30_000)],
    ['data:', 'data:'.repeat(40_000)],
  ];

  for (const [name, input] of inputs) {
    it(`sanitizeInput / detectXSS / validateSecurity on ${name} x n`, () => {
      expect(elapsed(() => sanitizeInput(input))).toBeLessThan(500);
      expect(elapsed(() => detectXSS({ k: input }))).toBeLessThan(500);
      expect(elapsed(() => validateSecurity({ k: input }))).toBeLessThan(500);
    });
  }

  it('createSecureParser stays fast on a large hostile value', () => {
    const secure = createSecureParser(parse, { sanitize: true });
    expect(elapsed(() => secure('q=' + 'on'.repeat(100_000)))).toBeLessThan(500);
  });

  it('still detects and removes the same markup', () => {
    expect(
      detectXSS({ a: '<SCRIPT src=x>', b: 'x onload = y', c: 'data:text/html,hi', d: 'fine' })
    ).toEqual(['a', 'b', 'c']);
    expect(sanitizeInput('a<iframe src=x>bad</iframe>b<IFRAME>c')).toBe('ab&lt;IFRAME&gt;c');
    expect(sanitizeInput('<style>x</style><styles>')).toBe('&lt;styles&gt;');
  });

  it('createSecureParser(options) works without passing a parser (as documented)', () => {
    const secure = createSecureParser({ maxKeys: 1 });
    expect(secure('a=1')).toEqual({ a: '1' });
    expect(() => secure('a=1&b=2')).toThrow('Too many keys');
    expect(createSecureParser()('a[b]=1')).toEqual({ a: { b: '1' } });
  });

  it('createSecureParser reports prototype keys that the parser drops', () => {
    const secure = createSecureParser(parse);
    expect(() => secure('__proto__[admin]=true')).toThrow('Prototype pollution detected');
    expect(() => secure('a[constructor][prototype][x]=1')).toThrow('Prototype pollution detected');
    expect(() => secure('a.__proto__.x=1', { allowDots: true })).toThrow(
      'Prototype pollution detected'
    );
    expect(secure('a=1')).toEqual({ a: '1' });
    expect(createSecureParser(parse, { allowPrototypes: true })('__proto__[x]=1')).toEqual({});
  });
});
