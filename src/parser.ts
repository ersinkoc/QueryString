import { type ParseOptions, type ParsedQuery, type QueryValue, type ArrayFormat } from './types';
import {
  decode,
  parseArrayValue,
  tryParseDate,
  interpretNumericEntities,
  type Charset,
} from './utils/encoding';
import { hasOwn } from './utils/object';
import { parseArrayFormat, combineArrayValues } from './utils/array';

type ResolvedParseOptions = Required<Omit<ParseOptions, 'decoder'>> & {
  decoder: NonNullable<ParseOptions['decoder']>;
};

const defaults: ResolvedParseOptions = {
  delimiter: '&',
  depth: 5,
  arrayFormat: 'repeat',
  arrayFormatSeparator: ',',
  arrayLimit: 20,
  decode: true,
  decoder: (str: string, _defaultDecoder: (str: string) => string, charset: Charset): string =>
    decode(str, charset),
  charset: 'utf-8',
  charsetSentinel: false,
  interpretNumericEntities: false,
  parameterLimit: 1000,
  parseArrays: true,
  allowDots: false,
  plainObjects: false,
  allowPrototypes: false,
  allowSparse: false,
  strictNullHandling: false,
  comma: false,
  commaRoundTrip: false,
  ignoreQueryPrefix: false,
  duplicates: 'combine',
  parseNumbers: false,
  parseBooleans: false,
  parseDates: false,
  typeCoercion: false,
};

const UTF8_SENTINEL = 'utf8=%E2%9C%93';
const ISO_SENTINEL = 'utf8=%26%2310003%3B';
const SPLIT_FORMATS: ReadonlySet<ArrayFormat> = new Set<ArrayFormat>([
  'comma',
  'separator',
  'bracket-separator',
]);

type Container = Record<string, unknown> | unknown[];

interface AssignOptions {
  arrayLimit: number;
  parseArrays: boolean;
  plainObjects: boolean;
  allowPrototypes: boolean;
  duplicates: 'combine' | 'first' | 'last';
}

