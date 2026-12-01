import { describe, it, expect } from 'vitest';
// The README TypeScript example must compile (checked by `npm run typecheck`) and run.
import querystring, { q, schema } from '../../src';

describe('README TypeScript example', () => {
  it('parses into typed, validated data', () => {
    const searchParams = schema({
      q: q.string(),
      page: q.number().default(1),
      filters: q
        .object()
        .shape({
          category: q.string(),
        })
        .optional(),
    });

    const params = searchParams.parse(querystring.parse('q=shoes&page=2&filters[category]=sport'));
    const text: string = params.q;
    const page: number = params.page;
    expect(text).toBe('shoes');
    expect(page).toBe(2);
    expect(params.filters?.category).toBe('sport');
  });
});
