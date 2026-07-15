import * as Y from 'yjs';

import { parseVariableId } from './identity';
import { isWellFormedUtf16 } from './validation';
import { VAR_DESCRIPTION, VAR_PATH, VAR_SCOPES, VAR_TYPE, VAR_VALUE } from './keys';
import type {
  AnyVariableValue,
  BoxShadowPart,
  ColorModifier,
  Variable,
  VariableScope,
  VariableType,
} from './types';
import {
  isCanonicalVariableScopeSelection,
  isScopeApplicableToType,
  isVariableScope,
} from './scopes';

const VARIABLE_TYPES = new Set<VariableType>([
  'color',
  'number',
  'boolean',
  'string',
  'dimension',
  'opacity',
  'sizing',
  'spacing',
  'borderRadius',
  'borderWidth',
  'fontSize',
  'lineHeight',
  'letterSpacing',
  'paragraphSpacing',
  'paragraphIndent',
  'fontFamily',
  'fontWeight',
  'textCase',
  'textDecoration',
  'asset',
  'other',
  'typography',
  'boxShadow',
  'border',
]);
const RECORD_FIELDS = new Set([VAR_PATH, VAR_TYPE, VAR_DESCRIPTION, VAR_SCOPES, VAR_VALUE]);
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
const BORDER_FIELDS = new Set(['color', 'width', 'style']);
const SHADOW_FIELDS = new Set(['type', 'color', 'x', 'y', 'blur', 'spread', 'blendMode']);
const COLOR_SPACES = new Set(['srgb', 'hsl', 'lch', 'p3']);

export interface PersistedVariableDecodeBudget {
  visitValueNode(depth: number): void;
  addUtf8Bytes(bytes: number): void;
}

export interface PersistedVariableDecodeOptions {
  readonly setId: string;
  readonly variableId?: string;
  readonly budget?: PersistedVariableDecodeBudget;
}

export interface PersistedVariableRecordReader {
  keys(): IterableIterator<string>;
  get(key: string): unknown;
}

export type PreparedPersistedVariableRecord = Variable & {
  readonly id: NonNullable<Variable['id']>;
  readonly setId: string;
  readonly path: string;
};

export interface PersistedVariableDecodeFailure {
  readonly reason: 'InvalidPersistedVariable';
  readonly detail: string;
}

export class PersistedVariableDecodeError extends Error {
  readonly code = 'InvalidPersistedVariable' as const;
  readonly reason: string;
  readonly failure: PersistedVariableDecodeFailure;

  constructor(reason: string) {
    const failure = Object.freeze({ reason: 'InvalidPersistedVariable' as const, detail: reason });
    super(`Invalid persisted variable: ${reason}`, { cause: failure });
    this.name = 'PersistedVariableDecodeError';
    this.reason = reason;
    this.failure = failure;
  }
}

export function decodePersistedVariableRecord(
  record: PersistedVariableRecordReader,
  options: PersistedVariableDecodeOptions,
): Variable {
  requireString(options.setId, 'set id', true);
  accountString(options.setId, options.budget);
  const id = options.variableId === undefined ? undefined : parseId(options.variableId);
  if (id !== undefined) accountString(id, options.budget);

  for (const key of record.keys()) {
    if (!RECORD_FIELDS.has(key)) fail('unsupported record field');
    accountString(key, options.budget);
  }

  const path = record.get(VAR_PATH);
  requireString(path, 'path', true);
  accountString(path, options.budget);

  const rawType = record.get(VAR_TYPE);
  if (typeof rawType !== 'string' || !VARIABLE_TYPES.has(rawType as VariableType)) {
    fail('unknown variable type');
  }
  const type = rawType as VariableType;
  accountString(type, options.budget);

  const value = clonePersistedValue(record.get(VAR_VALUE), options.budget);
  validateVariableValueShape(type, value);

  const variable: Variable = {
    ...(id === undefined ? {} : { id }),
    setId: options.setId,
    path,
    name: path,
    type,
    value: value as AnyVariableValue,
  };

  const description = record.get(VAR_DESCRIPTION);
  if (description !== undefined) {
    requireString(description, 'description', true);
    accountString(description, options.budget);
  }
  const rawScopes = record.get(VAR_SCOPES);
  let preparedScopes: readonly VariableScope[] | undefined;
  if (rawScopes !== undefined) {
    const scopes = clonePersistedValue(rawScopes, options.budget);
    if (!Array.isArray(scopes) || scopes.some((scope) => !isVariableScope(scope))) {
      fail('invalid scopes');
    }
    if (scopes.some((scope) => !isScopeApplicableToType(scope, type))) {
      fail('scope is not applicable to variable type');
    }
    if (!isCanonicalVariableScopeSelection(scopes as VariableScope[])) {
      fail('exclusive scope cannot be combined with another scope');
    }
    preparedScopes = scopes as VariableScope[];
  }
  return {
    ...variable,
    ...(description === undefined ? {} : { description }),
    ...(preparedScopes === undefined ? {} : { scopes: preparedScopes }),
  };
}

