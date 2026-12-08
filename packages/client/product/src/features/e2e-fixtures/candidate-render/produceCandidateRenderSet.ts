import {
  CANDIDATE_RENDER_LIMITS,
  preflightSceneRasterizerRequest,
  type CandidateRasterizerFailureV1,
  type CandidateRenderDegradationV1,
  type CandidateRenderDiagnosticV1,
  type CandidateRendererIdentityV1,
  type PreparedSceneRasterizerRequestV1,
  type SceneRasterizerBoundaryFailureV1,
  type SceneRasterizerResultV1,
  type SceneRasterizerV1,
  type SceneRasterizerViewportV1,
} from '@repo/renderer';
import { sha256Bytes } from '@repo/shared';
import type {
  CandidateRenderedArtifactV1,
  CandidateRenderSetErrorV1,
  CandidateRenderSetRequestV1,
  CandidateRenderSetResultV1,
} from './contracts';

const CANDIDATE_RENDER_SET_LIMITS = Object.freeze({
  maxArtifacts: 64,
  maxMaterializations: 32,
  maxPreparedNodes: CANDIDATE_RENDER_LIMITS.maxNodes,
  maxPreparedResources: CANDIDATE_RENDER_LIMITS.maxResources,
  maxPreparedResourceBytes: CANDIDATE_RENDER_LIMITS.maxInputResourceBytes,
  maxOutputBytes: CANDIDATE_RENDER_LIMITS.maxOutputBytes,
  maxWallTimeMs: CANDIDATE_RENDER_LIMITS.maxWallTimeMs,
  maxVariantIdCodeUnits: 256,
  maxBoundaryStringCodeUnits: 16_384,
  maxDiagnosticsPerArtifact: 512,
  maxDegradationsPerArtifact: 512,
  maxFailuresPerResult: 64,
  maxStagesPerFailure: 64,
  maxAggregateDiagnostics: 4_096,
  maxAggregateDegradations: 4_096,
});

const HASH_PATTERN = /^sha256:[a-f0-9]{64}$/;

const FAILURE_OPERATIONS = new Set([
  'create-session',
  'register-resources',
  'apply-snapshot',
  'settle-render',
  'export-root',
  'encode-png',
  'dispose-session',
]);
const FAILURE_CODES = new Set([
  'host-unavailable',
  'host-rejected',
  'export-failed',
  'png-encode-failed',
  'deadline-exceeded',
  'internal-error',
]);
const RESOURCE_LIMITS = new Set([
  'root-count',
  'node-count',
  'resource-count',
  'input-resource-bytes',
  'scale',
  'dimension',
  'pixel-count',
  'output-bytes',
  'wall-time',
]);
const INTEGER_RESOURCE_LIMITS = new Set([
  'root-count',
  'node-count',
  'resource-count',
  'input-resource-bytes',
  'dimension',
  'pixel-count',
  'output-bytes',
]);
const ACK_ISSUES = new Set([
  'missing',
  'extra',
  'duplicate',
  'identity-mismatch',
  'decoded-dimensions-mismatch',
]);

class BoundaryValidationError extends Error {
  readonly field: string;

  constructor(field: string, message: string) {
    super(message);
    this.field = field;
  }
}

class ClockValidationError extends Error {}

class OutputBudgetError extends Error {
  readonly actual: number;

  constructor(actual: number) {
    super('Aggregate output byte budget exceeded');
    this.actual = actual;
  }
}

type ProductStage = Extract<
  CandidateRenderSetErrorV1,
  { readonly kind: 'rasterizer-failed' }
>['stage'];

interface FailureLocation {
  readonly stage: ProductStage;
  readonly artifactId: string;
}

interface ProductInputSnapshot {
  readonly canonical: {
    readonly materialization: unknown;
    readonly rootIds: readonly string[];
    readonly viewport: unknown;
  };
  readonly variants: readonly {
    readonly variantId: string;
    readonly materialization: unknown;
    readonly rootIds: readonly string[];
    readonly viewport: unknown;
  }[];
  readonly contextual: {
    readonly materialization: unknown;
    readonly candidateRootIds: readonly string[];
    readonly neighbourRootIds: readonly string[];
    readonly viewport: unknown;
  } | null;
  readonly contactSheet: boolean;
  readonly budget: {
    readonly maxArtifacts: number;
    readonly maxOutputBytes: number;
    readonly maxWallTimeMs: number;
  };
}

interface PreparedGroup {
  readonly prepared: PreparedSceneRasterizerRequestV1;
  readonly materialization: {
    readonly snapshot: PreparedSceneRasterizerRequestV1['snapshot'];
    readonly resources: PreparedSceneRasterizerRequestV1['resources'];
    readonly snapshotHash: string;
  };
  readonly rootIds: readonly string[];
  readonly viewport: SceneRasterizerViewportV1;
}

interface PreparedPlanGroups {
  readonly canonical: PreparedGroup;
  readonly variants: readonly (PreparedGroup & {
    readonly variantId: string;
  })[];
  readonly contextual:
    | (PreparedGroup & {
        readonly candidateRootIds: readonly string[];
        readonly neighbourRootIds: readonly string[];
      })
    | null;
}

interface PlannedCall extends FailureLocation {
  readonly prepared: PreparedGroup;
  readonly rootIds: readonly string[];
  readonly artifactKind: CandidateRenderedArtifactV1['artifactKind'];
  readonly rootId?: string;
  readonly variantId?: string;
}

interface PreparedTotals {
  materializations: number;
  nodes: number;
  resources: number;
  resourceBytes: number;
}

interface ExecutionState {
  readonly signal: AbortSignal;
  readonly start: number;
  lastNow: number;
  readonly maxWallTimeMs: number;
}

const typedArrayPrototype = Object.getPrototypeOf(
  Uint8Array.prototype,
) as object;
const typedArrayByteLengthGetter = Object.getOwnPropertyDescriptor(
  typedArrayPrototype,
  'byteLength',
)!.get!;
const typedArrayBufferGetter = Object.getOwnPropertyDescriptor(
  typedArrayPrototype,
  'buffer',
)!.get!;
const typedArrayTagGetter = Object.getOwnPropertyDescriptor(
  typedArrayPrototype,
  Symbol.toStringTag,
)!.get!;
const arrayBufferByteLengthGetter = Object.getOwnPropertyDescriptor(
  ArrayBuffer.prototype,
  'byteLength',
)!.get!;
const typedArraySet = Uint8Array.prototype.set;
const abortSignalAbortedGetter = Object.getOwnPropertyDescriptor(
  AbortSignal.prototype,
  'aborted',
)!.get!;

function readExactRecord(
  value: unknown,
  exactKeys: readonly string[],
  field: string,
): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new BoundaryValidationError(field, `${field} must be an object`);
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new BoundaryValidationError(
      field,
      `${field} must have an ordinary object prototype`,
    );
  }
  const keys = Reflect.ownKeys(value);
  if (keys.length !== exactKeys.length) {
    throw new BoundaryValidationError(
      field,
      `${field} has an invalid field set`,
    );
  }
  const expected = new Set(exactKeys);
  const output: Record<string, unknown> = {};
  for (const key of keys) {
    if (typeof key !== 'string' || !expected.has(key)) {
      throw new BoundaryValidationError(
        field,
        `${field} has an invalid field set`,
      );
    }
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (
      descriptor === undefined ||
      !('value' in descriptor) ||
      descriptor.enumerable !== true
    ) {
      throw new BoundaryValidationError(
        `${field}.${key}`,
        `${field}.${key} must be an own enumerable data field`,
      );
    }
    output[key] = descriptor.value;
  }
  for (const key of exactKeys) {
    if (!Object.prototype.hasOwnProperty.call(output, key)) {
      throw new BoundaryValidationError(
        `${field}.${key}`,
        `${field}.${key} is required`,
      );
    }
  }
  return output;
}

