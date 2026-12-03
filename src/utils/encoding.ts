const hexTable = ((): string[] => {
  const array: string[] = [];
  for (let i = 0; i < 256; ++i) {
    array.push('%' + ((i < 16 ? '0' : '') + i.toString(16)).toUpperCase());
  }
  return array;
})();

export type Charset = 'utf-8' | 'iso-8859-1';

function isUnreserved(c: number, allowBrackets: boolean): boolean {
  return (
    c === 0x2d || // -
    c === 0x2e || // .
    c === 0x5f || // _
    c === 0x7e || // ~
    (allowBrackets && (c === 0x5b || c === 0x5d)) || // [ ]
    (c >= 0x30 && c <= 0x39) || // 0-9
    (c >= 0x41 && c <= 0x5a) || // A-Z
    (c >= 0x61 && c <= 0x7a) // a-z
  );
}

/**
 * Percent-encodes a string.
 *
 * - `RFC3986` (default) leaves only unreserved characters (`A-Z a-z 0-9 - . _ ~`) as-is and encodes
 *   spaces as `%20`; `RFC1738` encodes spaces as `+`.
 * - With `charset: 'utf-8'` (default) characters are encoded as UTF-8 bytes. Lone surrogates are
 *   encoded as U+FFFD (`%EF%BF%BD`), like `URLSearchParams` and `TextEncoder`.
 * - With `charset: 'iso-8859-1'` characters up to U+00FF are encoded as a single byte and any other
 *   character as an encoded numeric entity (`%26%23<code point>%3B`), like `qs`.
 */
export function encode(
  str: string,
  format: 'RFC1738' | 'RFC3986' = 'RFC3986',
  allowBrackets = false,
  charset: Charset = 'utf-8'
): string {
  const string = typeof str === 'string' ? str : String(str);

  if (string.length === 0) {
    return string;
  }

  const out: string[] = [];
  for (let i = 0; i < string.length; ++i) {
    let c = string.charCodeAt(i);

    if (isUnreserved(c, allowBrackets)) {
      out.push(string[i]!);
      continue;
    }

    if (c === 0x20 && format === 'RFC1738') {
      out.push('+');
      continue;
    }

    if (c < 0x80) {
      out.push(hexTable[c]!);
      continue;
    }

    if (charset === 'iso-8859-1') {
      if (c <= 0xff) {
        out.push(hexTable[c]!);
        continue;
      }
      const codePoint = string.codePointAt(i) as number;
      if (codePoint > 0xffff) {
        i += 1;
      }
      out.push(`%26%23${codePoint}%3B`);
      continue;
    }

    if (c < 0x800) {
      out.push(hexTable[0xc0 | (c >> 6)]! + hexTable[0x80 | (c & 0x3f)]!);
      continue;
    }

    if (c >= 0xd800 && c <= 0xdbff && i + 1 < string.length) {
      const next = string.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        i += 1;
        c = 0x10000 + (((c & 0x3ff) << 10) | (next & 0x3ff));
        out.push(
          hexTable[0xf0 | (c >> 18)]! +
            hexTable[0x80 | ((c >> 12) & 0x3f)]! +
            hexTable[0x80 | ((c >> 6) & 0x3f)]! +
            hexTable[0x80 | (c & 0x3f)]!
        );
        continue;
      }
    }

    if (c >= 0xd800 && c <= 0xdfff) {
      // Lone surrogate: not representable in UTF-8, emit U+FFFD REPLACEMENT CHARACTER.
      c = 0xfffd;
    }

    out.push(
      hexTable[0xe0 | (c >> 12)]! +
        hexTable[0x80 | ((c >> 6) & 0x3f)]! +
        hexTable[0x80 | (c & 0x3f)]!
    );
  }

  return out.join('');
}

const PERCENT_RUN = /(?:%[0-9A-Fa-f]{2})+/g;

/**
 * Decodes a `application/x-www-form-urlencoded` component: `+` becomes a space and `%XX` escapes are
 * decoded. Never throws: malformed escapes (`%`, `%2`, `%ZZ`, invalid UTF-8 byte sequences) are kept
 * as written while valid escapes around them are still decoded.
 */
export function decode(str: string, charset: Charset = 'utf-8'): string {
  if (!str || str.length === 0) {
    return str;
  }

  const withSpaces = str.indexOf('+') === -1 ? str : str.replace(/\+/g, ' ');

  if (withSpaces.indexOf('%') === -1) {
    return withSpaces;
  }

  if (charset === 'iso-8859-1') {
    return withSpaces.replace(/%[0-9A-Fa-f]{2}/g, (m) =>
      String.fromCharCode(parseInt(m.slice(1), 16))
    );
  }

  try {
    return decodeURIComponent(withSpaces);
  } catch {
    return withSpaces.replace(PERCENT_RUN, decodePercentRun);
  }
}