/**
 * Canonical fail-before-write materialization for every variable mutation.
 * The decoder owns validation and iterative deep cloning; writers consume
 * only its fresh plain-data result.
 */
export function preparePersistedVariableRecord(
  variable: Variable & {
    readonly id: NonNullable<Variable['id']>;
    readonly path: string;
  },
  setId: string,
): PreparedPersistedVariableRecord {
  const record = new Map<string, unknown>();
  record.set(VAR_PATH, variable.path);
  record.set(VAR_TYPE, variable.type);
  record.set(VAR_VALUE, variable.value);
  if (variable.description !== undefined) record.set(VAR_DESCRIPTION, variable.description);
  if (variable.scopes !== undefined) record.set(VAR_SCOPES, variable.scopes);
  return decodePersistedVariableRecord(record, {
    setId,
    variableId: variable.id,
  }) as PreparedPersistedVariableRecord;
}

/** Freeze a prepared plain-data graph without cloning it again. */
export function deepFreezePersistedData<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value;
  const pending: object[] = [value];
  const seen = new WeakSet<object>();
  while (pending.length > 0) {
    const current = pending.pop()!;
    if (seen.has(current)) continue;
    seen.add(current);
    for (const child of Object.values(current)) {
      if (child !== null && typeof child === 'object') pending.push(child);
    }
    Object.freeze(current);
  }
  return value;
}

function parseId(value: string) {
  try {
    return parseVariableId(value);
  } catch {
    return fail('invalid variable id');
  }
}

function validateVariableValueShape(type: VariableType, value: unknown): void {
  const object = requirePlainObject(value, 'value');
  requireExactString(object, 'type', type);
  if (type === 'typography' || type === 'border' || type === 'boxShadow') {
    validateCompositeValue(type, object);
  } else {
    validatePrimitiveValue(type, object);
  }
}

function validatePrimitiveValue(type: VariableType, value: Record<string, unknown>): void {
  requireExactKeys(
    value,
    type === 'color' ? new Set(['type', 'source', 'modifier']) : new Set(['type', 'source']),
  );
  requireString(value.source, 'source', true);
  if (type === 'color' && value.modifier !== undefined) validateColorModifier(value.modifier);
}

function validateColorModifier(value: unknown): asserts value is ColorModifier {
  const modifier = requirePlainObject(value, 'color modifier');
  if (!['lighten', 'darken', 'alpha', 'mix'].includes(String(modifier.type))) {
    fail('unknown color modifier');
  }
  const isMix = modifier.type === 'mix';
  requireExactKeys(
    modifier,
    new Set(isMix ? ['type', 'value', 'space', 'color'] : ['type', 'value', 'space']),
  );
  requireString(modifier.value, 'modifier value');
  requireString(modifier.space, 'modifier space');
  if (!COLOR_SPACES.has(modifier.space)) fail('unknown modifier color space');
  if (isMix) requireString(modifier.color, 'modifier color');
}