function readDenseArray(
  value: unknown,
  maximum: number,
  field: string,
): unknown[] {
  if (
    !Array.isArray(value) ||
    Object.getPrototypeOf(value) !== Array.prototype
  ) {
    throw new BoundaryValidationError(
      field,
      `${field} must be an ordinary array`,
    );
  }
  const lengthDescriptor = Object.getOwnPropertyDescriptor(value, 'length');
  if (lengthDescriptor === undefined || !('value' in lengthDescriptor)) {
    throw new BoundaryValidationError(
      field,
      `${field} must have a data length`,
    );
  }
  const length = lengthDescriptor.value as number;
  if (!Number.isSafeInteger(length) || length < 0 || length > maximum) {
    throw new BoundaryValidationError(
      field,
      `${field} exceeds its length limit`,
    );
  }
  const keys = Reflect.ownKeys(value);
  if (keys.length !== length + 1) {
    throw new BoundaryValidationError(
      field,
      `${field} must be dense with no extra fields`,
    );
  }
  const output = new Array<unknown>(length);
  for (let index = 0; index < length; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
    if (
      descriptor === undefined ||
      !('value' in descriptor) ||
      descriptor.enumerable !== true
    ) {
      throw new BoundaryValidationError(
        `${field}[${index}]`,
        `${field} must contain own enumerable data entries`,
      );
    }
    output[index] = descriptor.value;
  }
  return output;
}

function boundedString(value: unknown, field: string): string {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.length > CANDIDATE_RENDER_SET_LIMITS.maxBoundaryStringCodeUnits
  ) {
    throw new BoundaryValidationError(
      field,
      `${field} must be a bounded non-empty string`,
    );
  }
  return value;
}

function readRootIds(value: unknown, field: string): readonly string[] {
  const values = readDenseArray(value, CANDIDATE_RENDER_LIMITS.maxRoots, field);
  if (values.length === 0) {
    throw new BoundaryValidationError(field, `${field} must not be empty`);
  }
  return Object.freeze(
    values.map((entry, index) => boundedString(entry, `${field}[${index}]`)),
  );
}

function readSelection(value: unknown, field: string): readonly string[] {
  const record = readExactRecord(value, ['rootIds'], field);
  return readRootIds(record.rootIds, `${field}.rootIds`);
}

function finiteNumber(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new BoundaryValidationError(field, `${field} must be finite`);
  }
  return value;
}

function positiveSafeInteger(value: unknown, field: string): number {
  if (!Number.isSafeInteger(value) || (value as number) <= 0) {
    throw new BoundaryValidationError(
      field,
      `${field} must be a positive safe integer`,
    );
  }
  return value as number;
}

function nonNegativeSafeInteger(value: unknown, field: string): number {
  if (!Number.isSafeInteger(value) || (value as number) < 0) {
    throw new BoundaryValidationError(
      field,
      `${field} must be a non-negative safe integer`,
    );
  }
  return value as number;
}

function nonNegativeFiniteNumber(value: unknown, field: string): number {
  const result = finiteNumber(value, field);
  if (result < 0) {
    throw new BoundaryValidationError(field, `${field} must be non-negative`);
  }
  return result;
}

function positiveFiniteNumber(value: unknown, field: string): number {
  const result = finiteNumber(value, field);
  if (result <= 0) {
    throw new BoundaryValidationError(field, `${field} must be positive`);
  }
  return result;
}

function snapshotProductInput(
  input: CandidateRenderSetRequestV1 | unknown,
): ProductInputSnapshot {
  const request = readExactRecord(
    input,
    ['canonical', 'variants', 'contextual', 'contactSheet', 'budget'],
    'request',
  );
  const canonical = readExactRecord(
    request.canonical,
    ['materialization', 'selection', 'viewport'],
    'request.canonical',
  );
  const rawVariants = readDenseArray(
    request.variants,
    CANDIDATE_RENDER_SET_LIMITS.maxArtifacts,
    'request.variants',
  );
  const seenVariantIds = new Set<string>();
  const variants = rawVariants.map((value, index) => {
    const field = `request.variants[${index}]`;
    const variant = readExactRecord(
      value,
      ['variantId', 'materialization', 'selection', 'viewport'],
      field,
    );
    const variantId = boundedString(variant.variantId, `${field}.variantId`);
    if (variantId.length > CANDIDATE_RENDER_SET_LIMITS.maxVariantIdCodeUnits) {
      throw new BoundaryValidationError(
        `${field}.variantId`,
        `${field}.variantId exceeds its length limit`,
      );
    }
    if (seenVariantIds.has(variantId)) {
      throw new BoundaryValidationError(
        'request.variants',
        'variantId values must be unique',
      );
    }
    seenVariantIds.add(variantId);
    return Object.freeze({
      variantId,
      materialization: variant.materialization,
      rootIds: readSelection(variant.selection, `${field}.selection`),
      viewport: variant.viewport,
    });
  });

  let contextual: ProductInputSnapshot['contextual'] = null;
  if (request.contextual !== null) {
    const context = readExactRecord(
      request.contextual,
      ['materialization', 'candidateRootIds', 'neighbourRootIds', 'viewport'],
      'request.contextual',
    );
    const candidateRootIds = readRootIds(
      context.candidateRootIds,
      'request.contextual.candidateRootIds',
    );
    const neighbourRootIds = readRootIds(
      context.neighbourRootIds,
      'request.contextual.neighbourRootIds',
    );
    const seen = new Set<string>();
    for (const rootId of neighbourRootIds) {
      if (seen.has(rootId)) {
        throw new BoundaryValidationError(
          'request.contextual.neighbourRootIds',
          'contextual neighbour roots must be unique',
        );
      }
      seen.add(rootId);
    }
    for (const rootId of candidateRootIds) {
      if (seen.has(rootId)) {
        throw new BoundaryValidationError(
          'request.contextual.candidateRootIds',
          'contextual candidate roots must be unique and disjoint from neighbours',
        );
      }
      seen.add(rootId);
    }
    if (seen.size > CANDIDATE_RENDER_LIMITS.maxRoots) {
      throw new BoundaryValidationError(
        'request.contextual',
        'combined contextual roots exceed the renderer limit',
      );
    }
    contextual = Object.freeze({
      materialization: context.materialization,
      candidateRootIds,
      neighbourRootIds,
      viewport: context.viewport,
    });
  }

  if (typeof request.contactSheet !== 'boolean') {
    throw new BoundaryValidationError(
      'request.contactSheet',
      'request.contactSheet must be boolean',
    );
  }
  const budget = readExactRecord(
    request.budget,
    ['maxArtifacts', 'maxOutputBytes', 'maxWallTimeMs'],
    'request.budget',
  );
  const maxArtifacts = positiveSafeInteger(
    budget.maxArtifacts,
    'request.budget.maxArtifacts',
  );
  const maxOutputBytes = positiveSafeInteger(
    budget.maxOutputBytes,
    'request.budget.maxOutputBytes',
  );
  const maxWallTimeMs = finiteNumber(
    budget.maxWallTimeMs,
    'request.budget.maxWallTimeMs',
  );
  if (maxArtifacts > CANDIDATE_RENDER_SET_LIMITS.maxArtifacts) {
    throw new BoundaryValidationError(
      'request.budget.maxArtifacts',
      'maxArtifacts exceeds the product limit',
    );
  }
  if (maxOutputBytes > CANDIDATE_RENDER_SET_LIMITS.maxOutputBytes) {
    throw new BoundaryValidationError(
      'request.budget.maxOutputBytes',
      'maxOutputBytes exceeds the product limit',
    );
  }
  if (
    maxWallTimeMs < 1 ||
    maxWallTimeMs > CANDIDATE_RENDER_SET_LIMITS.maxWallTimeMs
  ) {
    throw new BoundaryValidationError(
      'request.budget.maxWallTimeMs',
      'maxWallTimeMs is outside the product limit',
    );
  }

  const materializationCount =
    1 + variants.length + (contextual === null ? 0 : 1);
  if (materializationCount > CANDIDATE_RENDER_SET_LIMITS.maxMaterializations) {
    throw new BoundaryValidationError(
      'request',
      'candidate render set contains too many materializations',
    );
  }
  const canonicalRootIds = readSelection(
    canonical.selection,
    'request.canonical.selection',
  );
  const artifactCount =
    canonicalRootIds.length +
    (request.contactSheet ? 1 : 0) +
    variants.length +
    (contextual === null ? 0 : 1);
  if (artifactCount > maxArtifacts) {
    throw new OutputArtifactCountError(artifactCount, maxArtifacts);
  }

  return Object.freeze({
    canonical: Object.freeze({
      materialization: canonical.materialization,
      rootIds: canonicalRootIds,
      viewport: canonical.viewport,
    }),
    variants: Object.freeze(variants),
    contextual,
    contactSheet: request.contactSheet,
    budget: Object.freeze({ maxArtifacts, maxOutputBytes, maxWallTimeMs }),
  });
}

