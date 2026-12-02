import { type StringifyOptions, type ArrayFormat } from './types';
import { encode, isValidDate } from './utils/encoding';
import { isObject, hasOwn } from './utils/object';

type Charset = 'utf-8' | 'iso-8859-1';

const defaults: Omit<Required<StringifyOptions>, 'encoder' | 'filter' | 'sort'> & {
  encoder?: StringifyOptions['encoder'];
  filter?: StringifyOptions['filter'];
  sort?: StringifyOptions['sort'];
} = {
  delimiter: '&',
  strictNullHandling: false,
  skipNulls: false,
  encode: true,
  encoder: undefined,
  filter: undefined,
  arrayFormat: 'repeat',
  arrayFormatSeparator: ',',
  indices: false,
  sort: undefined,
  serializeDate: (date: Date) => date.toISOString(),
  format: 'RFC3986',
  encodeValuesOnly: false,
  addQueryPrefix: false,
  allowDots: false,
  charset: 'utf-8',
  charsetSentinel: false,
  comma: false,
  commaRoundTrip: false,
};

interface Context {
  pairs: string[];
  seen: WeakSet<object>;
  strictNullHandling: boolean;
  skipNulls: boolean;
  encodeKey: (str: string) => string;
  encodeValue: (str: string) => string;
  arrayFormat: ArrayFormat;
  arrayFormatSeparator: string;
  commaRoundTrip: boolean;
  serializeDate: (date: Date) => string;
  allowDots: boolean;
  filter?: (prefix: string, value: unknown) => unknown;
}

export function stringify(obj: unknown, options?: StringifyOptions): string {
  if (!obj || typeof obj !== 'object') {
    return '';
  }

  const opts = { ...defaults };
  if (options) {
    for (const key of Object.keys(options) as Array<keyof StringifyOptions>) {
      if (options[key] !== undefined) {
        (opts as Record<string, unknown>)[key] = options[key];
      }
    }
  }

  const {
    delimiter,
    encode: shouldEncode,
    encoder,
    filter,
    sort,
    format,
    encodeValuesOnly,
    addQueryPrefix,
    charsetSentinel,
  } = opts;
  const charset: Charset = opts.charset === 'iso-8859-1' ? 'iso-8859-1' : 'utf-8';

  // `indices: true` (qs-compatible) selects the indices format when no arrayFormat is given.
  // `comma: true` selects the comma format the same way.
  let arrayFormat: ArrayFormat = opts.arrayFormat;
  if (options?.arrayFormat === undefined) {
    if (options?.comma === true) arrayFormat = 'comma';
    else if (options?.indices === true) arrayFormat = 'indices';
  }

  let objToStringify: unknown = obj;

  if (typeof filter === 'function') {
    objToStringify = filter('', obj);
  } else if (Array.isArray(filter)) {
    const filtered: Record<string, unknown> = {};
    for (const key of filter) {
      if (hasOwn(obj, String(key))) {
        filtered[String(key)] = (obj as Record<string, unknown>)[String(key)];
      }
    }
    objToStringify = filtered;
  }

  const makeEncoder = (type: 'key' | 'value'): ((str: string) => string) => {
    if (!shouldEncode || (type === 'key' && encodeValuesOnly)) {
      return (str: string): string => str;
    }
    const allowBrackets = type === 'key';
    const defaultEncoder = (s: string): string => encode(s, format, allowBrackets, charset);
    if (typeof encoder === 'function') {
      return (str: string): string => encoder(str, defaultEncoder, charset, type);
    }
    return defaultEncoder;
  };

  const ctx: Context = {
    pairs: [],
    seen: new WeakSet<object>(),
    strictNullHandling: opts.strictNullHandling,
    skipNulls: opts.skipNulls,
    encodeKey: makeEncoder('key'),
    encodeValue: makeEncoder('value'),
    arrayFormat,
    arrayFormatSeparator: opts.arrayFormatSeparator,
    commaRoundTrip: opts.commaRoundTrip,
    serializeDate: opts.serializeDate,
    allowDots: opts.allowDots,
    filter: typeof filter === 'function' ? filter : undefined,
  };

  if (objToStringify && typeof objToStringify === 'object') {
    ctx.seen.add(objToStringify);
    stringifyObject(objToStringify as Record<string, unknown>, '', ctx);
  }

  const pairs = ctx.pairs;

  if (sort) {
    const sorter =
      typeof sort === 'function' ? sort : (a: string, b: string): number => a.localeCompare(b);
    pairs.sort((a, b): number => sorter(pairKey(a), pairKey(b)));
  }

  let result = pairs.join(delimiter);

  if (charsetSentinel) {
    const charsetPrefix = charset === 'utf-8' ? 'utf8=%E2%9C%93' : 'utf8=%26%2310003%3B';
    result = result ? `${charsetPrefix}${delimiter}${result}` : charsetPrefix;
  }

  if (addQueryPrefix) {
    result = '?' + result;
  }

  return result;
}

function pairKey(pair: string): string {
  const index = pair.indexOf('=');
  return index === -1 ? pair : pair.slice(0, index);
}

function childKey(prefix: string, key: string, allowDots: boolean): string {
  if (!prefix) {
    return key;
  }
  return allowDots ? `${prefix}.${key}` : `${prefix}[${key}]`;
}