function decodePercentRun(run: string): string {
  try {
    return decodeURIComponent(run);
  } catch {
    return decodeUtf8Lenient(run);
  }
}

/**
 * Decodes a run of `%XX` escapes as UTF-8 in linear time. Bytes that do not form a valid UTF-8
 * sequence (stray continuation bytes, truncated or overlong sequences, surrogates) are kept as written.
 */
function decodeUtf8Lenient(run: string): string {
  const count = run.length / 3;
  const bytes: number[] = new Array<number>(count);
  for (let i = 0; i < count; i++) {
    bytes[i] = parseInt(run.slice(i * 3 + 1, i * 3 + 3), 16);
  }

  let out = '';
  let i = 0;
  while (i < count) {
    const b0 = bytes[i]!;
    let needed = 0;
    let min = 0;
    let codePoint = 0;
    if (b0 < 0x80) {
      out += String.fromCharCode(b0);
      i += 1;
      continue;
    } else if (b0 >= 0xc2 && b0 <= 0xdf) {
      needed = 1;
      min = 0x80;
      codePoint = b0 & 0x1f;
    } else if (b0 >= 0xe0 && b0 <= 0xef) {
      needed = 2;
      min = 0x800;
      codePoint = b0 & 0x0f;
    } else if (b0 >= 0xf0 && b0 <= 0xf4) {
      needed = 3;
      min = 0x10000;
      codePoint = b0 & 0x07;
    }

    let valid = needed > 0 && i + needed < count;
    if (valid) {
      for (let k = 1; k <= needed; k++) {
        const b = bytes[i + k];
        if (b === undefined || (b & 0xc0) !== 0x80) {
          valid = false;
          break;
        }
        codePoint = (codePoint << 6) | (b & 0x3f);
      }
    }
    if (
      valid &&
      (codePoint < min || codePoint > 0x10ffff || (codePoint >= 0xd800 && codePoint <= 0xdfff))
    ) {
      valid = false;
    }

    if (valid) {
      out += String.fromCodePoint(codePoint);
      i += needed + 1;
    } else {
      out += run.slice(i * 3, i * 3 + 3);
      i += 1;
    }
  }
  return out;
}

export function isNonASCII(str: string): boolean {
  for (let i = 0; i < str.length; ++i) {
    if (str.charCodeAt(i) > 0x7f) {
      return true;
    }
  }
  return false;
}

export function interpretNumericEntities(str: string): string {
  return str.replace(/&#(\d{1,7});/g, (match, entity: string) => {
    const code = parseInt(entity, 10);
    return code <= 0x10ffff ? String.fromCodePoint(code) : match;
  });
}

export function parseArrayValue(
  val: string,
  options: { parseNumbers?: boolean; parseBooleans?: boolean }
): string | number | boolean {
  if (options.parseNumbers) {
    const numVal = Number(val);
    // Parse as number if it's a valid number and not an empty/whitespace string
    if (!Number.isNaN(numVal) && val.trim() !== '') {
      return numVal;
    }
  }

  if (options.parseBooleans) {
    if (val === 'true') return true;
    if (val === 'false') return false;
  }

  return val;
}

export function isValidDate(date: unknown): date is Date {
  return date instanceof Date && !isNaN(date.getTime());
}

/**
 * False when `str` starts with a `YYYY-MM-DD` that is not a real calendar day
 * (`2024-02-30`, `2023-02-29`): `new Date()` would roll it over into the next month.
 */
export function hasRealCalendarDay(str: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(str);
  if (!match) {
    return true;
  }
  const month = Number(match[2]);
  const day = Number(match[3]);
  // Day 0 of the next month is the last day of this one (setUTCFullYear: no 19xx mapping of years < 100).
  const lastDay = new Date(0);
  lastDay.setUTCFullYear(Number(match[1]), month, 0);
  const daysInMonth = lastDay.getUTCDate();
  return month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth;
}

export function tryParseDate(str: string): Date | string {
  if (!/^\d{4}-\d{2}-\d{2}/.test(str) || !hasRealCalendarDay(str)) {
    return str;
  }

  const date = new Date(str);
  return isValidDate(date) ? date : str;
}

export function getSafeKey(key: string, allowDots: boolean): string {
  if (!allowDots) {
    return key;
  }

  return key.replace(/\.([^.[]+)/g, '[$1]');
}

export function compact<T>(array: (T | undefined | null)[]): T[] {
  const result: T[] = [];
  for (const item of array) {
    if (item !== undefined && item !== null) {
      result.push(item);
    }
  }
  return result;
}