class OutputArtifactCountError extends Error {
  readonly actual: number;
  readonly maximum: number;

  constructor(actual: number, maximum: number) {
    super('Artifact count budget exceeded');
    this.actual = actual;
    this.maximum = maximum;
  }
}

class CancelledOperationError extends Error {}

class WallBudgetExceededError extends Error {
  readonly actual: number;

  constructor(actual: number) {
    super('Aggregate wall-time budget exceeded');
    this.actual = actual;
  }
}

class TypedResultError extends Error {
  readonly errors: readonly CandidateRenderSetErrorV1[];

  constructor(errors: readonly CandidateRenderSetErrorV1[]) {
    super('Candidate render set failed');
    this.errors = errors;
  }
}

function isGenuineAbortSignal(value: unknown): value is AbortSignal {
  try {
    abortSignalAbortedGetter.call(value);
    return true;
  } catch {
    return false;
  }
}

function isSignalAborted(signal: AbortSignal): boolean {
  return abortSignalAbortedGetter.call(signal) as boolean;
}

function readClock(): number {
  let value: number;
  try {
    value = performance.now();
  } catch {
    throw new ClockValidationError('monotonic clock threw');
  }
  if (!Number.isFinite(value)) {
    throw new ClockValidationError('monotonic clock must be finite');
  }
  return value;
}

function remainingWallTime(
  state: ExecutionState,
  requireRendererMinimum = false,
): number {
  if (isSignalAborted(state.signal)) throw new CancelledOperationError();
  const now = readClock();
  if (now < state.lastNow || now < state.start) {
    throw new ClockValidationError('monotonic clock moved backwards');
  }
  state.lastNow = now;
  const elapsed = now - state.start;
  if (
    !Number.isFinite(elapsed) ||
    (Number.isInteger(elapsed) && !Number.isSafeInteger(elapsed))
  ) {
    throw new ClockValidationError(
      'monotonic clock elapsed time must be finite',
    );
  }
  const remaining = state.maxWallTimeMs - elapsed;
  if (
    remaining <= 0 ||
    (requireRendererMinimum &&
      remaining < CANDIDATE_RENDER_LIMITS.minWallTimeMs)
  ) {
    throw new WallBudgetExceededError(Math.max(state.maxWallTimeMs, elapsed));
  }
  return remaining;
}

function freezeError<T extends CandidateRenderSetErrorV1>(error: T): T {
  return Object.freeze(error);
}

function invalidInputError(
  field: string,
  message: string,
): CandidateRenderSetErrorV1 {
  return freezeError({ kind: 'invalid-input', field, message });
}

function cancelledError(
  message = 'Candidate render set was cancelled',
): CandidateRenderSetErrorV1 {
  return freezeError({ kind: 'cancelled', message });
}

function budgetError(
  limit: Extract<
    CandidateRenderSetErrorV1,
    { readonly kind: 'budget-exceeded' }
  >['limit'],
  actual: number,
  maximum: number,
): CandidateRenderSetErrorV1 {
  const boundedActual =
    !Number.isFinite(actual) ||
    actual < 0 ||
    (Number.isInteger(actual) && !Number.isSafeInteger(actual))
      ? maximum
      : Math.max(actual, maximum);
  return freezeError({
    kind: 'budget-exceeded',
    limit,
    actual: boundedActual,
    maximum,
  });
}

function syntheticFailure(message: string): CandidateRasterizerFailureV1 {
  return Object.freeze({
    kind: 'operation-failed',
    operation: 'export-root',
    code: 'internal-error',
    rootId: null,
    message: message.slice(
      0,
      CANDIDATE_RENDER_SET_LIMITS.maxBoundaryStringCodeUnits,
    ),
  });
}

function rasterizerError(
  location: FailureLocation,
  failures: readonly CandidateRasterizerFailureV1[],
): CandidateRenderSetErrorV1 {
  return freezeError({
    kind: 'rasterizer-failed',
    stage: location.stage,
    artifactId: location.artifactId,
    failures: Object.freeze([...failures]),
  });
}

function failureResult(
  errors: readonly CandidateRenderSetErrorV1[],
  degradations: readonly CandidateRenderDegradationV1[] = [],
): CandidateRenderSetResultV1 {
  return Object.freeze({
    ok: false,
    errors: Object.freeze([...errors]),
    degradations: Object.freeze([...degradations]),
  });
}

function successResult(
  artifacts: readonly CandidateRenderedArtifactV1[],
  degradations: readonly CandidateRenderDegradationV1[],
): CandidateRenderSetResultV1 {
  return Object.freeze({
    ok: true,
    artifacts: Object.freeze([...artifacts]),
    degradations: Object.freeze([...degradations]),
  });
}

function safeErrorMessage(value: unknown, fallback: string): string {
  try {
    if (
      value instanceof Error &&
      typeof value.message === 'string' &&
      value.message.length > 0
    ) {
      return value.message.slice(
        0,
        CANDIDATE_RENDER_SET_LIMITS.maxBoundaryStringCodeUnits,
      );
    }
  } catch {
    // The fallback is deliberately independent of the thrown value.
  }
  return fallback;
}

function prefixedField(prefix: string, field: string): string {
  return field === 'request'
    ? prefix
    : field.startsWith('request.')
      ? `${prefix}${field.slice('request'.length)}`
      : prefix;
}

function mapPreflightFailure(
  error: SceneRasterizerBoundaryFailureV1,
  prefix: string,
  location: FailureLocation,
): CandidateRenderSetErrorV1 {
  const owned = cloneBoundaryFailure(error, 'preflight.error');
  switch (owned.kind) {
    case 'invalid-input':
      return invalidInputError(
        prefixedField(prefix, owned.field),
        owned.message,
      );
    case 'snapshot-hash-mismatch':
      return freezeError({
        kind: 'snapshot-hash-mismatch',
        expected: owned.expected,
        actual: owned.actual,
      });
    case 'cancelled':
      return cancelledError(owned.message);
    default:
      return rasterizerError(location, [owned]);
  }
}

