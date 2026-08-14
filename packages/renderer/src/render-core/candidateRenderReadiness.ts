import type {
  CandidateRasterizerFailureV1,
  CandidateRenderDegradationV1,
  CandidateRenderDiagnosticV1,
  CandidateRenderRequiredResourceV1,
  CandidateRenderResourceAcknowledgementV1,
  CandidateRenderSettleBudgetV1,
  CandidateRenderSettleEvidenceV1,
} from './candidateRenderContracts';
import type { SceneResourceCollectionDiagnosticV1 } from './collectSceneResources';
import { CANDIDATE_RENDER_LIMITS } from './candidateRenderLimits';
import {
  isCandidateScaledDimensionWithinLimits,
  isCandidateScaledPixelCountWithinLimits,
} from './candidateRenderLimits';
import type { PreparedSceneRasterizerRequestV1 } from './SceneRasterizer';
import type { SceneRasterizerApplySnapshotResultV1 } from './candidateRenderHost';

export interface CandidateRenderCollectionReadinessV1 {
  readonly failures: readonly CandidateRasterizerFailureV1[];
  readonly degradations: readonly CandidateRenderDegradationV1[];
  readonly diagnostics: readonly CandidateRenderDiagnosticV1[];
}

export interface CandidateRenderResourceReadinessV1 {
  readonly failures: readonly CandidateRasterizerFailureV1[];
  readonly degradations: readonly CandidateRenderDegradationV1[];
}

const candidateRenderHostFactErrors = new WeakSet<object>();

class CandidateRenderHostFactError extends Error {
  constructor(message: string) {
    super(message);
    candidateRenderHostFactErrors.add(this);
  }
}

const HASH_PATTERN = /^sha256:[a-f0-9]{64}$/;
const MAX_REASON_CODE_UNITS = 1_024;

function hostFactError(message: string): never {
  throw new CandidateRenderHostFactError(message);
}

function isObjectLike(value: unknown): value is object {
  return (
    (typeof value === 'object' && value !== null) || typeof value === 'function'
  );
}

function isCandidateRenderHostFactError(
  value: unknown,
): value is CandidateRenderHostFactError {
  return isObjectLike(value) && candidateRenderHostFactErrors.has(value);
}

function captureRecord(
  value: unknown,
  maximumKeys: number,
  label: string,
): Readonly<Record<string, unknown>> {
  try {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      return hostFactError(`${label} must be an object`);
    }
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
      return hostFactError(`${label} must have an ordinary prototype`);
    }
    const keys = Reflect.ownKeys(value);
    if (keys.length > maximumKeys) {
      return hostFactError(`${label} exceeds its key-count bound`);
    }
    const output: Record<string, unknown> = Object.create(null) as Record<
      string,
      unknown
    >;
    for (const key of keys) {
      if (typeof key !== 'string') {
        return hostFactError(`${label} must not have symbol fields`);
      }
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (
        descriptor === undefined ||
        !('value' in descriptor) ||
        descriptor.enumerable !== true
      ) {
        return hostFactError(`${label}.${key} must be own enumerable data`);
      }
      output[key] = descriptor.value;
    }
    return Object.freeze(output);
  } catch (error) {
    if (isCandidateRenderHostFactError(error)) throw error;
    return hostFactError(`${label} reflection failed`);
  }
}

function exactKeys(
  record: Readonly<Record<string, unknown>>,
  expected: readonly string[],
  label: string,
): void {
  const keys = Object.keys(record);
  const expectedSet = new Set(expected);
  if (
    keys.length !== expected.length ||
    keys.some((key) => !expectedSet.has(key))
  ) {
    hostFactError(`${label} has an invalid field set`);
  }
}

