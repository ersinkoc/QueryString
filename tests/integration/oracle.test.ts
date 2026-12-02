import { describe, it, expect } from 'vitest';
// Property and oracle tests: `qs` and URLSearchParams are test-only references for the cases where
// the documented semantics are meant to match.
import fc from 'fast-check';
import qs from 'qs';
import { parse, stringify } from '../../src';
import type { ArrayFormat } from '../../src';

const RUNS = Number(process.env.FC_RUNS) || 300;

// Keys that are unambiguous in bracket/dot syntax and are not Object.prototype names or array indices.
const keyChars = fc.constantFrom(
  'a',
  'b',
  'Z',
  '_',
  '~',
  '-',
  'é',
  '😀',
  ' ',
  '&',
  '=',
  '%',
  '+',
  '1'
);
const keyArb = fc
  .array(keyChars, { minLength: 1, maxLength: 8 })
  .map((chars) => chars.join(''))
  .filter(
    (k) =>
      !/^\d+$/.test(k) &&
      !Object.prototype.hasOwnProperty.call(Object.prototype, k) &&
      k !== '__proto__'
  );

// Any string value, including unicode, separators and percent signs (but no lone surrogates).
const valueArb = fc.string({ unit: 'grapheme', maxLength: 12 });

type Tree = { [key: string]: string | string[] | Tree };

const treeArb: fc.Arbitrary<Tree> = fc.letrec<{ tree: Tree; node: string | string[] | Tree }>(
  (tie) => ({
    tree: fc.dictionary(keyArb, tie('node'), { minKeys: 1, maxKeys: 4 }),
    node: fc.oneof(
      { depthSize: 'small' },
      valueArb,
      fc.array(valueArb, { minLength: 2, maxLength: 5 }),
      tie('tree')
    ),
  })
).tree;

describe('round trip: parse(stringify(x)) === x', () => {
  const formats: ArrayFormat[] = ['repeat', 'brackets', 'indices'];

  for (const arrayFormat of formats) {
    it(`nested objects and arrays with arrayFormat ${arrayFormat}`, () => {
      fc.assert(
        fc.property(treeArb, (tree) => {
          const out = stringify(tree, { arrayFormat });
          // depth is raised because the generator can nest deeper than the default limit of 5
          expect(parse(out, { arrayFormat, depth: 50 })).toEqual(tree);
        }),
        { numRuns: RUNS }
      );
    });
  }

  it('with allowDots', () => {
    const dotSafeKey = keyArb.filter((k) => !k.includes('.'));
    const tree = fc.dictionary(
      dotSafeKey,
      fc.oneof(valueArb, fc.dictionary(dotSafeKey, valueArb, { minKeys: 1 })),
      { minKeys: 1 }
    );
    fc.assert(
      fc.property(tree, (obj) => {
        expect(parse(stringify(obj, { allowDots: true }), { allowDots: true, depth: 50 })).toEqual(
          obj
        );
      }),
      { numRuns: RUNS }
    );
  });

  for (const arrayFormat of ['comma', 'separator', 'bracket-separator', 'json'] as const) {
    it(`flat arrays with arrayFormat ${arrayFormat}`, () => {
      fc.assert(
        fc.property(
          fc.dictionary(keyArb, fc.array(valueArb, { minLength: 2, maxLength: 5 }), { minKeys: 1 }),
          (obj) => {
            const options = { arrayFormat, arrayFormatSeparator: '|' };
            expect(parse(stringify(obj, options), options)).toEqual(obj);
          }
        ),
        { numRuns: RUNS }
      );
    });
  }

  it('iso-8859-1 for latin-1 text', () => {
    const latin1 = fc.string({
      unit: fc.integer({ min: 0x20, max: 0xff }).map((c) => String.fromCharCode(c)),
    });
    fc.assert(
      fc.property(
        fc.dictionary(
          keyArb.filter((k) => !k.includes('😀')),
          latin1,
          { minKeys: 1 }
        ),
        (obj) => {
          expect(
            parse(stringify(obj, { charset: 'iso-8859-1' }), { charset: 'iso-8859-1' })
          ).toEqual(obj);
        }
      ),
      { numRuns: RUNS }
    );
  });

  it('parse(stringify(parse(s))) is stable for arbitrary input', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 60 }), (input) => {
        const once = parse(input);
        // indices keep single-element arrays as arrays (`a[]=x` -> ['x'])
        expect(parse(stringify(once, { arrayFormat: 'indices' }))).toEqual(once);
      }),
      { numRuns: RUNS }
    );
  });

  it('parse never throws on arbitrary input', () => {
    const chars = fc.constantFrom(
      'a',
      'b',
      '[',
      ']',
      '.',
      '=',
      '&',
      '%',
      '2',
      'F',
      '+',
      '_',
      'p',
      'r',
      'o',
      't',
      ' ',
      'é',
      '\ud800'
    );
    fc.assert(
      fc.property(
        fc.array(chars, { maxLength: 80 }).map((parts) => parts.join('')),
        (input) => {
          for (const options of [
            {},
            { allowDots: true },
            { arrayFormat: 'comma' as const },
            { strictNullHandling: true },
          ]) {
            expect(() => parse(input, options)).not.toThrow();
          }
          expect(({} as Record<string, unknown>).p).toBeUndefined();
        }
      ),
      { numRuns: RUNS }
    );
  });
});