function checkedTotal(
  current: number,
  addition: number,
  maximum: number,
): number | undefined {
  if (
    !Number.isSafeInteger(addition) ||
    addition < 0 ||
    current > maximum - addition
  ) {
    return undefined;
  }
  return current + addition;
}

function preparedResourceEvidence(prepared: PreparedSceneRasterizerRequestV1): {
  readonly count: number;
  readonly bytes: number;
} {
  const resources = [...prepared.resources.fonts, ...prepared.resources.images];
  let bytes = 0;
  for (const resource of resources) {
    const next = checkedTotal(
      bytes,
      resource.bytes.length,
      CANDIDATE_RENDER_SET_LIMITS.maxPreparedResourceBytes,
    );
    if (next === undefined) {
      return {
        count: resources.length,
        bytes: CANDIDATE_RENDER_SET_LIMITS.maxPreparedResourceBytes + 1,
      };
    }
    bytes = next;
  }
  return { count: resources.length, bytes };
}

function admitPreparedGroup(
  prepared: PreparedSceneRasterizerRequestV1,
  totals: PreparedTotals,
  location: FailureLocation,
): void {
  const evidence = preparedResourceEvidence(prepared);
  const additions = [
    {
      key: 'nodes' as const,
      amount: prepared.snapshot.nodes.length,
      maximum: CANDIDATE_RENDER_SET_LIMITS.maxPreparedNodes,
      limit: 'node-count' as const,
    },
    {
      key: 'resources' as const,
      amount: evidence.count,
      maximum: CANDIDATE_RENDER_SET_LIMITS.maxPreparedResources,
      limit: 'resource-count' as const,
    },
    {
      key: 'resourceBytes' as const,
      amount: evidence.bytes,
      maximum: CANDIDATE_RENDER_SET_LIMITS.maxPreparedResourceBytes,
      limit: 'input-resource-bytes' as const,
    },
  ];
  for (const addition of additions) {
    const next = checkedTotal(
      totals[addition.key],
      addition.amount,
      addition.maximum,
    );
    if (next === undefined) {
      const actual = Math.max(
        addition.maximum + 1,
        totals[addition.key] + addition.amount,
      );
      throw new TypedResultError([
        rasterizerError(location, [
          Object.freeze({
            kind: 'resource-limit',
            limit: addition.limit,
            actual,
            maximum: addition.maximum,
          }),
        ]),
      ]);
    }
    totals[addition.key] = next;
  }
  totals.materializations += 1;
}

function ownViewport(
  viewport: SceneRasterizerViewportV1,
): SceneRasterizerViewportV1 {
  const background =
    viewport.background.kind === 'transparent'
      ? Object.freeze({ kind: 'transparent' as const })
      : Object.freeze({
          kind: 'solid' as const,
          rgba: viewport.background.rgba,
        });
  return Object.freeze({
    scale: viewport.scale,
    width: viewport.width,
    height: viewport.height,
    contentsOnly: viewport.contentsOnly,
    background,
    maxOutputBytes: viewport.maxOutputBytes,
  });
}

function ownPreparedGroup(
  prepared: PreparedSceneRasterizerRequestV1,
): PreparedGroup {
  return Object.freeze({
    prepared,
    materialization: Object.freeze({
      snapshot: prepared.snapshot,
      resources: prepared.resources,
      snapshotHash: prepared.snapshotHash,
    }),
    rootIds: Object.freeze([...prepared.selection.rootIds]),
    viewport: ownViewport(prepared.viewport),
  });
}

function preflightGroup(
  input: {
    readonly materialization: unknown;
    readonly rootIds: readonly string[];
    readonly viewport: unknown;
  },
  state: ExecutionState,
  totals: PreparedTotals,
  prefix: string,
  location: FailureLocation,
): PreparedGroup {
  const timeoutMs = remainingWallTime(state, true);
  let result;
  try {
    result = preflightSceneRasterizerRequest({
      materialization: input.materialization,
      selection: { rootIds: input.rootIds },
      viewport: input.viewport,
      timeoutMs,
      signal: state.signal,
    });
  } catch (error) {
    remainingWallTime(state);
    throw new TypedResultError([
      rasterizerError(location, [
        syntheticFailure(safeErrorMessage(error, 'Preflight failed')),
      ]),
    ]);
  }
  remainingWallTime(state);
  if (!result.ok) {
    throw new TypedResultError([
      mapPreflightFailure(result.error, prefix, location),
    ]);
  }
  try {
    admitPreparedGroup(result.value, totals, location);
  } catch (error) {
    remainingWallTime(state);
    throw error;
  }
  const owned = ownPreparedGroup(result.value);
  remainingWallTime(state);
  return owned;
}

function prepareWholePlan(
  input: ProductInputSnapshot,
  state: ExecutionState,
): PreparedPlanGroups {
  const totals: PreparedTotals = {
    materializations: 0,
    nodes: 0,
    resources: 0,
    resourceBytes: 0,
  };
  const retained: PreparedGroup[] = [];
  try {
    const canonical = preflightGroup(
      input.canonical,
      state,
      totals,
      'canonical',
      { stage: 'canonical-root', artifactId: 'canonical-root:0000' },
    );
    retained.push(canonical);
    const variants = input.variants.map((variant, index) => {
      const artifactId = `responsive-variant:${String(index).padStart(4, '0')}`;
      const prepared = preflightGroup(
        variant,
        state,
        totals,
        `variants[${index}]`,
        { stage: 'responsive-variant', artifactId },
      );
      retained.push(prepared);
      return Object.freeze({ ...prepared, variantId: variant.variantId });
    });
    let contextual: PreparedPlanGroups['contextual'] = null;
    if (input.contextual) {
      const combinedRootIds = Object.freeze([
        ...input.contextual.neighbourRootIds,
        ...input.contextual.candidateRootIds,
      ]);
      const prepared = preflightGroup(
        { ...input.contextual, rootIds: combinedRootIds },
        state,
        totals,
        'contextual',
        { stage: 'contextual', artifactId: 'contextual' },
      );
      retained.push(prepared);
      contextual = Object.freeze({
        ...prepared,
        candidateRootIds: Object.freeze([...input.contextual.candidateRootIds]),
        neighbourRootIds: Object.freeze([...input.contextual.neighbourRootIds]),
      });
    }
    return Object.freeze({
      canonical,
      variants: Object.freeze(variants),
      contextual,
    });
  } catch (error) {
    retained.length = 0;
    throw error;
  }
}

