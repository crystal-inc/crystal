import { isPersistableSkew, MAX_ABS_SKEW_DEG } from '../geometry/affine';
import type { TransformComponent } from './types';

export type InsertPointTransformGeometry = Pick<
  TransformComponent,
  'width' | 'height' | 'rotation' | 'skew' | 'flipHorizontal'
>;

export interface InvalidNodeGeometryError {
  code: 'invalid-node-geometry';
  message: string;
}

export interface FinitePoint {
  x: number;
  y: number;
}

export type TransformGeometryResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: InvalidNodeGeometryError };

type NodeFromInput<TInput> = TInput extends { node: infer TNode }
  ? TNode
  : Record<PropertyKey, unknown>;
type ComponentsFromInput<TInput> =
  NodeFromInput<TInput> extends { components: infer TComponents }
    ? TComponents
    : NodeFromInput<TInput> extends { components?: infer TComponents }
      ? NonNullable<TComponents>
      : Record<PropertyKey, unknown>;

export interface ParsedNodeTransformGeometry<TInput, TTransform> {
  node: NodeFromInput<TInput>;
  components: ComponentsFromInput<TInput>;
  componentOverrides: ComponentsFromInput<TInput> extends object
    ? Omit<ComponentsFromInput<TInput>, 'transform'>
    : Record<PropertyKey, unknown>;
  transform: TTransform;
}

type TransformGeometryMode = 'complete' | 'insert-at-point';
type OptionalTransformField = 'skew' | 'flipHorizontal';
type RequiredTransformField = Exclude<
  keyof TransformComponent,
  OptionalTransformField
>;
type InsertPointRequiredField = Exclude<
  keyof InsertPointTransformGeometry,
  OptionalTransformField
>;

// Keep the concrete runtime ledger and its compile-time exhaustiveness proof
// together. If TransformComponent gains a required field, this assignment
// becomes a type error until complete parsing is updated.
const COMPLETE_FIELDS = [
  'x',
  'y',
  'width',
  'height',
  'rotation',
] as const satisfies readonly RequiredTransformField[];
type MissingCompleteField = Exclude<
  RequiredTransformField,
  (typeof COMPLETE_FIELDS)[number]
>;
const COMPLETE_FIELDS_ARE_EXHAUSTIVE: MissingCompleteField extends never
  ? true
  : never = true;
void COMPLETE_FIELDS_ARE_EXHAUSTIVE;

const INSERT_POINT_FIELDS = [
  'width',
  'height',
  'rotation',
] as const satisfies readonly InsertPointRequiredField[];

function invalid(message: string): TransformGeometryResult<never> {
  return {
    ok: false,
    error: { code: 'invalid-node-geometry', message },
  };
}

interface FinitePointFieldNames {
  x: PropertyKey;
  y: PropertyKey;
}

const DEFAULT_POINT_FIELDS: FinitePointFieldNames = { x: 'x', y: 'y' };

function inspectOwnEnumerableValue(
  candidate: Record<PropertyKey, unknown>,
  field: PropertyKey,
  missingMessage: string,
): TransformGeometryResult<unknown> {
  const inspected = inspectOwnPropertyDescriptor(candidate, field);
  if (!inspected.ok) return inspected;
  return readEnumerableValue(candidate, field, inspected.value, missingMessage);
}

function inspectOwnPropertyDescriptor(
  candidate: Record<PropertyKey, unknown>,
  field: PropertyKey,
): TransformGeometryResult<PropertyDescriptor | undefined> {
  let descriptor: PropertyDescriptor | undefined;
  try {
    descriptor = Object.getOwnPropertyDescriptor(candidate, field);
  } catch {
    return invalid(`Unable to inspect ${String(field)} geometry`);
  }
  return { ok: true, value: descriptor };
}

function readEnumerableValue(
  candidate: Record<PropertyKey, unknown>,
  field: PropertyKey,
  descriptor: PropertyDescriptor | undefined,
  missingMessage: string,
): TransformGeometryResult<unknown> {
  if (!descriptor?.enumerable) return invalid(missingMessage);

  try {
    return { ok: true, value: candidate[field] };
  } catch {
    return invalid(`Unable to read ${String(field)} geometry`);
  }
}

