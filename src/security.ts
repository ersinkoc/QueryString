import { type SecurityOptions, type ParsedQuery, type ParseOptions } from './types';
import { getDepth, hasOwn } from './utils/object';
import { parse } from './parser';

// Every pattern must run in linear time: these are applied to untrusted input. Patterns such as
// `<script[^>]*>.*?<\/script>` or `on\w+\s*=` backtrack quadratically on inputs like
// '<script'.repeat(n) or 'on'.repeat(n).
const XSS_PATTERNS = [
  /<script\b/i,
  /<iframe\b/i,
  /javascript:/i,
  /\bon\w+\s*=/i,
  /<embed\b/i,
  /<object\b/i,
  /<link\b/i,
  /<style\b/i,
  /vbscript:/i,
  /data:[^,]{0,256},/i,
];

const SQL_INJECTION_PATTERNS = [
  /\b(union|select|insert|update|delete|drop|create|alter|exec|execute)\b/gi,
  /(-{2}|\/\*|\*\/)/g,
  /[';]/g, // Remove quotes and semicolons
];

export function sanitizeInput(input: string, options: { aggressive?: boolean } = {}): string {
  if (!input || typeof input !== 'string') {
    return input;
  }

  let sanitized = input;

  // Remove script tags but keep their text (it is HTML-escaped below).
  sanitized = sanitized.replace(/<\/?script\b[^<>]*>/gi, '');

  // Remove other dangerous elements completely
  sanitized = removeElements(sanitized, 'iframe');
  sanitized = removeElements(sanitized, 'style');
  sanitized = sanitized.replace(/<embed\b[^<>]*>/gi, '');
  sanitized = sanitized.replace(/<object\b[^<>]*>/gi, '');
  sanitized = sanitized.replace(/<link\b[^<>]*>/gi, '');

  // Remove javascript: and vbscript: prefixes
  sanitized = sanitized.replace(/javascript:/gi, '');
  sanitized = sanitized.replace(/vbscript:/gi, '');
  sanitized = sanitized.replace(/data:text\/html/gi, '');

  // Remove event handlers and their values completely
  sanitized = sanitized.replace(/\bon\w+\s*=\s*[^>\s]*/gi, '');

  if (options.aggressive) {
    for (const pattern of SQL_INJECTION_PATTERNS) {
      sanitized = sanitized.replace(pattern, '');
    }
  }

  sanitized = sanitized
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#x27;')
    .replace(/\//g, '&#x2F;');

  return sanitized;
}

/** Removes `<tag ...>...</tag>` elements (case-insensitive) in linear time. */
function removeElements(input: string, tag: string): string {
  const lower = input.toLowerCase();
  const open = `<${tag}`;
  const close = `</${tag}>`;
  let out = '';
  let pos = 0;
  for (;;) {
    let start = lower.indexOf(open, pos);
    // Require a tag boundary after the name (`<iframe>` / `<iframe ...`, not `<iframes`).
    while (start !== -1 && /[a-z0-9]/.test(lower.charAt(start + open.length))) {
      start = lower.indexOf(open, start + 1);
    }
    if (start === -1) break;
    const openEnd = lower.indexOf('>', start);
    if (openEnd === -1) break;
    const end = lower.indexOf(close, openEnd);
    if (end === -1) break;
    out += input.slice(pos, start);
    pos = end + close.length;
  }
  return out + input.slice(pos);
}

export function validateSecurity(
  obj: ParsedQuery,
  options: SecurityOptions = {}
): { valid: boolean; errors: string[] } {
  const { maxKeys = 1000, maxDepth = 10, allowPrototypes = false, sanitize = true } = options;

  const errors: string[] = [];

  const keyCount = countKeys(obj);
  if (keyCount > maxKeys) {
    errors.push(`Too many keys: ${keyCount} (max: ${maxKeys})`);
  }

  const depth = getDepth(obj);
  if (depth > maxDepth) {
    errors.push(`Object too deep: ${depth} levels (max: ${maxDepth})`);
  }

  if (!allowPrototypes && hasPrototypePollution(obj)) {
    errors.push('Prototype pollution detected');
  }

  if (sanitize) {
    const xssVulnerabilities = detectXSS(obj);
    if (xssVulnerabilities.length > 0) {
      errors.push(`XSS vulnerabilities detected in keys: ${xssVulnerabilities.join(', ')}`);
    }
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

export function countKeys(obj: unknown, count = 0): number {
  if (!obj || typeof obj !== 'object') {
    return count;
  }

  if (Array.isArray(obj)) {
    for (const item of obj) {
      count = countKeys(item, count);
    }
  } else {
    for (const key in obj) {
      if (hasOwn(obj, key)) {
        count++;
        count = countKeys((obj as Record<string, unknown>)[key], count);
      }
    }
  }

  return count;
}

export function hasPrototypePollution(obj: unknown): boolean {
  if (!obj || typeof obj !== 'object') {
    return false;
  }

  const dangerousKeys = ['__proto__', 'constructor', 'prototype'];

  if (Array.isArray(obj)) {
    for (const item of obj) {
      if (hasPrototypePollution(item)) {
        return true;
      }
    }
  } else {
    // Check for prototype pollution by looking for dangerous properties in prototype chain
    const proto = Object.getPrototypeOf(obj) as Record<string, unknown> | null;
    if (proto && proto !== Object.prototype) {
      // If the prototype has been modified, check for dangerous properties
      const protoProps = Object.getOwnPropertyNames(proto);
      for (const prop of protoProps) {
        if (prop !== 'constructor' && typeof proto[prop] !== 'function') {
          return true; // Non-constructor property in prototype indicates pollution
        }
      }
    }

    // Check own properties for dangerous keys (including non-enumerable ones)
    const allKeys = Object.getOwnPropertyNames(obj);
    for (const key of allKeys) {
      if (dangerousKeys.includes(key)) {
        return true;
      }
      if (hasPrototypePollution((obj as Record<string, unknown>)[key])) {
        return true;
      }
    }
  }

  return false;
}

export function detectXSS(obj: unknown, path = ''): string[] {
  const vulnerabilities: string[] = [];

  if (!obj || typeof obj !== 'object') {
    if (typeof obj === 'string' && containsXSS(obj)) {
      vulnerabilities.push(path);
    }
    return vulnerabilities;
  }

  if (Array.isArray(obj)) {
    for (let i = 0; i < obj.length; i++) {
      vulnerabilities.push(...detectXSS(obj[i], `${path}[${i}]`));
    }
  } else {
    for (const key in obj) {
      if (hasOwn(obj, key)) {
        const newPath = path ? `${path}.${key}` : key;
        if (containsXSS(key)) {
          vulnerabilities.push(`${newPath} (key)`);
        }
        vulnerabilities.push(...detectXSS((obj as Record<string, unknown>)[key], newPath));
      }
    }
  }

  return vulnerabilities;
}

function containsXSS(str: string): boolean {
  if (typeof str !== 'string') {
    return false;
  }

  for (const pattern of XSS_PATTERNS) {
    if (pattern.test(str)) {
      return true;
    }
  }

  return false;
}

export function secureStringify(obj: unknown, options: SecurityOptions = {}): string {
  let processedObj = obj;

  if (options.sanitize) {
    // First sanitize the object
    processedObj = sanitizeObjectData(obj);
  }

  // Then validate the processed object
  const validation = validateSecurity(processedObj as ParsedQuery, options);

  if (!validation.valid) {
    throw new Error(`Security validation failed: ${validation.errors.join(', ')}`);
  }

  return JSON.stringify(processedObj);
}

function sanitizeObjectData(obj: unknown): unknown {
  // Only text can carry markup: strings are sanitized, every other primitive is kept as it is.
  if (typeof obj === 'string') {
    return sanitizeInput(obj);
  }
  if (obj === null || typeof obj !== 'object') {
    return obj;
  }

  if (Array.isArray(obj)) {
    return obj.map((item) => sanitizeObjectData(item));
  }

  // A Date (parseDates) holds no text to sanitize; walking its (non-existent) keys would turn it into {}.
  if (obj instanceof Date) {
    return obj;
  }

  const sanitized: Record<string, unknown> = {};
  for (const key in obj) {
    if (hasOwn(obj, key)) {
      const sanitizedKey = sanitizeInput(key);
      sanitized[sanitizedKey] = sanitizeObjectData((obj as Record<string, unknown>)[key]);
    }
  }

  return sanitized;
}

type Parser = (input: string, options?: ParseOptions) => ParsedQuery;

/**
 * Creates a parser that validates its result. Call it as `createSecureParser(options)` (uses the
 * built-in `parse`, like `querystring.createSecureParser(options)`) or
 * `createSecureParser(baseParser, options)` to wrap another parser.
 */
export function createSecureParser(securityOptions?: SecurityOptions): Parser;
export function createSecureParser(baseParser: Parser, securityOptions?: SecurityOptions): Parser;
export function createSecureParser(
  parserOrOptions?: Parser | SecurityOptions,
  maybeOptions: SecurityOptions = {}
): Parser {
  const baseParser: Parser = typeof parserOrOptions === 'function' ? parserOrOptions : parse;
  const securityOptions: SecurityOptions =
    typeof parserOrOptions === 'function' ? maybeOptions : (parserOrOptions ?? {});
  return function secureParser(input: string, options?: ParseOptions): ParsedQuery {
    // The parser silently drops `__proto__` (and Object.prototype names such as `constructor`)
    // segments, so look for them in the raw keys to report the attempt instead of hiding it.
    // With `sanitize: true` such keys are dropped silently, as before.
    if (
      !securityOptions.allowPrototypes &&
      !securityOptions.sanitize &&
      typeof input === 'string' &&
      hasDangerousKey(input, options)
    ) {
      throw new Error('Security validation failed: Prototype pollution detected');
    }

    let result = baseParser(input, options);

    // Check the depth first (iteratively): the other checks and the sanitizer recurse, so an
    // input nested far beyond the limit would overflow the stack before being reported.
    const maxDepth = securityOptions.maxDepth ?? 10;
    const depth = getDepth(result);
    if (depth > maxDepth) {
      throw new Error(
        `Security validation failed: Object too deep: ${depth} levels (max: ${maxDepth})`
      );
    }

    if (securityOptions.sanitize) {
      result = sanitizeObjectData(result) as ParsedQuery;
    }

    const validation = validateSecurity(result, securityOptions);

    if (!validation.valid) {
      throw new Error(`Security validation failed: ${validation.errors.join(', ')}`);
    }

    return result;
  };
}
const DANGEROUS_SEGMENT = /(?:^|[[\].])(?:__proto__|constructor|prototype)(?:$|[[\].])/;

function hasDangerousKey(input: string, options?: ParseOptions): boolean {
  const delimiter = options?.delimiter ?? '&';
  for (const pair of input.split(delimiter)) {
    const equalIndex = pair.indexOf('=');
    const rawKey = equalIndex === -1 ? pair : pair.slice(0, equalIndex);
    let key = rawKey;
    try {
      key = decodeURIComponent(rawKey.replace(/\+/g, ' '));
    } catch {
      // keep the raw key
    }
    if (DANGEROUS_SEGMENT.test(key)) {
      return true;
    }
  }
  return false;
}