function captureDenseArray(
  value: unknown,
  maximum: number,
  label: string,
): readonly unknown[] {
  try {
    if (!Array.isArray(value))
      return hostFactError(`${label} must be an array`);
    if (Object.getPrototypeOf(value) !== Array.prototype) {
      return hostFactError(`${label} must have the ordinary array prototype`);
    }
    const lengthDescriptor = Object.getOwnPropertyDescriptor(value, 'length');
    if (lengthDescriptor === undefined || !('value' in lengthDescriptor)) {
      return hostFactError(`${label}.length must be data`);
    }
    const length = lengthDescriptor.value;
    if (!Number.isInteger(length) || length < 0 || length > maximum) {
      return hostFactError(`${label} exceeds its count bound`);
    }
    const keys = Reflect.ownKeys(value);
    if (keys.length !== length + 1) {
      return hostFactError(`${label} must be dense with no extra fields`);
    }
    const output = new Array<unknown>(length);
    for (let index = 0; index < length; index += 1) {
      const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
      if (
        descriptor === undefined ||
        !('value' in descriptor) ||
        descriptor.enumerable !== true
      ) {
        return hostFactError(`${label}[${index}] must be own enumerable data`);
      }
      output[index] = descriptor.value;
    }
    return Object.freeze(output);
  } catch (error) {
    if (isCandidateRenderHostFactError(error)) throw error;
    return hostFactError(`${label} reflection failed`);
  }
}

function nonEmptyString(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    return hostFactError(`${label} must be a non-empty string`);
  }
  return value;
}

function nonNegativeInteger(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    return hostFactError(`${label} must be a non-negative integer`);
  }
  return value;
}

function positiveInteger(value: unknown, label: string): number {
  const number = nonNegativeInteger(value, label);
  if (number === 0) return hostFactError(`${label} must be positive`);
  return number;
}

function finiteNumber(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return hostFactError(`${label} must be finite`);
  }
  return value;
}

function snapshotDiagnostic(
  value: unknown,
  label: string,
): CandidateRenderDiagnosticV1 {
  const record = captureRecord(value, 3, label);
  exactKeys(record, ['kind', 'feature', 'nodeId'], label);
  if (record.kind !== 'lossy-rendering') {
    return hostFactError(`${label}.kind is invalid`);
  }
  return Object.freeze({
    kind: 'lossy-rendering',
    feature: nonEmptyString(record.feature, `${label}.feature`),
    nodeId:
      record.nodeId === null
        ? null
        : nonEmptyString(record.nodeId, `${label}.nodeId`),
  });
}

export function snapshotCandidateRenderApplySnapshotResult(
  value: unknown,
  prepared: PreparedSceneRasterizerRequestV1,
): SceneRasterizerApplySnapshotResultV1 {
  const record = captureRecord(value, 2, 'apply snapshot result');
  exactKeys(record, ['rootBounds', 'diagnostics'], 'apply snapshot result');
  const rawBounds = captureDenseArray(
    record.rootBounds,
    prepared.selection.rootIds.length,
    'apply snapshot result.rootBounds',
  );
  if (rawBounds.length !== prepared.selection.rootIds.length) {
    return hostFactError(
      'apply snapshot root bounds must match selection count',
    );
  }
  const rootBounds = rawBounds.map((entry, index) => {
    const label = `apply snapshot result.rootBounds[${index}]`;
    const item = captureRecord(entry, 2, label);
    exactKeys(item, ['rootId', 'bounds'], label);
    const rootId = nonEmptyString(item.rootId, `${label}.rootId`);
    if (rootId !== prepared.selection.rootIds[index]) {
      return hostFactError(
        'apply snapshot root bounds order is not a bijection',
      );
    }
    const bounds = captureRecord(item.bounds, 2, `${label}.bounds`);
    exactKeys(bounds, ['width', 'height'], `${label}.bounds`);
    const width = finiteNumber(bounds.width, `${label}.bounds.width`);
    const height = finiteNumber(bounds.height, `${label}.bounds.height`);
    if (
      !isCandidateScaledDimensionWithinLimits(width, prepared.viewport.scale) ||
      !isCandidateScaledDimensionWithinLimits(
        height,
        prepared.viewport.scale,
      ) ||
      !isCandidateScaledPixelCountWithinLimits(
        width,
        height,
        prepared.viewport.scale,
      )
    ) {
      return hostFactError(
        'apply snapshot root bounds exceed candidate limits',
      );
    }
    return Object.freeze({
      rootId,
      bounds: Object.freeze({ width, height }),
    });
  });
  const diagnostics = captureDenseArray(
    record.diagnostics,
    CANDIDATE_RENDER_LIMITS.maxNodes,
    'apply snapshot result.diagnostics',
  ).map((entry, index) =>
    snapshotDiagnostic(entry, `apply snapshot result.diagnostics[${index}]`),
  );
  return Object.freeze({
    rootBounds: Object.freeze(rootBounds),
    diagnostics: Object.freeze(diagnostics),
  });
}