function createExecutionPlan(
  input: ProductInputSnapshot,
  groups: PreparedPlanGroups,
): readonly PlannedCall[] {
  const plan: PlannedCall[] = groups.canonical.rootIds.map((rootId, index) =>
    Object.freeze({
      stage: 'canonical-root' as const,
      artifactId: `canonical-root:${String(index).padStart(4, '0')}`,
      artifactKind: 'root' as const,
      rootId,
      rootIds: Object.freeze([rootId]),
      prepared: groups.canonical,
    }),
  );
  if (input.contactSheet) {
    plan.push(
      Object.freeze({
        stage: 'contact-sheet',
        artifactId: 'contact-sheet',
        artifactKind: 'contact-sheet',
        rootIds: groups.canonical.rootIds,
        prepared: groups.canonical,
      }),
    );
  }
  for (const [index, variant] of groups.variants.entries()) {
    plan.push(
      Object.freeze({
        stage: 'responsive-variant',
        artifactId: `responsive-variant:${String(index).padStart(4, '0')}`,
        artifactKind: 'responsive-variant',
        variantId: variant.variantId,
        rootIds: variant.rootIds,
        prepared: variant,
      }),
    );
  }
  if (groups.contextual) {
    plan.push(
      Object.freeze({
        stage: 'contextual',
        artifactId: 'contextual',
        artifactKind: 'contextual',
        rootIds: groups.contextual.rootIds,
        prepared: groups.contextual,
      }),
    );
  }
  return Object.freeze(plan);
}

function exactLiteral(
  value: unknown,
  allowed: ReadonlySet<string>,
  field: string,
): string {
  if (typeof value !== 'string' || !allowed.has(value)) {
    throw new BoundaryValidationError(field, `${field} has an invalid literal`);
  }
  return value;
}

function cloneHash(value: unknown, field: string): string {
  if (typeof value !== 'string' || !HASH_PATTERN.test(value)) {
    throw new BoundaryValidationError(
      field,
      `${field} must be a lowercase prefixed SHA-256`,
    );
  }
  return value;
}

function cloneStringArray(
  value: unknown,
  maximum: number,
  field: string,
): readonly string[] {
  return Object.freeze(
    readDenseArray(value, maximum, field).map((entry, index) =>
      boundedString(entry, `${field}[${index}]`),
    ),
  );
}

function readRecordForKind(
  value: unknown,
  exactKeys: readonly string[],
  field: string,
  expectedKind: unknown,
): Record<string, unknown> {
  const record = readExactRecord(value, exactKeys, field);
  if (record.kind !== expectedKind) {
    throw new BoundaryValidationError(
      `${field}.kind`,
      `${field}.kind changed while the boundary was inspected`,
    );
  }
  return record;
}

function cloneBoundaryFailure(
  value: unknown,
  field: string,
): SceneRasterizerBoundaryFailureV1 {
  const kindRecord = readExactRecordWithDiscriminant(value, field);
  switch (kindRecord.kind) {
    case 'invalid-input': {
      const record = readRecordForKind(
        value,
        ['kind', 'field', 'message'],
        field,
        kindRecord.kind,
      );
      return Object.freeze({
        kind: 'invalid-input',
        field: boundedString(record.field, `${field}.field`),
        message: boundedString(record.message, `${field}.message`),
      });
    }
    case 'snapshot-hash-mismatch': {
      const record = readRecordForKind(
        value,
        ['kind', 'expected', 'actual'],
        field,
        kindRecord.kind,
      );
      return Object.freeze({
        kind: 'snapshot-hash-mismatch',
        expected: cloneHash(record.expected, `${field}.expected`),
        actual: cloneHash(record.actual, `${field}.actual`),
      });
    }
    case 'cancelled': {
      const record = readRecordForKind(
        value,
        ['kind', 'message'],
        field,
        kindRecord.kind,
      );
      return Object.freeze({
        kind: 'cancelled',
        message: boundedString(record.message, `${field}.message`),
      });
    }
    case 'layout-unsettled': {
      const record = readRecordForKind(
        value,
        ['kind', 'passes', 'stages'],
        field,
        kindRecord.kind,
      );
      return Object.freeze({
        kind: 'layout-unsettled',
        passes: nonNegativeSafeInteger(record.passes, `${field}.passes`),
        stages: cloneStringArray(
          record.stages,
          CANDIDATE_RENDER_SET_LIMITS.maxStagesPerFailure,
          `${field}.stages`,
        ),
      });
    }
    case 'missing-font': {
      const record = readRecordForKind(
        value,
        ['kind', 'resourceId'],
        field,
        kindRecord.kind,
      );
      return Object.freeze({
        kind: 'missing-font',
        resourceId: boundedString(record.resourceId, `${field}.resourceId`),
      });
    }
    case 'unsupported-font': {
      const record = readRecordForKind(
        value,
        ['kind', 'resourceId', 'reason'],
        field,
        kindRecord.kind,
      );
      return Object.freeze({
        kind: 'unsupported-font',
        resourceId: boundedString(record.resourceId, `${field}.resourceId`),
        reason: boundedString(record.reason, `${field}.reason`),
      });
    }
    case 'invalid-resource-acknowledgement': {
      const record = readRecordForKind(
        value,
        ['kind', 'issue', 'resourceKind', 'resourceId'],
        field,
        kindRecord.kind,
      );
      const resourceKind = exactLiteral(
        record.resourceKind,
        new Set(['font', 'image']),
        `${field}.resourceKind`,
      );
      return Object.freeze({
        kind: 'invalid-resource-acknowledgement',
        issue: exactLiteral(
          record.issue,
          ACK_ISSUES,
          `${field}.issue`,
        ) as Extract<
          CandidateRasterizerFailureV1,
          { readonly kind: 'invalid-resource-acknowledgement' }
        >['issue'],
        resourceKind: resourceKind as 'font' | 'image',
        resourceId: boundedString(record.resourceId, `${field}.resourceId`),
      });
    }
    case 'render-incomplete': {
      const record = readRecordForKind(
        value,
        ['kind', 'frames', 'elapsedMs'],
        field,
        kindRecord.kind,
      );
      return Object.freeze({
        kind: 'render-incomplete',
        frames: nonNegativeSafeInteger(record.frames, `${field}.frames`),
        elapsedMs: nonNegativeFiniteNumber(
          record.elapsedMs,
          `${field}.elapsedMs`,
        ),
      });
    }
    case 'resource-limit': {
      const record = readRecordForKind(
        value,
        ['kind', 'limit', 'actual', 'maximum'],
        field,
        kindRecord.kind,
      );
      const limit = exactLiteral(
        record.limit,
        RESOURCE_LIMITS,
        `${field}.limit`,
      ) as Extract<
        CandidateRasterizerFailureV1,
        { readonly kind: 'resource-limit' }
      >['limit'];
      const integerEvidence = INTEGER_RESOURCE_LIMITS.has(limit);
      return Object.freeze({
        kind: 'resource-limit',
        limit,
        actual: integerEvidence
          ? nonNegativeSafeInteger(record.actual, `${field}.actual`)
          : nonNegativeFiniteNumber(record.actual, `${field}.actual`),
        maximum: integerEvidence
          ? positiveSafeInteger(record.maximum, `${field}.maximum`)
          : positiveFiniteNumber(record.maximum, `${field}.maximum`),
      });
    }
    case 'operation-failed': {
      const record = readRecordForKind(
        value,
        ['kind', 'operation', 'code', 'rootId', 'message'],
        field,
        kindRecord.kind,
      );
      const rootId =
        record.rootId === null
          ? null
          : boundedString(record.rootId, `${field}.rootId`);
      return Object.freeze({
        kind: 'operation-failed',
        operation: exactLiteral(
          record.operation,
          FAILURE_OPERATIONS,
          `${field}.operation`,
        ) as Extract<
          CandidateRasterizerFailureV1,
          { readonly kind: 'operation-failed' }
        >['operation'],
        code: exactLiteral(
          record.code,
          FAILURE_CODES,
          `${field}.code`,
        ) as Extract<
          CandidateRasterizerFailureV1,
          { readonly kind: 'operation-failed' }
        >['code'],
        rootId,
        message: boundedString(record.message, `${field}.message`),
      });
    }
    default:
      throw new BoundaryValidationError(
        `${field}.kind`,
        `${field}.kind is invalid`,
      );
  }
}

