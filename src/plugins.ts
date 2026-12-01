import { type QueryStringPlugin, type ParseOptions, type StringifyOptions, type ParsedQuery } from './types';
import { setOwn } from './utils/object';

interface GlobalWithEncoding {
  btoa?: (str: string) => string;
  atob?: (str: string) => string;
  Buffer?: {
    from(str: string, encoding?: string): { toString(encoding?: string): string };
  };
}

export class PluginManager {
  private plugins: Map<string, QueryStringPlugin> = new Map();

  register(plugin: QueryStringPlugin): this {
    if (!plugin.name) {
      throw new Error('Plugin must have a name');
    }
    
    if (this.plugins.has(plugin.name)) {
      throw new Error(`Plugin "${plugin.name}" is already registered`);
    }
    
    this.plugins.set(plugin.name, plugin);
    return this;
  }

  unregister(pluginName: string): boolean {
    return this.plugins.delete(pluginName);
  }

  has(pluginName: string): boolean {
    return this.plugins.has(pluginName);
  }

  get(pluginName: string): QueryStringPlugin | undefined {
    return this.plugins.get(pluginName);
  }

  list(): string[] {
    return Array.from(this.plugins.keys());
  }

  clear(): void {
    this.plugins.clear();
  }

  applyBeforeParse(input: string, options: ParseOptions): string {
    let result = input;

    for (const plugin of this.plugins.values()) {
      if (plugin.beforeParse) {
        result = plugin.beforeParse(result, options);
      }
    }

    return result;
  }

  applyAfterParse(result: ParsedQuery, options: ParseOptions): ParsedQuery {
    let output = result;

    for (const plugin of this.plugins.values()) {
      if (plugin.afterParse) {
        output = plugin.afterParse(output, options);
      }
    }

    return output;
  }

  applyBeforeStringify(obj: ParsedQuery, options: StringifyOptions): ParsedQuery {
    let result = obj;

    for (const plugin of this.plugins.values()) {
      if (plugin.beforeStringify) {
        result = plugin.beforeStringify(result, options);
      }
    }

    return result;
  }

  applyAfterStringify(result: string, options: StringifyOptions): string {
    let output = result;

    for (const plugin of this.plugins.values()) {
      if (plugin.afterStringify) {
        output = plugin.afterStringify(output, options);
      }
    }

    return output;
  }

  static create(plugins?: QueryStringPlugin[]): PluginManager {
    const manager = new PluginManager();
    
    if (plugins) {
      for (const plugin of plugins) {
        manager.register(plugin);
      }
    }
    
    return manager;
  }
}

export const createPlugin = (plugin: QueryStringPlugin): QueryStringPlugin => plugin;

export const timestampPlugin = createPlugin({
  name: 'timestamp',
  beforeStringify: (obj: ParsedQuery): ParsedQuery => {
    return {
      ...obj,
      _timestamp: Date.now(),
    };
  },
});

export const sortKeysPlugin = createPlugin({
  name: 'sortKeys',
  beforeStringify: (obj: ParsedQuery): ParsedQuery => {
    const sorted: ParsedQuery = {};
    const keys = Object.keys(obj).sort();
    
    for (const key of keys) {
      setOwn(sorted, key, obj[key]);
    }
    
    return sorted;
  },
});

export const lowercaseKeysPlugin = createPlugin({
  name: 'lowercaseKeys',
  afterParse: (result: ParsedQuery): ParsedQuery => {
    const transformed: ParsedQuery = {};
    
    for (const [key, value] of Object.entries(result)) {
      const lower = key.toLowerCase();
      // `__PROTO__` would become `__proto__`, which the parser never produces; drop it.
      if (lower !== '__proto__') {
        transformed[lower] = value;
      }
    }
    
    return transformed;
  },
  beforeStringify: (obj: ParsedQuery): ParsedQuery => {
    const transformed: ParsedQuery = {};
    
    for (const [key, value] of Object.entries(obj)) {
      const lower = key.toLowerCase();
      // `__PROTO__` would become `__proto__`, which the parser never produces; drop it.
      if (lower !== '__proto__') {
        transformed[lower] = value;
      }
    }
    
    return transformed;
  },
});

export const filterEmptyPlugin = createPlugin({
  name: 'filterEmpty',
  beforeStringify: (obj: ParsedQuery): ParsedQuery => {
    const filtered: ParsedQuery = {};
    
    for (const [key, value] of Object.entries(obj)) {
      if (value !== '' && value !== null && value !== undefined) {
        if (Array.isArray(value) && value.length === 0) {
          continue;
        }
        filtered[key] = value;
      }
    }
    
    return filtered;
  },
});

export const base64Plugin = createPlugin({
  name: 'base64',
  afterStringify: (result: string): string => {
    const globalObj = globalThis as unknown as GlobalWithEncoding;
    if (typeof globalObj.btoa === 'function') {
      return globalObj.btoa(result);
    }
    // Node.js environment
    return globalObj.Buffer?.from(result).toString('base64') || result;
  },
  beforeParse: (input: string): string => {
    try {
      const globalObj = globalThis as unknown as GlobalWithEncoding;
      if (typeof globalObj.atob === 'function') {
        // Browser environment
        const decoded = globalObj.atob(input);
        const reencoded = globalObj.btoa?.(decoded);
        if (reencoded && reencoded.replace(/=+$/, '') === input.replace(/=+$/, '')) {
          return decoded;
        }
        return input;
      }
      // Node.js environment
      const Buffer = globalObj.Buffer;
      if (Buffer) {
        const decoded = Buffer.from(input, 'base64').toString('utf-8');
        const reencoded = Buffer.from(decoded).toString('base64');
        if (reencoded.replace(/=+$/, '') === input.replace(/=+$/, '')) {
          return decoded;
        }
      }
      return input;
    } catch {
      return input;
    }
  },
});

/**
 * Shortens a stringified query by un-escaping characters that are allowed verbatim inside a query
 * component (`/ : ? @`) and writing spaces as `+`. Escapes that carry meaning for the parser
 * (`%26` = `&`, `%3D` = `=`, `%2B` = `+`, `%25` = `%`) are kept, so the result parses back to the same data.
 */
export const compressPlugin = createPlugin({
  name: 'compress',
  afterStringify: (result: string): string => {
    return result
      .replace(/%20/g, '+')
      .replace(/%2F/gi, '/')
      .replace(/%3A/gi, ':')
      .replace(/%3F/gi, '?')
      .replace(/%40/gi, '@');
  },
});

export const normalizePlugin = createPlugin({
  name: 'normalize',
  afterParse: (result: ParsedQuery): ParsedQuery => {
    return normalizeValues(result) as ParsedQuery;
  },
});

function normalizeValues(obj: unknown): unknown {
  if (obj === null || obj === undefined) {
    return obj;
  }

  if (typeof obj === 'string') {
    const trimmed = obj.trim();

    if (trimmed === 'true') return true;
    if (trimmed === 'false') return false;
    if (trimmed === 'null') return null;
    if (trimmed === 'undefined') return undefined;

    const num = Number(trimmed);
    if (!isNaN(num) && trimmed === String(num)) {
      return num;
    }

    return trimmed;
  }

  if (Array.isArray(obj)) {
    return obj.map(normalizeValues);
  }

  if (typeof obj === 'object') {
    const normalized: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(obj)) {
      setOwn(normalized, key, normalizeValues(value));
    }
    return normalized;
  }

  return obj;
}

export const createCustomPlugin = (
  name: string,
  handlers: Partial<Omit<QueryStringPlugin, 'name'>>
): QueryStringPlugin => {
  return {
    name,
    ...handlers,
  };
};