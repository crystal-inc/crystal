import * as Y from 'yjs';

import { parseTokenId } from './identity';
import { assertValidIdentityString, isWellFormedUtf16 } from './validation';
import {
  TOKEN_DESCRIPTION,
  TOKEN_PATH,
  TOKEN_SET_ID,
  TOKEN_TYPE,
  TOKEN_VALUE,
} from './keys';
import type { TokenValue, Token, TokenType } from './types';
import { COMPILED_TOKEN_REGISTRY } from './registry';
import { persistedTokenValueSchema } from './tokenValueSchemas';

const TOKEN_TYPES = COMPILED_TOKEN_REGISTRY.byType;
const RECORD_FIELDS = new Set([
  TOKEN_PATH,
  TOKEN_TYPE,
  TOKEN_DESCRIPTION,
  TOKEN_VALUE,
]);
// Fixed catalogue, derived once from the immutable compiled Token registry.
const VALUE_SCHEMAS = new Map(
  COMPILED_TOKEN_REGISTRY.definitions.map((definition) => [
    definition.type,
    persistedTokenValueSchema(definition),
  ]),
);

export interface PersistedTokenDecodeBudget {
  visitValueNode(depth: number): void;
  addUtf8Bytes(bytes: number): void;
}

export interface PersistedTokenDecodeOptions {
  readonly setId: string;
  readonly tokenId?: string;
  readonly budget?: PersistedTokenDecodeBudget;
}

export interface PersistedTokenRecordReader {
  keys(): IterableIterator<string>;
  get(key: string): unknown;
}

export type PreparedPersistedTokenRecord = Token & {
  readonly id: NonNullable<Token['id']>;
  readonly setId: string;
  readonly path: string;
};

export interface PersistedTokenDecodeFailure {
  readonly reason: 'InvalidPersistedToken';
  readonly detail: string;
}

export class PersistedTokenDecodeError extends Error {
  readonly code = 'InvalidPersistedToken' as const;
  readonly reason: string;
  readonly failure: PersistedTokenDecodeFailure;

  constructor(reason: string) {
    const failure = Object.freeze({
      reason: 'InvalidPersistedToken' as const,
      detail: reason,
    });
    super(`Invalid persisted token: ${reason}`, { cause: failure });
    this.name = 'PersistedTokenDecodeError';
    this.reason = reason;
    this.failure = failure;
  }
}

export function decodePersistedTokenRecord(
  record: PersistedTokenRecordReader,
  options: PersistedTokenDecodeOptions,
): Token {
  requireString(options.setId, 'set id', true);
  accountString(options.setId, options.budget);
  const id =
    options.tokenId === undefined ? undefined : parseId(options.tokenId);
  if (id !== undefined) accountString(id, options.budget);

  for (const key of record.keys()) {
    if (!RECORD_FIELDS.has(key)) fail('unsupported record field');
    accountString(key, options.budget);
  }

  const path = record.get(TOKEN_PATH);
  requireString(path, 'path', true);
  accountString(path, options.budget);

  const rawType = record.get(TOKEN_TYPE);
  if (typeof rawType !== 'string' || !TOKEN_TYPES.has(rawType as TokenType)) {
    fail('unknown token type');
  }
  const type = rawType as TokenType;
  accountString(type, options.budget);

  const value = clonePersistedValue(record.get(TOKEN_VALUE), options.budget);
  const parsed = VALUE_SCHEMAS.get(type)!.safeParse(value);
  if (!parsed.success) fail(parsed.error.issues[0]?.message ?? 'invalid value');

  const token: Token = {
    ...(id === undefined ? {} : { id }),
    setId: options.setId,
    path,
    name: path,
    type,
    value: value as TokenValue,
  };

  const description = record.get(TOKEN_DESCRIPTION);
  if (description !== undefined) {
    requireString(description, 'description', true);
    accountString(description, options.budget);
  }
  return {
    ...token,
    ...(description === undefined ? {} : { description }),
  };
}

export interface FlatPersistedTokenDecodeOptions {
  readonly tokenId: string;
  readonly budget?: PersistedTokenDecodeBudget;
}

/**
 * Decode a FLAT token record (`TOKENS_ROOT`): the nested record's fields plus
 * its set membership as the `setId` property. Validation is the nested
 * decoder's, so both layouts accept exactly the same token bodies.
 */
export function decodeFlatPersistedTokenRecord(
  record: PersistedTokenRecordReader,
  options: FlatPersistedTokenDecodeOptions,
): Token {
  const setId = record.get(TOKEN_SET_ID);
  try {
    assertValidIdentityString(setId, 'token.setId');
  } catch {
    fail('invalid set id');
  }
  const body: PersistedTokenRecordReader = {
    *keys() {
      for (const key of record.keys()) if (key !== TOKEN_SET_ID) yield key;
    },
    get: (key) => (key === TOKEN_SET_ID ? undefined : record.get(key)),
  };
  return decodePersistedTokenRecord(body, {
    setId,
    tokenId: options.tokenId,
    ...(options.budget === undefined ? {} : { budget: options.budget }),
  });
}

/**
 * Canonical fail-before-write materialization for every token mutation.
 * The decoder owns validation and iterative deep cloning; writers consume
 * only its fresh plain-data result.
 */