function readExactRecordWithDiscriminant(
  value: unknown,
  field: string,
): { readonly kind: unknown } {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new BoundaryValidationError(field, `${field} must be an object`);
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new BoundaryValidationError(
      field,
      `${field} must have an ordinary object prototype`,
    );
  }
  const descriptor = Object.getOwnPropertyDescriptor(value, 'kind');
  if (
    descriptor === undefined ||
    !('value' in descriptor) ||
    descriptor.enumerable !== true
  ) {
    throw new BoundaryValidationError(
      `${field}.kind`,
      `${field}.kind is required`,
    );
  }
  return { kind: descriptor.value };
}

function cloneFailures(
  value: unknown,
  field: string,
): readonly SceneRasterizerBoundaryFailureV1[] {
  const entries = readDenseArray(
    value,
    CANDIDATE_RENDER_SET_LIMITS.maxFailuresPerResult,
    field,
  );
  if (entries.length === 0) {
    throw new BoundaryValidationError(field, `${field} must not be empty`);
  }
  return Object.freeze(
    entries.map((entry, index) =>
      cloneBoundaryFailure(entry, `${field}[${index}]`),
    ),
  );
}

function cloneIdentity(
  value: unknown,
  field: string,
): CandidateRendererIdentityV1 {
  const record = readExactRecord(
    value,
    ['rendererId', 'buildId', 'backend', 'colorProfile'],
    field,
  );
  return Object.freeze({
    rendererId: boundedString(record.rendererId, `${field}.rendererId`),
    buildId: boundedString(record.buildId, `${field}.buildId`),
    backend: boundedString(record.backend, `${field}.backend`),
    colorProfile: boundedString(record.colorProfile, `${field}.colorProfile`),
  });
}

function identitiesEqual(
  left: CandidateRendererIdentityV1,
  right: CandidateRendererIdentityV1,
): boolean {
  return (
    left.rendererId === right.rendererId &&
    left.buildId === right.buildId &&
    left.backend === right.backend &&
    left.colorProfile === right.colorProfile
  );
}

function cloneDiagnostic(
  value: unknown,
  field: string,
): CandidateRenderDiagnosticV1 {
  const record = readExactRecord(value, ['kind', 'feature', 'nodeId'], field);
  if (record.kind !== 'lossy-rendering') {
    throw new BoundaryValidationError(
      `${field}.kind`,
      `${field}.kind is invalid`,
    );
  }
  return Object.freeze({
    kind: 'lossy-rendering',
    feature: boundedString(record.feature, `${field}.feature`),
    nodeId:
      record.nodeId === null
        ? null
        : boundedString(record.nodeId, `${field}.nodeId`),
  });
}

function cloneDegradation(
  value: unknown,
  field: string,
): CandidateRenderDegradationV1 {
  const record = readExactRecord(
    value,
    ['kind', 'resourceId', 'reason'],
    field,
  );
  if (record.kind !== 'undecodable-image') {
    throw new BoundaryValidationError(
      `${field}.kind`,
      `${field}.kind is invalid`,
    );
  }
  return Object.freeze({
    kind: 'undecodable-image',
    resourceId: boundedString(record.resourceId, `${field}.resourceId`),
    reason: boundedString(record.reason, `${field}.reason`),
  });
}

function inspectAndCopyBytes(
  value: unknown,
  maximum: number,
  used: number,
): Uint8Array {
  let byteLength: number;
  let buffer: unknown;
  try {
    if (typedArrayTagGetter.call(value) !== 'Uint8Array') throw new TypeError();
    byteLength = typedArrayByteLengthGetter.call(value) as number;
    buffer = typedArrayBufferGetter.call(value);
    arrayBufferByteLengthGetter.call(buffer);
  } catch {
    throw new BoundaryValidationError(
      'rasterizer.result.artifact.pngBytes',
      'pngBytes must be a Uint8Array backed by an ordinary ArrayBuffer',
    );
  }
  if (!Number.isSafeInteger(byteLength) || byteLength <= 0) {
    throw new BoundaryValidationError(
      'rasterizer.result.artifact.pngBytes',
      'pngBytes must be non-empty',
    );
  }
  if (byteLength > maximum) throw new OutputBudgetError(used + byteLength);
  const copy = new Uint8Array(byteLength);
  try {
    typedArraySet.call(copy, value as Uint8Array);
  } catch {
    throw new BoundaryValidationError(
      'rasterizer.result.artifact.pngBytes',
      'pngBytes changed while being copied',
    );
  }
  return copy;
}

interface ParsedArtifact {
  readonly artifact: CandidateRenderedArtifactV1;
  readonly identity: CandidateRendererIdentityV1;
  readonly diagnosticsCount: number;
  readonly degradationsCount: number;
}

function parseSuccessfulArtifact(
  value: unknown,
  call: PlannedCall,
  maximumBytes: number,
  usedBytes: number,
  expectedIdentity: CandidateRendererIdentityV1 | undefined,
  aggregateDiagnostics: number,
  aggregateDegradations: number,
): ParsedArtifact {
  const field = 'rasterizer.result.artifact';
  const record = readExactRecord(
    value,
    [
      'sourceSnapshotHash',
      'rootIds',
      'pngBytes',
      'sha256',
      'width',
      'height',
      'renderer',
      'diagnostics',
      'degradations',
    ],
    field,
  );
  const sourceSnapshotHash = cloneHash(
    record.sourceSnapshotHash,
    `${field}.sourceSnapshotHash`,
  );
  if (sourceSnapshotHash !== call.prepared.materialization.snapshotHash) {
    throw new BoundaryValidationError(
      `${field}.sourceSnapshotHash`,
      'artifact source snapshot hash does not match the plan',
    );
  }
  const rootIds = cloneStringArray(
    record.rootIds,
    call.rootIds.length,
    `${field}.rootIds`,
  );
  if (
    rootIds.length !== call.rootIds.length ||
    rootIds.some((rootId, index) => rootId !== call.rootIds[index])
  ) {
    throw new BoundaryValidationError(
      `${field}.rootIds`,
      'artifact roots do not match the plan',
    );
  }
  const claimedDigest = cloneHash(record.sha256, `${field}.sha256`);
  const width = positiveSafeInteger(record.width, `${field}.width`);
  const height = positiveSafeInteger(record.height, `${field}.height`);
  if (
    width > CANDIDATE_RENDER_LIMITS.maxDimension ||
    height > CANDIDATE_RENDER_LIMITS.maxDimension ||
    width > CANDIDATE_RENDER_LIMITS.maxPixels / height
  ) {
    throw new BoundaryValidationError(
      field,
      'artifact dimensions exceed renderer limits',
    );
  }
  const renderer = cloneIdentity(record.renderer, `${field}.renderer`);
  if (expectedIdentity && !identitiesEqual(renderer, expectedIdentity)) {
    throw new BoundaryValidationError(
      `${field}.renderer`,
      'renderer identity changed within set',
    );
  }
  const rawDiagnostics = readDenseArray(
    record.diagnostics,
    Math.min(
      CANDIDATE_RENDER_SET_LIMITS.maxDiagnosticsPerArtifact,
      CANDIDATE_RENDER_SET_LIMITS.maxAggregateDiagnostics -
        aggregateDiagnostics,
    ),
    `${field}.diagnostics`,
  );
  const rawDegradations = readDenseArray(
    record.degradations,
    Math.min(
      CANDIDATE_RENDER_SET_LIMITS.maxDegradationsPerArtifact,
      CANDIDATE_RENDER_SET_LIMITS.maxAggregateDegradations -
        aggregateDegradations,
    ),
    `${field}.degradations`,
  );
  const diagnostics = Object.freeze(
    rawDiagnostics.map((entry, index) =>
      cloneDiagnostic(entry, `${field}.diagnostics[${index}]`),
    ),
  );
  const degradations = Object.freeze(
    rawDegradations.map((entry, index) =>
      cloneDegradation(entry, `${field}.degradations[${index}]`),
    ),
  );
  const pngBytes = inspectAndCopyBytes(
    record.pngBytes,
    maximumBytes,
    usedBytes,
  );
  const actualDigest = `sha256:${sha256Bytes(pngBytes)}`;
  if (claimedDigest !== actualDigest) {
    throw new BoundaryValidationError(
      `${field}.sha256`,
      'artifact digest does not match PNG bytes',
    );
  }
  const base = {
    artifactId: call.artifactId,
    sourceSnapshotHash,
    rootIds,
    pngBytes,
    sha256: actualDigest,
    width,
    height,
    renderer,
    diagnostics,
    degradations,
  };
  let artifact: CandidateRenderedArtifactV1;
  switch (call.artifactKind) {
    case 'root':
      artifact = Object.freeze({
        ...base,
        artifactKind: 'root',
        rootId: call.rootId!,
      });
      break;
    case 'responsive-variant':
      artifact = Object.freeze({
        ...base,
        artifactKind: 'responsive-variant',
        variantId: call.variantId!,
      });
      break;
    case 'contact-sheet':
      artifact = Object.freeze({ ...base, artifactKind: 'contact-sheet' });
      break;
    case 'contextual':
      artifact = Object.freeze({ ...base, artifactKind: 'contextual' });
      break;
  }
  return {
    artifact,
    identity: renderer,
    diagnosticsCount: diagnostics.length,
    degradationsCount: degradations.length,
  };
}