export function snapshotCandidateRenderSettleEvidence(
  value: unknown,
  budget: CandidateRenderSettleBudgetV1,
): CandidateRenderSettleEvidenceV1 {
  const record = captureRecord(value, 3, 'settle evidence');
  exactKeys(record, ['status', 'frames', 'elapsedMs'], 'settle evidence');
  if (record.status !== 'full' && record.status !== 'exhausted') {
    return hostFactError('settle evidence.status is invalid');
  }
  const frames = nonNegativeInteger(record.frames, 'settle evidence.frames');
  const elapsedMs = finiteNumber(record.elapsedMs, 'settle evidence.elapsedMs');
  if (frames > budget.maxFrames) {
    return hostFactError('settle evidence.frames exceeds the supplied budget');
  }
  if (elapsedMs < 0 || elapsedMs > budget.maxWallTimeMs) {
    return hostFactError(
      'settle evidence.elapsedMs exceeds the supplied budget',
    );
  }
  return Object.freeze({ status: record.status, frames, elapsedMs });
}

export function mergeCandidateRenderDegradations(
  ...inputs: readonly (readonly CandidateRenderDegradationV1[])[]
): readonly CandidateRenderDegradationV1[] {
  const unique = new Map<string, CandidateRenderDegradationV1>();
  for (const input of inputs) {
    for (const degradation of input) {
      const owned = Object.freeze({
        kind: 'undecodable-image' as const,
        resourceId: degradation.resourceId,
        reason: degradation.reason,
      });
      unique.set(`${owned.resourceId}\u0000${owned.reason}`, owned);
    }
  }
  return Object.freeze(
    [...unique.values()].sort(
      (left, right) =>
        compareCodeUnits(left.resourceId, right.resourceId) ||
        compareCodeUnits(left.reason, right.reason),
    ),
  );
}

function snapshotAcknowledgement(
  value: unknown,
  index: number,
): CandidateRenderResourceAcknowledgementV1 {
  const label = `resource acknowledgements[${index}]`;
  const record = captureRecord(value, 7, label);
  const status = record.status;
  const kind = record.kind;
  if (status !== 'ready' && status !== 'unsupported') {
    return hostFactError(`${label}.status is invalid`);
  }
  if (kind !== 'font' && kind !== 'image') {
    return hostFactError(`${label}.kind is invalid`);
  }
  const common = {
    status,
    kind,
    id: nonEmptyString(record.id, `${label}.id`),
    contentHash: nonEmptyString(record.contentHash, `${label}.contentHash`),
    byteLength: nonNegativeInteger(record.byteLength, `${label}.byteLength`),
  };
  if (!HASH_PATTERN.test(common.contentHash)) {
    return hostFactError(`${label}.contentHash is invalid`);
  }
  if (status === 'unsupported') {
    exactKeys(
      record,
      ['status', 'kind', 'id', 'contentHash', 'byteLength', 'reason'],
      label,
    );
    const reason = nonEmptyString(record.reason, `${label}.reason`);
    if (reason.length > MAX_REASON_CODE_UNITS) {
      return hostFactError(`${label}.reason exceeds its length bound`);
    }
    return Object.freeze({ ...common, status, kind, reason });
  }
  if (kind === 'font') {
    exactKeys(
      record,
      ['status', 'kind', 'id', 'contentHash', 'byteLength'],
      label,
    );
    return Object.freeze({ ...common, status, kind });
  }
  exactKeys(
    record,
    [
      'status',
      'kind',
      'id',
      'contentHash',
      'byteLength',
      'decodedWidth',
      'decodedHeight',
    ],
    label,
  );
  return Object.freeze({
    ...common,
    status,
    kind,
    decodedWidth: positiveInteger(record.decodedWidth, `${label}.decodedWidth`),
    decodedHeight: positiveInteger(
      record.decodedHeight,
      `${label}.decodedHeight`,
    ),
  });
}