export function preparePersistedTokenRecord(
  token: Token & {
    readonly id: NonNullable<Token['id']>;
    readonly path: string;
  },
  setId: string,
): PreparedPersistedTokenRecord {
  const record = new Map<string, unknown>();
  record.set(TOKEN_PATH, token.path);
  record.set(TOKEN_TYPE, token.type);
  record.set(TOKEN_VALUE, token.value);
  if (token.description !== undefined)
    record.set(TOKEN_DESCRIPTION, token.description);
  return decodePersistedTokenRecord(record, {
    setId,
    tokenId: token.id,
  }) as PreparedPersistedTokenRecord;
}

function parseId(value: string) {
  try {
    return parseTokenId(value);
  } catch {
    return fail('invalid token id');
  }
}

function clonePersistedValue(
  source: unknown,
  budget: PersistedTokenDecodeBudget | undefined,
): unknown {
  if (isScalar(source)) return cloneScalar(source, budget, 1);
  assertContainer(source, budget, 1);
  const root = Array.isArray(source) ? [] : ({} as Record<string, unknown>);
  const seen = new WeakSet<object>([source]);
  const work: Array<{
    source: object;
    target: unknown[] | Record<string, unknown>;
    depth: number;
  }> = [{ source, target: root, depth: 1 }];
  while (work.length > 0) {
    const current = work.pop()!;
    const entries = ownDataEntries(current.source);
    for (const [key, child] of entries) {
      accountString(key, budget);
      const target = current.target;
      if (isScalar(child)) {
        setCloneValue(
          target,
          key,
          cloneScalar(child, budget, current.depth + 1),
        );
        continue;
      }
      assertContainer(child, budget, current.depth + 1);
      if (seen.has(child)) fail('shared or cyclic value');
      seen.add(child);
      const clone = Array.isArray(child) ? [] : ({} as Record<string, unknown>);
      setCloneValue(target, key, clone);
      work.push({ source: child, target: clone, depth: current.depth + 1 });
    }
  }
  return root;
}

function setCloneValue(
  target: unknown[] | Record<string, unknown>,
  key: string,
  value: unknown,
): void {
  if (Array.isArray(target)) {
    target[Number(key)] = value;
    return;
  }
  Object.defineProperty(target, key, {
    configurable: true,
    enumerable: true,
    writable: true,
    value,
  });
}

function ownDataEntries(value: object): Array<[string, unknown]> {
  if (Array.isArray(value)) {
    const entries: Array<[string, unknown]> = [];
    for (const key of Reflect.ownKeys(value)) {
      if (key === 'length') continue;
      if (typeof key !== 'string' || !/^(0|[1-9]\d*)$/.test(key)) {
        fail('unsupported array property');
      }
      const index = Number(key);
      if (!Number.isSafeInteger(index) || index >= value.length) {
        fail('unsupported array property');
      }
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor || !descriptor.enumerable || !('value' in descriptor)) {
        fail('unsupported accessor or hidden property');
      }
      entries.push([key, descriptor.value]);
    }
    if (entries.length !== value.length) fail('sparse array');
    entries.sort(([left], [right]) => Number(left) - Number(right));
    return entries;
  }
  const result: Array<[string, unknown]> = [];
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string') fail('unsupported symbol property');
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !descriptor.enumerable || !('value' in descriptor)) {
      fail('unsupported accessor or hidden property');
    }
    result.push([key, descriptor.value]);
  }
  result.sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
  return result;
}

function assertContainer(
  value: unknown,
  budget: PersistedTokenDecodeBudget | undefined,
  depth: number,
): asserts value is object {
  if (value instanceof Y.AbstractType) fail('attached Yjs value');
  if (value === null || typeof value !== 'object') fail('unsupported value');
  if (!Array.isArray(value)) {
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null)
      fail('non-plain value');
  }
  budget?.visitValueNode(depth);
}

function isScalar(value: unknown): value is null | string | number | boolean {
  return (
    value === null || ['string', 'number', 'boolean'].includes(typeof value)
  );
}

function cloneScalar(
  value: null | string | number | boolean,
  budget: PersistedTokenDecodeBudget | undefined,
  depth: number,
): null | string | number | boolean {
  budget?.visitValueNode(depth);
  if (typeof value === 'number' && !Number.isFinite(value))
    fail('non-finite number');
  if (typeof value === 'string') accountString(value, budget);
  return value;
}

function requireString(
  value: unknown,
  label: string,
  allowEmpty = false,
): asserts value is string {
  if (typeof value !== 'string' || (!allowEmpty && value.length === 0))
    fail(`invalid ${label}`);
  assertWellFormed(value, label);
}

function assertWellFormed(value: string, label: string): void {
  if (!isWellFormedUtf16(value)) fail(`malformed ${label}`);
}

function accountString(
  value: string,
  budget: PersistedTokenDecodeBudget | undefined,
): void {
  assertWellFormed(value, 'string');
  budget?.addUtf8Bytes(new TextEncoder().encode(value).byteLength);
}

function fail(reason: string): never {
  throw new PersistedTokenDecodeError(reason);
}