type ParsedRasterizerResult =
  | { readonly ok: true; readonly artifact: unknown }
  | {
      readonly ok: false;
      readonly failures: readonly SceneRasterizerBoundaryFailureV1[];
    };

function parseRasterizerResult(value: unknown): ParsedRasterizerResult {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new BoundaryValidationError(
      'rasterizer.result',
      'rasterizer result must be an object',
    );
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new BoundaryValidationError(
      'rasterizer.result',
      'rasterizer result must have an ordinary object prototype',
    );
  }
  const okDescriptor = Object.getOwnPropertyDescriptor(value, 'ok');
  if (
    okDescriptor === undefined ||
    !('value' in okDescriptor) ||
    okDescriptor.enumerable !== true ||
    typeof okDescriptor.value !== 'boolean'
  ) {
    throw new BoundaryValidationError(
      'rasterizer.result.ok',
      'rasterizer result ok is invalid',
    );
  }
  if (okDescriptor.value) {
    const record = readExactRecord(
      value,
      ['ok', 'artifact'],
      'rasterizer.result',
    );
    if (record.ok !== true) {
      throw new BoundaryValidationError(
        'rasterizer.result.ok',
        'rasterizer result ok changed while the boundary was inspected',
      );
    }
    return { ok: true, artifact: record.artifact };
  }
  const record = readExactRecord(
    value,
    ['ok', 'failures'],
    'rasterizer.result',
  );
  if (record.ok !== false) {
    throw new BoundaryValidationError(
      'rasterizer.result.ok',
      'rasterizer result ok changed while the boundary was inspected',
    );
  }
  return {
    ok: false,
    failures: cloneFailures(record.failures, 'rasterizer.result.failures'),
  };
}

function mapRendererFailures(
  failures: readonly SceneRasterizerBoundaryFailureV1[],
  call: PlannedCall,
  usedOutputBytes: number,
  effectiveOutputMaximum: number,
  effectiveWallMaximum: number,
  aggregateOutputMaximum: number,
  aggregateWallMaximum: number,
): readonly CandidateRenderSetErrorV1[] {
  const errors: CandidateRenderSetErrorV1[] = [];
  const candidateFailures: CandidateRasterizerFailureV1[] = [];
  const flushCandidateFailures = () => {
    if (candidateFailures.length === 0) return;
    errors.push(rasterizerError(call, candidateFailures));
    candidateFailures.length = 0;
  };
  const pushMappedError = (error: CandidateRenderSetErrorV1) => {
    flushCandidateFailures();
    errors.push(error);
  };
  for (const failure of failures) {
    switch (failure.kind) {
      case 'invalid-input':
        pushMappedError(invalidInputError(failure.field, failure.message));
        break;
      case 'snapshot-hash-mismatch':
        pushMappedError(
          freezeError({
            kind: 'snapshot-hash-mismatch',
            expected: failure.expected,
            actual: failure.actual,
          }),
        );
        break;
      case 'cancelled':
        pushMappedError(cancelledError(failure.message));
        break;
      case 'resource-limit':
        if (failure.limit === 'wall-time') {
          if (
            !Number.isFinite(failure.actual) ||
            failure.actual < 0 ||
            (Number.isInteger(failure.actual) &&
              !Number.isSafeInteger(failure.actual)) ||
            !Number.isFinite(failure.maximum) ||
            failure.maximum <= 0 ||
            (Number.isInteger(failure.maximum) &&
              !Number.isSafeInteger(failure.maximum))
          ) {
            candidateFailures.push(
              syntheticFailure(
                'Renderer wall-time evidence cannot be reported safely',
              ),
            );
            break;
          }
          if (
            failure.maximum === effectiveWallMaximum &&
            failure.actual >= failure.maximum
          ) {
            pushMappedError(
              budgetError(
                'wall-time',
                Math.max(aggregateWallMaximum, failure.actual),
                aggregateWallMaximum,
              ),
            );
          } else {
            candidateFailures.push(failure);
          }
        } else if (
          failure.limit === 'output-bytes' &&
          effectiveOutputMaximum < call.prepared.viewport.maxOutputBytes &&
          failure.maximum === effectiveOutputMaximum &&
          failure.actual > failure.maximum
        ) {
          const aggregateActual = checkedTotal(
            usedOutputBytes,
            failure.actual,
            Number.MAX_SAFE_INTEGER,
          );
          if (aggregateActual === undefined) {
            candidateFailures.push(
              syntheticFailure(
                'Renderer output-byte evidence cannot be aggregated safely',
              ),
            );
            break;
          }
          pushMappedError(
            budgetError(
              'output-bytes',
              Math.max(usedOutputBytes + 1, aggregateActual),
              aggregateOutputMaximum,
            ),
          );
        } else {
          candidateFailures.push(failure);
        }
        break;
      case 'operation-failed':
        if (failure.code === 'deadline-exceeded') {
          pushMappedError(
            budgetError(
              'wall-time',
              aggregateWallMaximum,
              aggregateWallMaximum,
            ),
          );
        } else {
          candidateFailures.push(failure);
        }
        break;
      default:
        candidateFailures.push(failure);
        break;
    }
  }
  flushCandidateFailures();
  return Object.freeze(errors);
}

function syntheticResultFor(
  location: FailureLocation,
  error: unknown,
  degradations: readonly CandidateRenderDegradationV1[],
  fallback: string,
): CandidateRenderSetResultV1 {
  return failureResult(
    [
      rasterizerError(location, [
        syntheticFailure(safeErrorMessage(error, fallback)),
      ]),
    ],
    degradations,
  );
}