describe('agreement with URLSearchParams', () => {
  it('encodes values the same way (RFC 1738 form encoding differs only in the unreserved set)', () => {
    fc.assert(
      fc.property(fc.dictionary(keyArb, valueArb, { minKeys: 1 }), (obj) => {
        const ours = parse(stringify(obj));
        const theirs = Object.fromEntries(new URLSearchParams(stringify(obj)));
        expect(ours).toEqual(theirs);
        expect(
          Object.fromEntries(new URLSearchParams(stringify(obj, { format: 'RFC1738' })))
        ).toEqual(obj);
      }),
      { numRuns: RUNS }
    );
  });

  it('decodes what URLSearchParams encodes', () => {
    fc.assert(
      fc.property(fc.dictionary(keyArb, valueArb, { minKeys: 1 }), (obj) => {
        expect(parse(new URLSearchParams(obj).toString())).toEqual(obj);
      }),
      { numRuns: RUNS }
    );
  });
});

describe('agreement with qs', () => {
  const parseCases = [
    'a=b&c=d',
    'a[b]=c',
    'a[b][c]=d&a[e]=f',
    'a[]=b&a[]=c',
    'a[1]=c&a[0]=b',
    'a[2]=x',
    'a[0]=x&a[foo]=y',
    'a[999999999]=1',
    'a[21]=x',
    'a[20]=x',
    'a[b][c][d][e][f][g][h]=i',
    'a=100%+off&b=%E2%9C%93',
    'a=%E0%A4%A&b=%zz',
    '__proto__[x]=1&b=2',
    'constructor[prototype][x]=1&b=2',
    'toString=1&b=2',
    'a[hasOwnProperty]=1&a[c]=2',
    'a&b=',
    'a==b',
  ];

  for (const input of parseCases) {
    it(`parse(${JSON.stringify(input)})`, () => {
      expect(parse(input)).toEqual(qs.parse(input, { duplicates: 'combine' }));
    });
  }

  it('parse with allowDots matches', () => {
    for (const input of ['a.b=c', 'a.b.c=d&a.e=f', 'a[b].c=d', '__proto__.x=1']) {
      expect(parse(input, { allowDots: true })).toEqual(qs.parse(input, { allowDots: true }));
    }
  });

  it('parse with iso-8859-1 and the charset sentinel matches', () => {
    for (const input of ['utf8=%26%2310003%3B&a=%E4', 'utf8=%E2%9C%93&a=%C3%A4']) {
      expect(parse(input, { charsetSentinel: true })).toEqual(
        qs.parse(input, { charsetSentinel: true })
      );
    }
    expect(parse('a=%E4', { charset: 'iso-8859-1' })).toEqual(
      qs.parse('a=%E4', { charset: 'iso-8859-1' })
    );
  });

  it('stringify of flat and nested data matches (encodeValuesOnly)', () => {
    const flatArb = fc.dictionary(
      keyArb,
      fc.oneof(valueArb, fc.array(valueArb, { minLength: 1, maxLength: 4 })),
      { minKeys: 1 }
    );
    for (const arrayFormat of ['repeat', 'brackets', 'indices', 'comma'] as const) {
      fc.assert(
        fc.property(flatArb, (obj) => {
          expect(stringify(obj, { arrayFormat, encodeValuesOnly: true })).toBe(
            qs.stringify(obj, { arrayFormat, encodeValuesOnly: true })
          );
        }),
        { numRuns: 100 }
      );
    }
    const nested = { a: { b: { c: 'd e' } }, f: [{ g: 'h' }, { g: 'i' }], j: new Date(0), k: null };
    expect(stringify(nested, { arrayFormat: 'indices', encodeValuesOnly: true })).toBe(
      qs.stringify(nested, { arrayFormat: 'indices', encodeValuesOnly: true })
    );
    expect(stringify({ a: 'ä☺' }, { charset: 'iso-8859-1' })).toBe(
      qs.stringify({ a: 'ä☺' }, { charset: 'iso-8859-1' })
    );
    expect(stringify({ a: null, b: 'x' }, { skipNulls: true })).toBe(
      qs.stringify({ a: null, b: 'x' }, { skipNulls: true })
    );
    expect(stringify({ a: null }, { strictNullHandling: true })).toBe(
      qs.stringify({ a: null }, { strictNullHandling: true })
    );
  });
});