export function parse(input: string, options?: ParseOptions): ParsedQuery {
  const opts: ResolvedParseOptions = { ...defaults };
  if (options) {
    for (const key of Object.keys(options) as Array<keyof ParseOptions>) {
      if (options[key] !== undefined) {
        (opts as unknown as Record<string, unknown>)[key] = options[key];
      }
    }
  }
  // `comma: true` (qs-compatible) selects the comma format when no arrayFormat is given.
  if (options?.arrayFormat === undefined && opts.comma) {
    opts.arrayFormat = 'comma';
  }
  const {
    delimiter,
    depth,
    arrayFormat,
    arrayFormatSeparator,
    decode: shouldDecode,
    decoder,
    charsetSentinel,
    interpretNumericEntities: shouldInterpretNumericEntities,
    parameterLimit,
    parseArrays,
    allowDots,
    plainObjects,
    allowSparse,
    strictNullHandling,
    ignoreQueryPrefix,
    parseNumbers,
    parseBooleans,
    parseDates,
    typeCoercion,
  } = opts;

  const result: ParsedQuery = plainObjects ? (Object.create(null) as ParsedQuery) : {};

  if (!input || typeof input !== 'string') {
    return result;
  }

  let queryString = input;

  if (ignoreQueryPrefix && queryString.charAt(0) === '?') {
    queryString = queryString.slice(1);
  }

  // Split at most parameterLimit + 1 times so huge inputs are rejected without building huge arrays.
  const limit = Number.isFinite(parameterLimit) && parameterLimit >= 0 ? parameterLimit : Infinity;
  const pairs =
    limit === Infinity ? queryString.split(delimiter) : queryString.split(delimiter, limit + 1);

  if (pairs.length > limit) {
    throw new Error(`Parameter limit exceeded. Maximum allowed: ${parameterLimit}`);
  }

  let charset: Charset = opts.charset;
  let skipIndex = -1;
  if (charsetSentinel) {
    for (let i = 0; i < pairs.length; i++) {
      if (pairs[i] === UTF8_SENTINEL) {
        charset = 'utf-8';
        skipIndex = i;
        break;
      }
      if (pairs[i] === ISO_SENTINEL) {
        charset = 'iso-8859-1';
        skipIndex = i;
        break;
      }
    }
  }

  const coercion =
    typeof typeCoercion === 'object' && typeCoercion !== null
      ? typeCoercion
      : {
          numbers: typeCoercion === true || parseNumbers,
          booleans: typeCoercion === true || parseBooleans,
          dates: typeCoercion === true || parseDates,
        };

  const decodeComponent = (str: string): string =>
    shouldDecode ? decoder(str, (s: string): string => decode(s, charset), charset) : str;

  const assignOptions: AssignOptions = {
    arrayLimit: opts.arrayLimit,
    parseArrays,
    plainObjects,
    allowPrototypes: opts.allowPrototypes,
    duplicates: opts.duplicates,
  };

  for (let i = 0; i < pairs.length; i++) {
    const pair = pairs[i];

    if (!pair || i === skipIndex) {
      continue;
    }

    const equalIndex = pair.indexOf('=');
    const rawKey = equalIndex === -1 ? pair : pair.slice(0, equalIndex);
    const rawValue = equalIndex === -1 ? null : pair.slice(equalIndex + 1);

    const key = decodeComponent(rawKey);

    let value: QueryValue;
    if (rawValue === null) {
      value = strictNullHandling ? null : '';
    } else if (parseArrays && SPLIT_FORMATS.has(arrayFormat)) {
      // Split before decoding so an encoded separator inside a value (e.g. %2C) stays part of the value.
      const separator = arrayFormat === 'comma' ? ',' : arrayFormatSeparator;
      const parts =
        separator && rawValue.includes(separator) ? rawValue.split(separator) : [rawValue];
      const decoded = parts.map((part) => finishValue(decodeComponent(part)));
      value = decoded.length === 1 ? decoded[0] : (decoded as QueryValue);
    } else {
      const decoded = decodeComponent(rawValue);
      if (parseArrays && arrayFormat === 'json') {
        const parsed = parseArrayFormat(key, decoded, 'json');
        if (Array.isArray(parsed)) {
          value = parsed;
          assign(result, splitKey(key, allowDots, depth), value, assignOptions);
          continue;
        }
      }
      value = finishValue(decoded);
    }

    assign(result, splitKey(key, allowDots, depth), value, assignOptions);
  }

  if (parseArrays && !allowSparse) {
    compactSparseArrays(result);
  }

  return result;

  function finishValue(val: string): QueryValue {
    let out: string = val;
    if (shouldInterpretNumericEntities && charset === 'iso-8859-1') {
      out = interpretNumericEntities(out);
    }
    let parsed: QueryValue = out;
    if (coercion.numbers || coercion.booleans) {
      parsed = parseArrayValue(out, {
        parseNumbers: coercion.numbers,
        parseBooleans: coercion.booleans,
      });
    }
    if (coercion.dates && typeof parsed === 'string') {
      const date = tryParseDate(parsed);
      if (date instanceof Date) {
        parsed = date as unknown as QueryValue;
      }
    }
    return parsed;
  }
}

/**
 * Splits a decoded key into path segments, `qs`-style: `a[b][c]` -> ['a', 'b', 'c'].
 * Segments beyond `depth` are kept as one literal key (`a[b][c]` with depth 1 -> ['a', 'b', '[c]']).
 * A trailing `[]` is returned as an empty last segment (array append).
 */