function interruptionResult(
  error: unknown,
  location: FailureLocation,
  budget: ProductInputSnapshot['budget'],
  degradations: readonly CandidateRenderDegradationV1[],
): CandidateRenderSetResultV1 {
  if (error instanceof TypedResultError) {
    return failureResult(error.errors, degradations);
  }
  if (error instanceof CancelledOperationError) {
    return failureResult([cancelledError()], degradations);
  }
  if (error instanceof WallBudgetExceededError) {
    return failureResult(
      [budgetError('wall-time', error.actual, budget.maxWallTimeMs)],
      degradations,
    );
  }
  if (
    error instanceof ClockValidationError ||
    error instanceof BoundaryValidationError
  ) {
    return syntheticResultFor(
      location,
      error,
      degradations,
      'Candidate render boundary failed',
    );
  }
  return syntheticResultFor(
    location,
    error,
    degradations,
    'Candidate render set failed',
  );
}

async function executePlan(
  rasterizer: Pick<SceneRasterizerV1, 'rasterize'>,
  plan: readonly PlannedCall[],
  input: ProductInputSnapshot,
  state: ExecutionState,
): Promise<CandidateRenderSetResultV1> {
  const artifacts: CandidateRenderedArtifactV1[] = [];
  const degradations: CandidateRenderDegradationV1[] = [];
  let usedOutputBytes = 0;
  let aggregateDiagnostics = 0;
  let aggregateDegradations = 0;
  let rendererIdentity: CandidateRendererIdentityV1 | undefined;

  for (const call of plan) {
    try {
      const timeoutMs = remainingWallTime(state, true);
      const remainingOutputBytes =
        input.budget.maxOutputBytes - usedOutputBytes;
      if (remainingOutputBytes <= 0) {
        throw new TypedResultError([
          budgetError(
            'output-bytes',
            Math.max(input.budget.maxOutputBytes + 1, usedOutputBytes + 1),
            input.budget.maxOutputBytes,
          ),
        ]);
      }
      const effectiveOutputMaximum = Math.min(
        call.prepared.viewport.maxOutputBytes,
        remainingOutputBytes,
      );
      const request = Object.freeze({
        materialization: call.prepared.materialization,
        selection: Object.freeze({ rootIds: Object.freeze([...call.rootIds]) }),
        viewport: Object.freeze({
          ...call.prepared.viewport,
          background: call.prepared.viewport.background,
          maxOutputBytes: effectiveOutputMaximum,
        }),
        timeoutMs,
        signal: state.signal,
      });

      let rawResult: SceneRasterizerResultV1 | unknown;
      try {
        rawResult = await rasterizer.rasterize(request);
      } catch (error) {
        remainingWallTime(state);
        return syntheticResultFor(
          call,
          error,
          degradations,
          'Rasterizer dependency threw',
        );
      }
      remainingWallTime(state);

      let parsed: ParsedRasterizerResult;
      try {
        parsed = parseRasterizerResult(rawResult);
      } catch (error) {
        remainingWallTime(state);
        return syntheticResultFor(
          call,
          error,
          degradations,
          'Malformed rasterizer result',
        );
      }
      remainingWallTime(state);
      if (!parsed.ok) {
        const errors = mapRendererFailures(
          parsed.failures,
          call,
          usedOutputBytes,
          effectiveOutputMaximum,
          timeoutMs,
          input.budget.maxOutputBytes,
          input.budget.maxWallTimeMs,
        );
        return failureResult(errors, degradations);
      }

      let parsedArtifact: ParsedArtifact;
      try {
        parsedArtifact = parseSuccessfulArtifact(
          parsed.artifact,
          call,
          effectiveOutputMaximum,
          usedOutputBytes,
          rendererIdentity,
          aggregateDiagnostics,
          aggregateDegradations,
        );
      } catch (error) {
        remainingWallTime(state);
        if (error instanceof OutputBudgetError) {
          if (error.actual > input.budget.maxOutputBytes) {
            return failureResult(
              [
                budgetError(
                  'output-bytes',
                  error.actual,
                  input.budget.maxOutputBytes,
                ),
              ],
              degradations,
            );
          }
        }
        return syntheticResultFor(
          call,
          error,
          degradations,
          'Malformed rasterizer artifact',
        );
      }
      remainingWallTime(state);
      const nextUsed = checkedTotal(
        usedOutputBytes,
        parsedArtifact.artifact.pngBytes.byteLength,
        input.budget.maxOutputBytes,
      );
      if (nextUsed === undefined) {
        return failureResult(
          [
            budgetError(
              'output-bytes',
              usedOutputBytes + parsedArtifact.artifact.pngBytes.byteLength,
              input.budget.maxOutputBytes,
            ),
          ],
          degradations,
        );
      }
      usedOutputBytes = nextUsed;
      aggregateDiagnostics += parsedArtifact.diagnosticsCount;
      aggregateDegradations += parsedArtifact.degradationsCount;
      rendererIdentity ??= parsedArtifact.identity;
      artifacts.push(parsedArtifact.artifact);
      degradations.push(...parsedArtifact.artifact.degradations);
    } catch (error) {
      return interruptionResult(error, call, input.budget, degradations);
    }
  }

  const finalLocation = plan.at(-1) ?? {
    stage: 'canonical-root' as const,
    artifactId: 'canonical-root:0000',
  };
  try {
    remainingWallTime(state);
  } catch (error) {
    return interruptionResult(error, finalLocation, input.budget, degradations);
  }
  return successResult(artifacts, degradations);
}

/**
 * Produces the complete candidate render set from verified, product-owned inputs.
 * No artifact is published unless every planned rasterization succeeds.
 */
export async function produceCandidateRenderSet(
  rasterizer: Pick<SceneRasterizerV1, 'rasterize'>,
  request: CandidateRenderSetRequestV1 | unknown,
  signal: AbortSignal,
): Promise<CandidateRenderSetResultV1> {
  const initialLocation: FailureLocation = {
    stage: 'canonical-root',
    artifactId: 'canonical-root:0000',
  };
  let start: number;
  try {
    start = readClock();
  } catch (error) {
    return syntheticResultFor(
      initialLocation,
      error,
      [],
      'Monotonic clock failed',
    );
  }

  let input: ProductInputSnapshot;
  try {
    input = snapshotProductInput(request);
    if (!isGenuineAbortSignal(signal)) {
      throw new BoundaryValidationError(
        'signal',
        'signal must be a genuine AbortSignal',
      );
    }
  } catch (error) {
    if (error instanceof OutputArtifactCountError) {
      return failureResult([
        budgetError('artifact-count', error.actual, error.maximum),
      ]);
    }
    if (error instanceof BoundaryValidationError) {
      return failureResult([invalidInputError(error.field, error.message)]);
    }
    return syntheticResultFor(
      initialLocation,
      error,
      [],
      'Candidate render input failed',
    );
  }
  if (isSignalAborted(signal)) {
    return failureResult([cancelledError()]);
  }

  const state: ExecutionState = {
    signal,
    start,
    lastNow: start,
    maxWallTimeMs: input.budget.maxWallTimeMs,
  };
  let groups: PreparedPlanGroups;
  try {
    groups = prepareWholePlan(input, state);
  } catch (error) {
    return interruptionResult(error, initialLocation, input.budget, []);
  }
  const plan = createExecutionPlan(input, groups);
  return await executePlan(rasterizer, plan, input, state);
}
