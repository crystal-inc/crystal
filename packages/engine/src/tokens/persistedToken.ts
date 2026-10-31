import { compositeFieldApplies } from './compositeFieldApplicability';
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
import type {
  TokenValue,
  EffectPart,
  ColorModifier,
  Token,
  TokenType,
} from './types';
import { COMPILED_TOKEN_REGISTRY } from './registry';

const TOKEN_TYPES = COMPILED_TOKEN_REGISTRY.byType;
const RECORD_FIELDS = new Set([
  TOKEN_PATH,
  TOKEN_TYPE,
  TOKEN_DESCRIPTION,
  TOKEN_VALUE,
]);
const TYPOGRAPHY_FIELDS = new Set([
  'fontFamily',
  'fontSize',
  'fontWeight',
  'lineHeight',
  'letterSpacing',
  'paragraphSpacing',
  'paragraphIndent',
  'textCase',
  'textDecoration',
]);
const STROKE_FIELDS = new Set(['color', 'width', 'style']);
const COLOR_SPACES = new Set(['srgb', 'hsl', 'lch', 'p3']);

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
  validateTokenValueShape(type, value);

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

function validateTokenValueShape(type: TokenType, value: unknown): void {
  const object = requirePlainObject(value, 'value');
  requireExactString(object, 'type', type);
  if (type === 'typography' || type === 'stroke' || type === 'effect') {
    validateCompositeValue(type, object);
  } else {
    validatePrimitiveValue(type, object);
  }
}

function validatePrimitiveValue(
  type: TokenType,
  value: Record<string, unknown>,
): void {
  requireExactKeys(
    value,
    type === 'color'
      ? new Set(['type', 'source', 'modifier'])
      : new Set(['type', 'source']),
  );
  requireString(value.source, 'source', true);
  if (type === 'color' && value.modifier !== undefined)
    validateColorModifier(value.modifier);
}

function validateColorModifier(value: unknown): asserts value is ColorModifier {
  const modifier = requirePlainObject(value, 'color modifier');
  if (!['lighten', 'darken', 'alpha', 'mix'].includes(String(modifier.type))) {
    fail('unknown color modifier');
  }
  const isMix = modifier.type === 'mix';
  requireExactKeys(
    modifier,
    new Set(
      isMix ? ['type', 'value', 'space', 'color'] : ['type', 'value', 'space'],
    ),
  );
  requireString(modifier.value, 'modifier value');
  requireString(modifier.space, 'modifier space');
  if (!COLOR_SPACES.has(modifier.space)) fail('unknown modifier color space');
  if (isMix) requireString(modifier.color, 'modifier color');
}

function validateCompositeValue(
  type: 'typography' | 'stroke' | 'effect',
  value: Record<string, unknown>,
): void {
  const hasSource = Object.prototype.hasOwnProperty.call(value, 'source');
  const hasParts = Object.prototype.hasOwnProperty.call(value, 'parts');
  if (hasSource === hasParts)
    fail('composite requires exactly one of source or parts');
  requireExactKeys(
    value,
    new Set(hasSource ? ['type', 'source'] : ['type', 'parts']),
  );
  if (hasSource) {
    requireString(value.source, 'source', true);
    return;
  }
  if (type === 'typography')
    validateStringParts(value.parts, TYPOGRAPHY_FIELDS, 'typography');
  else if (type === 'stroke')
    validateStringParts(value.parts, STROKE_FIELDS, 'stroke');
  else validateEffectParts(value.parts);
}

function validateStringParts(
  value: unknown,
  allowed: ReadonlySet<string>,
  label: string,
): void {
  const parts = requirePlainObject(value, `${label} parts`);
  requireExactKeys(parts, allowed);
  for (const part of Object.values(parts)) requireString(part, `${label} part`);
}

function validateEffectParts(value: unknown): void {
  validateEffectPart(value);
}

function validateEffectPart(value: unknown): asserts value is EffectPart {
  const part = requirePlainObject(value, 'effect part');
  const schema = TOKEN_TYPES.get('effect')?.value;
  if (schema?.kind !== 'composite') fail('missing effect schema');
  const fields = schema.fields.filter((field) =>
    compositeFieldApplies(field, part),
  );
  requireExactKeys(part, new Set(fields.map((field) => field.key)));
  if (
    !['dropShadow', 'innerShadow', 'blur', 'backgroundBlur'].includes(
      String(part.type),
    )
  )
    fail('unknown effect type');
  for (const field of fields) {
    if (field.required || part[field.key] !== undefined)
      requireString(part[field.key], `effect ${field.key}`);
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

function requirePlainObject(
  value: unknown,
  label: string,
): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    fail(`invalid ${label}`);
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null)
    fail(`invalid ${label}`);
  return value as Record<string, unknown>;
}

function requireExactKeys(
  value: Record<string, unknown>,
  allowed: ReadonlySet<string>,
): void {
  for (const key of Object.keys(value))
    if (!allowed.has(key)) fail('unknown value field');
}

function requireExactString(
  value: Record<string, unknown>,
  key: string,
  expected: string,
): void {
  if (value[key] !== expected) fail(`mismatched ${key}`);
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