/**
 * Reads an optional transform field under the same protocol the required ones
 * use: one descriptor inspection, one value read, then a type check. A missing
 * own descriptor yields `undefined` (the field is simply not carried), while a
 * present-but-wrongly-typed value — `undefined` included — is invalid geometry.
 */
function parseOptionalTransformField<T>(
  candidate: Record<PropertyKey, unknown>,
  field: string,
  isValid: (value: unknown) => value is T,
  invalidMessage: string,
): TransformGeometryResult<T | undefined> {
  const inspection = inspectOwnPropertyDescriptor(candidate, field);
  if (!inspection.ok) return inspection;
  if (inspection.value === undefined) return { ok: true, value: undefined };

  const read = readEnumerableValue(
    candidate,
    field,
    inspection.value,
    invalidMessage,
  );
  if (!read.ok) return read;
  if (!isValid(read.value)) return invalid(invalidMessage);
  return { ok: true, value: read.value };
}

function isBoolean(value: unknown): value is boolean {
  return typeof value === 'boolean';
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function copyComponentOverrides(
  components: Record<PropertyKey, unknown>,
): Record<PropertyKey, unknown> {
  const overrides: Record<PropertyKey, unknown> = {};
  for (const field of Reflect.ownKeys(components)) {
    if (field === 'transform') continue;
    const descriptor = Object.getOwnPropertyDescriptor(components, field);
    if (descriptor?.enumerable) overrides[field] = components[field];
  }
  return overrides;
}

export function parseFinitePoint(
  point: unknown,
  fields: FinitePointFieldNames = DEFAULT_POINT_FIELDS,
): TransformGeometryResult<FinitePoint> {
  if (typeof point !== 'object' || point === null) {
    return invalid('World point requires finite numeric x and y coordinates');
  }

  const candidate = point as Record<PropertyKey, unknown>;
  const captured: Partial<FinitePoint> = {};
  for (const canonicalField of ['x', 'y'] as const) {
    const field = fields[canonicalField];
    const inspected = inspectOwnEnumerableValue(
      candidate,
      field,
      'World point requires finite numeric x and y coordinates',
    );
    if (!inspected.ok) return inspected;
    const value = inspected.value;
    if (!isFiniteNumber(value)) {
      return invalid(`World point ${canonicalField} must be a finite number`);
    }
    captured[canonicalField] = value;
  }

  return {
    ok: true,
    value: { x: captured.x!, y: captured.y! },
  };
}

export function parseTransformGeometry(
  transform: unknown,
  mode: 'complete',
): TransformGeometryResult<TransformComponent>;
export function parseTransformGeometry(
  transform: unknown,
  mode: 'insert-at-point',
): TransformGeometryResult<InsertPointTransformGeometry>;
export function parseTransformGeometry(
  transform: unknown,
  mode: TransformGeometryMode,
): TransformGeometryResult<TransformComponent | InsertPointTransformGeometry> {
  if (typeof transform !== 'object' || transform === null) {
    return invalid(
      mode === 'complete'
        ? 'Node requires complete transform geometry'
        : 'Node requires insert-at-point transform geometry',
    );
  }

  const candidate = transform as Record<PropertyKey, unknown>;
  const fields = mode === 'complete' ? COMPLETE_FIELDS : INSERT_POINT_FIELDS;
  const requiredGeometryMessage =
    mode === 'complete'
      ? 'Node requires complete transform geometry'
      : 'Node requires insert-at-point transform geometry';
  const captured: Record<string, number> = {};

  for (const field of fields) {
    const inspected = inspectOwnEnumerableValue(
      candidate,
      field,
      requiredGeometryMessage,
    );
    if (!inspected.ok) return inspected;
    const value = inspected.value;
    // Two distinct diagnostics, deliberately: "this isn't a transform at all"
    // versus "this field is Infinity/NaN". Only the second names the field.
    if (typeof value !== 'number') {
      return invalid(requiredGeometryMessage);
    }
    if (!isFiniteNumber(value)) {
      return invalid(`Transform ${field} must be finite`);
    }
    captured[field] = value;
  }

  if (captured.width! < 0 || captured.height! < 0) {
    return invalid('Transform width and height must be non-negative');
  }

  const skewParse = parseOptionalTransformField(
    candidate,
    'skew',
    isFiniteNumber,
    'Transform skew must be an own enumerable finite number property',
  );
  if (!skewParse.ok) return skewParse;
  const skew = skewParse.value;

  if (skew !== undefined && !isPersistableSkew(skew)) {
    return invalid(
      `Transform skew must be strictly between -${MAX_ABS_SKEW_DEG} and ${MAX_ABS_SKEW_DEG} degrees, clear of the singular boundary`,
    );
  }

  const flipParse = parseOptionalTransformField(
    candidate,
    'flipHorizontal',
    isBoolean,
    'Transform flipHorizontal must be an own enumerable boolean property',
  );
  if (!flipParse.ok) return flipParse;
  const flipHorizontal = flipParse.value;

  const optional = {
    ...(skew === undefined ? {} : { skew }),
    ...(flipHorizontal === undefined ? {} : { flipHorizontal }),
  };

  if (mode === 'complete') {
    return {
      ok: true,
      value: {
        x: captured.x!,
        y: captured.y!,
        width: captured.width!,
        height: captured.height!,
        rotation: captured.rotation!,
        ...optional,
      },
    };
  }

  return {
    ok: true,
    value: {
      width: captured.width!,
      height: captured.height!,
      rotation: captured.rotation!,
      ...optional,
    },
  };
}

export function parseNodeTransformGeometry<TInput>(
  input: TInput,
  mode: 'complete',
): TransformGeometryResult<
  ParsedNodeTransformGeometry<TInput, TransformComponent>
>;
export function parseNodeTransformGeometry<TInput>(
  input: TInput,
  mode: 'insert-at-point',
): TransformGeometryResult<
  ParsedNodeTransformGeometry<TInput, InsertPointTransformGeometry>
>;
export function parseNodeTransformGeometry<TInput>(
  input: TInput,
  mode: TransformGeometryMode,
): TransformGeometryResult<
  ParsedNodeTransformGeometry<
    TInput,
    TransformComponent | InsertPointTransformGeometry
  >
> {
  if (typeof input !== 'object' || input === null) {
    return invalid('Node requires geometry');
  }

  const capturedNode = inspectOwnEnumerableValue(
    input as Record<PropertyKey, unknown>,
    'node',
    'Node requires geometry',
  );
  if (!capturedNode.ok) return capturedNode;
  if (typeof capturedNode.value !== 'object' || capturedNode.value === null) {
    return invalid('Node requires geometry');
  }
  const node = capturedNode.value as Record<PropertyKey, unknown>;

  const capturedComponents = inspectOwnEnumerableValue(
    node,
    'components',
    'Node requires geometry components',
  );
  if (!capturedComponents.ok) return capturedComponents;
  if (
    typeof capturedComponents.value !== 'object' ||
    capturedComponents.value === null
  ) {
    return invalid('Node requires geometry components');
  }
  const components = capturedComponents.value as Record<PropertyKey, unknown>;

  const capturedTransform = inspectOwnEnumerableValue(
    components,
    'transform',
    'Node requires transform geometry',
  );
  if (!capturedTransform.ok) return capturedTransform;
  const parsed =
    mode === 'complete'
      ? parseTransformGeometry(capturedTransform.value, 'complete')
      : parseTransformGeometry(capturedTransform.value, 'insert-at-point');
  if (!parsed.ok) return parsed;

  return {
    ok: true,
    value: {
      node: node as NodeFromInput<TInput>,
      components: components as ComponentsFromInput<TInput>,
      componentOverrides: copyComponentOverrides(
        components,
      ) as ParsedNodeTransformGeometry<
        TInput,
        TransformComponent | InsertPointTransformGeometry
      >['componentOverrides'],
      transform: parsed.value,
    },
  };
}