function splitKey(key: string, allowDots: boolean, depth: number): string[] {
  const normalized = allowDots ? key.replace(/\.([^.[]+)/g, '[$1]') : key;
  const maxDepth = Number.isFinite(depth) ? Math.max(0, Math.floor(depth)) : Infinity;
  const first = maxDepth > 0 ? normalized.indexOf('[') : -1;
  const closing = first === -1 ? -1 : normalized.indexOf(']', first);

  if (first === -1 || closing === -1) {
    return [normalized];
  }

  const segments: string[] = [];
  const root = normalized.slice(0, first);
  if (root) {
    segments.push(root);
  }

  const child = /\[([^[\]]*)\]/g;
  child.lastIndex = first;
  let count = 0;
  let match: RegExpExecArray | null;
  while (count < maxDepth && (match = child.exec(normalized)) !== null) {
    segments.push(match[1]!);
    count++;
  }

  if (count >= maxDepth) {
    const rest = child.exec(normalized);
    if (rest !== null) {
      segments.push(normalized.slice(rest.index));
    }
  }

  // Empty segments only carry meaning at the end (`a[]`); drop the others (`a[][b]` -> a.b).
  return segments.filter((segment, index) => segment !== '' || index === segments.length - 1);
}

function isArrayIndex(segment: string, options: AssignOptions): boolean {
  if (!options.parseArrays || !/^(?:0|[1-9]\d*)$/.test(segment)) {
    return false;
  }
  return Number(segment) < options.arrayLimit;
}

function isSafeKey(segment: string, options: AssignOptions): boolean {
  if (segment === '__proto__') {
    return false;
  }
  return options.plainObjects || options.allowPrototypes || !hasOwn(Object.prototype, segment);
}

function createObject(plainObjects: boolean): Record<string, unknown> {
  return plainObjects ? (Object.create(null) as Record<string, unknown>) : {};
}

function arrayToObject(array: unknown[], plainObjects: boolean): Record<string, unknown> {
  const obj = createObject(plainObjects);
  for (let i = 0; i < array.length; i++) {
    if (i in array) {
      obj[i] = array[i];
    }
  }
  return obj;
}

function isContainer(value: unknown): value is Container {
  return typeof value === 'object' && value !== null && !(value instanceof Date);
}

function assign(
  result: ParsedQuery,
  segments: string[],
  value: QueryValue,
  options: AssignOptions
): void {
  let keys = segments;
  let append = false;
  if (keys.length > 1 && keys[keys.length - 1] === '') {
    keys = keys.slice(0, -1);
    append = options.parseArrays;
  }

  for (const key of keys) {
    if (!isSafeKey(key, options)) {
      return;
    }
  }

  let target: Container = result;

  for (let i = 0; i < keys.length; i++) {
    const key = keys[i]!;
    const isLast = i === keys.length - 1;

    if (isLast) {
      setValue(target, key, value, append, options);
      return;
    }

    const nextKey = keys[i + 1]!;
    const wantsArray = isArrayIndex(nextKey, options);
    let child = hasOwn(target, key) ? (target as Record<string, unknown>)[key] : undefined;

    if (!isContainer(child)) {
      if (child !== undefined && options.duplicates === 'first') {
        // A scalar already lives here: keep the first value, drop the nested one.
        return;
      }
      child = wantsArray ? [] : createObject(options.plainObjects);
      (target as Record<string, unknown>)[key] = child;
    } else if (Array.isArray(child) && !wantsArray) {
      // Non-index (or over-limit index) key under an array: switch to an object to keep both.
      child = arrayToObject(child, options.plainObjects);
      (target as Record<string, unknown>)[key] = child;
    }

    target = child as Container;
  }
}

function setValue(
  target: Container,
  key: string,
  value: QueryValue,
  append: boolean,
  options: AssignOptions
): void {
  const record = target as Record<string, unknown>;
  const exists = hasOwn(target, key);
  const existing = exists ? record[key] : undefined;

  if (append) {
    if (!exists) {
      record[key] = Array.isArray(value) ? value : [value];
    } else if (isContainer(existing) && !Array.isArray(existing)) {
      // `a[b]=1&a[]=2`: the array-append lands at the next free numeric key.
      let index = 0;
      while (hasOwn(existing, String(index))) index++;
      existing[index] = value;
    } else {
      record[key] = combineArrayValues(existing as QueryValue, value);
    }
    return;
  }

  if (!exists || options.duplicates === 'last') {
    record[key] = value;
    return;
  }

  if (options.duplicates === 'first') {
    return;
  }

  if (isContainer(existing) && !Array.isArray(existing)) {
    // Keep the nested object (`a[b]=1&a=2`) rather than mixing it into an array.
    return;
  }

  record[key] = combineArrayValues(existing as QueryValue, value);
}

function compactSparseArrays(root: Container): void {
  // Iterative walk: user-chosen `depth` can be large, so avoid recursion.
  const stack: Container[] = [root];
  while (stack.length > 0) {
    const record = stack.pop() as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      let child = record[key];
      if (Array.isArray(child)) {
        for (let i = 0; i < child.length; i++) {
          if (!(i in child)) {
            child = child.filter(() => true);
            record[key] = child;
            break;
          }
        }
      }
      if (isContainer(child)) {
        stack.push(child);
      }
    }
  }
}

export function parseUrl(url: string, options?: ParseOptions): { url: string; query: ParsedQuery } {
  if (!url || typeof url !== 'string') {
    return { url: '', query: parse('', options) };
  }

  const queryIndex = url.indexOf('?');
  const hashIndex = url.indexOf('#');

  if (queryIndex === -1 || (hashIndex !== -1 && hashIndex < queryIndex)) {
    return { url: hashIndex === -1 ? url : url.slice(0, hashIndex), query: parse('', options) };
  }

  const baseUrl = url.slice(0, queryIndex);
  const queryString =
    hashIndex === -1 ? url.slice(queryIndex + 1) : url.slice(queryIndex + 1, hashIndex);
  const query = parse(queryString, options);

  return { url: baseUrl, query };
}