function resourceKey(kind: 'font' | 'image', id: string): string {
  return `${kind}\u0000${id}`;
}

type InvalidAcknowledgementFailure = Extract<
  CandidateRasterizerFailureV1,
  { readonly kind: 'invalid-resource-acknowledgement' }
>;

function invalidAcknowledgement(
  issue: InvalidAcknowledgementFailure['issue'],
  resourceKind: InvalidAcknowledgementFailure['resourceKind'],
  resourceId: string,
): InvalidAcknowledgementFailure {
  return Object.freeze({
    kind: 'invalid-resource-acknowledgement',
    issue,
    resourceKind,
    resourceId,
  });
}

function failureTuple(
  failure: CandidateRasterizerFailureV1,
): readonly string[] {
  if (failure.kind === 'invalid-resource-acknowledgement') {
    return [
      failure.kind,
      failure.resourceKind,
      failure.resourceId,
      failure.issue,
      '',
    ];
  }
  if (failure.kind === 'unsupported-font') {
    return [failure.kind, '', failure.resourceId, '', failure.reason];
  }
  return [failure.kind, '', '', '', ''];
}

function compareTuple(
  left: readonly string[],
  right: readonly string[],
): number {
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const compared = compareCodeUnits(left[index] ?? '', right[index] ?? '');
    if (compared !== 0) return compared;
  }
  return 0;
}