function stringifyObject(obj: Record<string, unknown>, prefix: string, ctx: Context): void {
  for (const key of Object.keys(obj)) {
    const fullKey = childKey(prefix, key, ctx.allowDots);
    let value = obj[key];

    if (ctx.filter) {
      value = ctx.filter(fullKey, value);
      if (value === undefined) {
        continue;
      }
    }

    stringifyEntry(fullKey, value, ctx);
  }
}

function isNested(value: unknown): boolean {
  return (
    Array.isArray(value) ||
    (typeof value === 'object' && value !== null && !(value instanceof Date))
  );
}

function stringifyEntry(fullKey: string, value: unknown, ctx: Context): void {
  const { pairs } = ctx;

  if (typeof value === 'function' || typeof value === 'symbol') {
    return;
  }

  if (value === null || value === undefined) {
    if (ctx.skipNulls) {
      return;
    }
    pairs.push(ctx.strictNullHandling ? ctx.encodeKey(fullKey) : `${ctx.encodeKey(fullKey)}=`);
    return;
  }

  if (value instanceof Date) {
    if (isValidDate(value)) {
      pairs.push(`${ctx.encodeKey(fullKey)}=${ctx.encodeValue(ctx.serializeDate(value))}`);
    }
    return;
  }

  if (Array.isArray(value)) {
    stringifyArray(fullKey, value, ctx);
    return;
  }

  if (isObject(value)) {
    // Circular references are skipped.
    if (ctx.seen.has(value)) {
      return;
    }
    ctx.seen.add(value);
    stringifyObject(value, fullKey, ctx);
    ctx.seen.delete(value);
    return;
  }

  // eslint-disable-next-line @typescript-eslint/no-base-to-string -- other values are stringified as 1.x did
  pairs.push(`${ctx.encodeKey(fullKey)}=${ctx.encodeValue(String(value))}`);
}

function stringifyArray(fullKey: string, values: unknown[], ctx: Context): void {
  const { pairs, arrayFormat } = ctx;

  if (values.length === 0) {
    return;
  }

  if (arrayFormat === 'json') {
    pairs.push(`${ctx.encodeKey(fullKey)}=${ctx.encodeValue(JSON.stringify(values))}`);
    return;
  }

  if (ctx.seen.has(values)) {
    return;
  }

  // Arrays holding objects or arrays always use indexed keys (`a[0][b]=1`) so they can be parsed back.
  if (values.some(isNested)) {
    ctx.seen.add(values);
    values.forEach((item, index) => {
      const key = `${fullKey}[${index}]`;
      const filtered = ctx.filter ? ctx.filter(key, item) : item;
      if (filtered !== undefined || !ctx.filter) {
        stringifyEntry(key, filtered, ctx);
      }
    });
    ctx.seen.delete(values);
    return;
  }

  const items: Array<{ index: number; value: string | null }> = [];
  values.forEach((item, index) => {
    if (item === null || item === undefined) {
      if (!ctx.skipNulls) {
        items.push({ index, value: null });
      }
      return;
    }
    if (typeof item === 'function' || typeof item === 'symbol') {
      return;
    }
    if (item instanceof Date) {
      if (isValidDate(item)) {
        items.push({ index, value: ctx.serializeDate(item) });
      }
      return;
    }
    // eslint-disable-next-line @typescript-eslint/no-base-to-string -- other values are stringified as 1.x did
    items.push({ index, value: String(item) });
  });

  if (items.length === 0) {
    return;
  }

  const single = (key: string, value: string | null): string => {
    if (value === null) {
      return ctx.strictNullHandling ? ctx.encodeKey(key) : `${ctx.encodeKey(key)}=`;
    }
    return `${ctx.encodeKey(key)}=${ctx.encodeValue(value)}`;
  };

  const joined = (key: string, separator: string): string =>
    `${ctx.encodeKey(key)}=${items.map((item) => (item.value === null ? '' : ctx.encodeValue(item.value))).join(separator)}`;

  switch (arrayFormat) {
    case 'brackets':
      for (const item of items) pairs.push(single(`${fullKey}[]`, item.value));
      return;
    case 'indices':
      for (const item of items) pairs.push(single(`${fullKey}[${item.index}]`, item.value));
      return;
    case 'comma':
      pairs.push(joined(ctx.commaRoundTrip && items.length === 1 ? `${fullKey}[]` : fullKey, ','));
      return;
    case 'separator':
      pairs.push(joined(fullKey, ctx.arrayFormatSeparator));
      return;
    case 'bracket-separator':
      pairs.push(joined(`${fullKey}[]`, ctx.arrayFormatSeparator));
      return;
    case 'repeat':
    default:
      for (const item of items) pairs.push(single(fullKey, item.value));
      return;
  }
}

export function stringifyUrl(url: string, query: unknown, options?: StringifyOptions): string {
  if (!url || typeof url !== 'string') {
    return '';
  }

  const queryString = stringify(query, { ...options, addQueryPrefix: false });

  if (!queryString) {
    return url;
  }

  const hashIndex = url.indexOf('#');
  const base = hashIndex === -1 ? url : url.slice(0, hashIndex);
  const hash = hashIndex === -1 ? '' : url.slice(hashIndex);

  let separator = '?';
  if (base.indexOf('?') !== -1) {
    separator = base.endsWith('?') || base.endsWith('&') ? '' : '&';
  }
  return `${base}${separator}${queryString}${hash}`;
}