function validateCompositeValue(
  type: 'typography' | 'border' | 'boxShadow',
  value: Record<string, unknown>,
): void {
  const hasSource = Object.prototype.hasOwnProperty.call(value, 'source');
  const hasParts = Object.prototype.hasOwnProperty.call(value, 'parts');
  if (hasSource === hasParts) fail('composite requires exactly one of source or parts');
  requireExactKeys(value, new Set(hasSource ? ['type', 'source'] : ['type', 'parts']));
  if (hasSource) {
    requireString(value.source, 'source', true);
    return;
  }
  if (type === 'typography') validateStringParts(value.parts, TYPOGRAPHY_FIELDS, 'typography');
  else if (type === 'border') validateStringParts(value.parts, BORDER_FIELDS, 'border');
  else validateBoxShadowParts(value.parts);
}

function validateStringParts(value: unknown, allowed: ReadonlySet<string>, label: string): void {
  const parts = requirePlainObject(value, `${label} parts`);
  requireExactKeys(parts, allowed);
  for (const part of Object.values(parts)) requireString(part, `${label} part`);
}

function validateBoxShadowParts(value: unknown): void {
  const parts = Array.isArray(value) ? value : [value];
  if (parts.length === 0) fail('empty box shadow parts');
  for (const part of parts) validateBoxShadowPart(part);
}

function validateBoxShadowPart(value: unknown): asserts value is BoxShadowPart {
  const part = requirePlainObject(value, 'box shadow part');
  requireExactKeys(part, SHADOW_FIELDS);
  if (part.type !== 'innerShadow' && part.type !== 'dropShadow') {
    fail('unknown box shadow type');
  }
  for (const key of ['color', 'x', 'y', 'blur', 'spread'] as const) {
    requireString(part[key], `box shadow ${key}`);
  }
  if (part.blendMode !== undefined) requireString(part.blendMode, 'box shadow blend mode');
}

function clonePersistedValue(
  source: unknown,
  budget: PersistedVariableDecodeBudget | undefined,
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
        setCloneValue(target, key, cloneScalar(child, budget, current.depth + 1));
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
  budget: PersistedVariableDecodeBudget | undefined,
  depth: number,
): asserts value is object {
  if (value instanceof Y.AbstractType) fail('attached Yjs value');
  if (value === null || typeof value !== 'object') fail('unsupported value');
  if (!Array.isArray(value)) {
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) fail('non-plain value');
  }
  budget?.visitValueNode(depth);
}

function isScalar(value: unknown): value is null | string | number | boolean {
  return value === null || ['string', 'number', 'boolean'].includes(typeof value);
}

function cloneScalar(
  value: null | string | number | boolean,
  budget: PersistedVariableDecodeBudget | undefined,
  depth: number,
): null | string | number | boolean {
  budget?.visitValueNode(depth);
  if (typeof value === 'number' && !Number.isFinite(value)) fail('non-finite number');
  if (typeof value === 'string') accountString(value, budget);
  return value;
}

function requirePlainObject(value: unknown, label: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) fail(`invalid ${label}`);
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) fail(`invalid ${label}`);
  return value as Record<string, unknown>;
}

function requireExactKeys(value: Record<string, unknown>, allowed: ReadonlySet<string>): void {
  for (const key of Object.keys(value)) if (!allowed.has(key)) fail('unknown value field');
}

function requireExactString(value: Record<string, unknown>, key: string, expected: string): void {
  if (value[key] !== expected) fail(`mismatched ${key}`);
}

function requireString(value: unknown, label: string, allowEmpty = false): asserts value is string {
  if (typeof value !== 'string' || (!allowEmpty && value.length === 0)) fail(`invalid ${label}`);
  assertWellFormed(value, label);
}

function assertWellFormed(value: string, label: string): void {
  if (!isWellFormedUtf16(value)) fail(`malformed ${label}`);
}

function accountString(value: string, budget: PersistedVariableDecodeBudget | undefined): void {
  assertWellFormed(value, 'string');
  budget?.addUtf8Bytes(new TextEncoder().encode(value).byteLength);
}

function fail(reason: string): never {
  throw new PersistedVariableDecodeError(reason);
}