export function reduceCandidateRenderResourceAcknowledgements(
  requiredResources: readonly CandidateRenderRequiredResourceV1[],
  value: unknown,
): CandidateRenderResourceReadinessV1 {
  const acknowledgements = captureDenseArray(
    value,
    CANDIDATE_RENDER_LIMITS.maxResources + 1,
    'resource acknowledgements',
  ).map(snapshotAcknowledgement);
  const expected = new Map(
    requiredResources.map((resource) => [
      resourceKey(resource.kind, resource.id),
      resource,
    ]),
  );
  const groups = new Map<
    string,
    {
      readonly kind: 'font' | 'image';
      readonly id: string;
      readonly values: CandidateRenderResourceAcknowledgementV1[];
    }
  >();
  for (const acknowledgement of acknowledgements) {
    const key = resourceKey(acknowledgement.kind, acknowledgement.id);
    const group = groups.get(key);
    if (group) group.values.push(acknowledgement);
    else {
      groups.set(key, {
        kind: acknowledgement.kind,
        id: acknowledgement.id,
        values: [acknowledgement],
      });
    }
  }

  const failures: CandidateRasterizerFailureV1[] = [];
  const degradations: CandidateRenderDegradationV1[] = [];
  for (const [key, group] of groups) {
    const required = expected.get(key);
    if (!required) {
      failures.push(invalidAcknowledgement('extra', group.kind, group.id));
    }
    if (group.values.length > 1) {
      failures.push(invalidAcknowledgement('duplicate', group.kind, group.id));
      continue;
    }
    if (!required) continue;
    const acknowledgement = group.values[0]!;
    if (
      acknowledgement.contentHash !== required.contentHash ||
      acknowledgement.byteLength !== required.byteLength
    ) {
      failures.push(
        invalidAcknowledgement('identity-mismatch', required.kind, required.id),
      );
      continue;
    }
    if (acknowledgement.status === 'unsupported') {
      if (required.kind === 'font') {
        failures.push(
          Object.freeze({
            kind: 'unsupported-font',
            resourceId: required.id,
            reason: acknowledgement.reason,
          }),
        );
      } else {
        degradations.push(
          Object.freeze({
            kind: 'undecodable-image',
            resourceId: required.id,
            reason: acknowledgement.reason,
          }),
        );
      }
      continue;
    }
    if (
      required.kind === 'image' &&
      (acknowledgement.kind !== 'image' ||
        acknowledgement.decodedWidth !== required.declaredWidth ||
        acknowledgement.decodedHeight !== required.declaredHeight)
    ) {
      failures.push(
        invalidAcknowledgement(
          'decoded-dimensions-mismatch',
          required.kind,
          required.id,
        ),
      );
    }
  }
  for (const [key, required] of expected) {
    if (!groups.has(key)) {
      failures.push(
        invalidAcknowledgement('missing', required.kind, required.id),
      );
    }
  }

  const uniqueFailures = new Map<string, CandidateRasterizerFailureV1>();
  for (const failure of failures) {
    uniqueFailures.set(JSON.stringify(failureTuple(failure)), failure);
  }
  const uniqueDegradations = new Map<string, CandidateRenderDegradationV1>();
  for (const degradation of degradations) {
    uniqueDegradations.set(
      `${degradation.resourceId}\u0000${degradation.reason}`,
      degradation,
    );
  }
  return Object.freeze({
    failures: Object.freeze(
      [...uniqueFailures.values()].sort((left, right) =>
        compareTuple(failureTuple(left), failureTuple(right)),
      ),
    ),
    degradations: Object.freeze(
      [...uniqueDegradations.values()].sort(
        (left, right) =>
          compareCodeUnits(left.resourceId, right.resourceId) ||
          compareCodeUnits(left.reason, right.reason),
      ),
    ),
  });
}

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

export function reduceCandidateRenderCollectionDiagnostics(
  input: readonly SceneResourceCollectionDiagnosticV1[],
): CandidateRenderCollectionReadinessV1 {
  const missingFontIds = new Set<string>();
  const missingImageIds = new Set<string>();
  const diagnosticKeys = new Set<string>();
  const diagnostics: CandidateRenderDiagnosticV1[] = [];

  for (const entry of input) {
    if (entry.resourceKind === 'font') {
      missingFontIds.add(entry.resourceId);
      continue;
    }
    if (entry.resourceKind === 'image') {
      missingImageIds.add(entry.resourceId);
      continue;
    }
    const feature = `missing-resource:${entry.resourceKind}:${entry.resourceId}`;
    const nodeId =
      entry.referencedBy.kind === 'node' ? entry.referencedBy.id : null;
    const key = `${feature}\u0000${nodeId ?? ''}`;
    if (diagnosticKeys.has(key)) continue;
    diagnosticKeys.add(key);
    diagnostics.push(
      Object.freeze({ kind: 'lossy-rendering', feature, nodeId }),
    );
  }

  const failures = [...missingFontIds]
    .sort(compareCodeUnits)
    .map((resourceId) =>
      Object.freeze({ kind: 'missing-font' as const, resourceId }),
    );
  const degradations = [...missingImageIds]
    .sort(compareCodeUnits)
    .map((resourceId) =>
      Object.freeze({
        kind: 'undecodable-image' as const,
        resourceId,
        reason: 'missing from canonical materialization',
      }),
    );
  diagnostics.sort(
    (left, right) =>
      compareCodeUnits(left.feature, right.feature) ||
      compareCodeUnits(left.nodeId ?? '', right.nodeId ?? ''),
  );

  return Object.freeze({
    failures: Object.freeze(failures),
    degradations: Object.freeze(degradations),
    diagnostics: Object.freeze(diagnostics),
  });
}
