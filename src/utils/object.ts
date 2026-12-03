import { type QueryValue } from '../types';

export function isObject(obj: unknown): obj is Record<string, unknown> {
  return obj !== null && typeof obj === 'object' && !Array.isArray(obj);
}

export function hasOwn(obj: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

/**
 * Assigns `obj[key] = value` as an own data property. For the key `__proto__` a plain assignment
 * would replace the object's prototype instead, so it is defined explicitly.
 */
export function setOwn<T extends object>(obj: T, key: string, value: unknown): T {
  if (key === '__proto__') {
    Object.defineProperty(obj, key, {
      value,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  } else {
    (obj as Record<string, unknown>)[key] = value;
  }
  return obj;
}

export function merge(
  target: Record<string, QueryValue>,
  source: Record<string, QueryValue>,
  options: { allowPrototypes?: boolean } = {}
): Record<string, QueryValue> {
  if (!source) {
    return target;
  }

  if (!isObject(source)) {
    if (Array.isArray(target)) {
      target.push(source);
    } else if (isObject(target)) {
      if (options.allowPrototypes || hasOwn(source, 'constructor') === false) {
        target[Object.keys(source).length] = source;
      }
    } else {
      return [target, source] as unknown as Record<string, QueryValue>;
    }
    return target;
  }

  if (!isObject(target)) {
    return Object.assign({}, { 0: target }, source);
  }

  const mergeTarget: Record<string, QueryValue> = {};
  for (const key of Object.keys(target)) {
    setOwn(mergeTarget, key, target[key]);
  }

  if (Array.isArray(source) && !Array.isArray(target)) {
    return source;
  }

  Object.keys(source).forEach((key) => {
    const value = source[key];

    if (hasOwn(mergeTarget, key)) {
      const targetValue = mergeTarget[key];
      if (Array.isArray(targetValue) && Array.isArray(value)) {
        mergeTarget[key] = targetValue.concat(value);
      } else if (isObject(targetValue) && isObject(value)) {
        mergeTarget[key] = merge(targetValue, value, options);
      } else {
        mergeTarget[key] = value;
      }
    } else {
      setOwn(mergeTarget, key, value);
    }
  });

  return mergeTarget;
}

export function assignSymbols(
  target: Record<string | symbol, unknown>,
  source: Record<string | symbol, unknown>
): Record<string | symbol, unknown> {
  const symbols = Object.getOwnPropertySymbols(source);
  for (const symbol of symbols) {
    target[symbol] = source[symbol];
  }
  return target;
}

export function toPlainObject(obj: unknown): Record<string, unknown> {
  if (!isObject(obj)) {
    return {};
  }

  const plainObject: Record<string, unknown> = {};

  for (const key in obj) {
    if (hasOwn(obj, key)) {
      plainObject[key] = obj[key];
    }
  }

  return plainObject;
}

export function getDepth(obj: unknown, currentDepth = 0): number {
  // Iterative, so a hostile, deeply nested input cannot overflow the call stack.
  let maxDepth = currentDepth;
  const stack: Array<[unknown, number]> = [[obj, currentDepth]];

  while (stack.length > 0) {
    const [value, depth] = stack.pop()!;
    maxDepth = Math.max(maxDepth, depth);

    if (Array.isArray(value)) {
      for (const item of value) {
        stack.push([item, depth + 1]);
      }
    } else if (isObject(value)) {
      for (const key in value) {
        if (hasOwn(value, key)) {
          stack.push([value[key], depth + 1]);
        }
      }
    }
  }

  return maxDepth;
}

export function flattenObject(
  obj: Record<string, unknown>,
  prefix = '',
  allowDots = false
): Record<string, unknown> {
  const flattened: Record<string, unknown> = {};

  for (const key in obj) {
    if (hasOwn(obj, key)) {
      const value = obj[key];
      const newKey = prefix ? (allowDots ? `${prefix}.${key}` : `${prefix}[${key}]`) : key;

      if (isObject(value)) {
        Object.assign(flattened, flattenObject(value, newKey, allowDots));
      } else if (Array.isArray(value)) {
        for (let i = 0; i < value.length; i++) {
          const arrayKey = `${newKey}[${i}]`;
          if (isObject(value[i])) {
            Object.assign(
              flattened,
              flattenObject(value[i] as Record<string, unknown>, arrayKey, allowDots)
            );
          } else {
            flattened[arrayKey] = value[i];
          }
        }
      } else {
        flattened[newKey] = value;
      }
    }
  }

  return flattened;
}

export function unflattenObject(
  obj: Record<string, unknown>,
  allowDots = false
): Record<string, unknown> {
  const result: Record<string, unknown> = {};

  for (const key in obj) {
    if (hasOwn(obj, key)) {
      const keys = allowDots ? key.split('.') : key.split(/[[\]]+/).filter(Boolean);
      let current: Record<string, unknown> = result;

      for (let i = 0; i < keys.length - 1; i++) {
        const k = keys[i]!;
        const nextKey = keys[i + 1]!;
        const isArrayIndex = /^\d+$/.test(nextKey);

        if (!hasOwn(current, k)) {
          current[k] = isArrayIndex ? [] : {};
        }

        current = current[k] as Record<string, unknown>;
      }

      const lastKey = keys[keys.length - 1]!;
      current[lastKey] = obj[key];
    }
  }

  return result;
}
