import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import * as contracts from './index.js';
import type { EndpointDefinition } from './define.js';

// Every input the API accepts is bounded (PHASES 5.2): strings have a maximum length, arrays a
// maximum size, records a maximum number of keys. Formats with a fixed shape (uuid, enum,
// literal, pattern) count as bounded. A new contract that forgets a `.max()` fails here.

type Schema = Record<string, unknown>;

const isEndpoint = (value: unknown): value is EndpointDefinition =>
  typeof value === 'object' && value !== null && 'method' in value && 'path' in value;

function endpoints(): [string, EndpointDefinition][] {
  const found: [string, EndpointDefinition][] = [];
  for (const [name, value] of Object.entries(contracts) as [string, unknown][]) {
    if (isEndpoint(value)) found.push([name, value]);
    else if (typeof value === 'object' && value !== null) {
      for (const [key, inner] of Object.entries(value)) {
        if (isEndpoint(inner)) found.push([`${name}.${key}`, inner]);
      }
    }
  }
  return found;
}

/** JSON-schema paths of the unbounded strings, arrays and records in a schema. */
function unbounded(schema: Schema, path: string, defs: Schema): string[] {
  if (typeof schema.$ref === 'string') {
    const target = defs[schema.$ref.replace('#/$defs/', '')];
    return target ? unbounded(target as Schema, path, {}) : [];
  }
  const nested = (key: string, value: unknown, at: string) =>
    typeof value === 'object' && value !== null ? unbounded(value as Schema, at, defs) : [];
  const problems: string[] = [];
  const bounded = 'enum' in schema || 'const' in schema || 'pattern' in schema;
  if (schema.type === 'string' && !bounded && schema.maxLength === undefined) problems.push(path);
  if (schema.type === 'array' && schema.maxItems === undefined) problems.push(path);
  if (
    schema.type === 'object' &&
    typeof schema.additionalProperties === 'object' &&
    schema.maxProperties === undefined
  ) {
    problems.push(`${path}{}`);
  }
  for (const key of ['anyOf', 'oneOf', 'allOf'] as const) {
    const options = schema[key];
    if (Array.isArray(options))
      options.forEach((o, i) => problems.push(...nested(key, o, `${path}|${String(i)}`)));
  }
  if (schema.items) problems.push(...nested('items', schema.items, `${path}[]`));
  if (typeof schema.properties === 'object' && schema.properties !== null) {
    for (const [key, value] of Object.entries(schema.properties)) {
      problems.push(...nested(key, value, `${path}.${key}`));
    }
  }
  if (typeof schema.additionalProperties === 'object') {
    problems.push(...nested('*', schema.additionalProperties, `${path}.*`));
  }
  return problems;
}

describe('contract inputs', () => {
  it('are all bounded', () => {
    const problems: string[] = [];
    for (const [name, endpoint] of endpoints()) {
      for (const part of ['params', 'query', 'body'] as const) {
        const schema = endpoint[part];
        if (!schema) continue;
        const json = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }) as Schema;
        const defs = (json.$defs ?? {}) as Schema;
        problems.push(...unbounded(json, `${name} ${part}`, defs));
      }
    }
    expect(endpoints().length).toBeGreaterThan(30);
    expect(problems).toEqual([]);
  });
});
