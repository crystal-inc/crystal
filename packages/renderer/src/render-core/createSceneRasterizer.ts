import {
  EXPORT_DEGRADATION_CODES,
  type ExportElementOutcome,
  type ExportError,
  type ExportReport,
  type ExportResult,
} from '@repo/engine/export';
import { decodeNativeSceneSnapshot } from '@repo/engine/serialization';
import type { SceneGraph } from '@repo/engine/scene';
import { sha256Bytes } from '@repo/shared';
import type {
  CandidateRasterizerFailureV1,
  CandidateRenderDegradationV1,
  CandidateRenderDiagnosticV1,
  CandidateRendererIdentityV1,
  CandidateRenderRequiredResourceV1,
} from './candidateRenderContracts';
import type { ExportChannel } from './readback/ExportChannel';
import type { FrozenSceneResourceSourceV1 } from './SceneResourceSource';
import { createFrozenSceneResourceSource } from './SceneResourceSource';
import type {
  PreparedSceneRasterizerRequestV1,
  SceneRasterizerRequestV1,
  SceneRasterizerResultV1,
  SceneRasterizerViewportV1,
} from './SceneRasterizer';
import { preflightSceneRasterizerRequest } from './SceneRasterizer';
import {
  CANDIDATE_RENDER_LIMITS,
  isCandidateDimensionWithinLimits,
  isCandidatePixelCountWithinLimits,
  isCandidateScaledDimensionWithinLimits,
  isCandidateScaledPixelCountWithinLimits,
} from './candidateRenderLimits';
import {
  addAbortSignalListener,
  isAbortSignalAborted,
  removeAbortSignalListener,
} from './abortSignalBoundary';

export interface SceneRasterizerRootBoundsV1 {
  readonly rootId: string;
  readonly bounds: { readonly width: number; readonly height: number };
}

export interface SceneRasterizerReadinessInputV1 {
  readonly graph: SceneGraph;
  readonly prepared: PreparedSceneRasterizerRequestV1;
  readonly selection: PreparedSceneRasterizerRequestV1['selection'];
  readonly requiredResources: readonly CandidateRenderRequiredResourceV1[];
  readonly source: FrozenSceneResourceSourceV1;
  readonly signal: AbortSignal;
  readonly remainingMs: number;
}

export type SceneRasterizerReadinessResultV1 =
  | {
      readonly ok: true;
      readonly rootBounds: readonly SceneRasterizerRootBoundsV1[];
      readonly diagnostics: readonly CandidateRenderDiagnosticV1[];
      readonly degradations: readonly CandidateRenderDegradationV1[];
    }
  | {
      readonly ok: false;
      readonly failures: readonly CandidateRasterizerFailureV1[];
    };

export interface SceneRasterizerReadinessV1 {
  prepare(
    input: SceneRasterizerReadinessInputV1,
  ):
    | SceneRasterizerReadinessResultV1
    | Promise<SceneRasterizerReadinessResultV1>;
}

export interface SceneRasterizerOrderedRootExportV1 {
  readonly rootId: string;
  readonly pngBytes: Uint8Array;
  readonly report: ExportReport;
}

export interface SceneRasterizerComposeResultV1 {
  readonly pngBytes: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly diagnostics: readonly CandidateRenderDiagnosticV1[];
}

export interface SceneRasterizerCaptureV1 {
  readonly exportChannel: ExportChannel;
  composePng(
    roots: readonly SceneRasterizerOrderedRootExportV1[],
    viewport: SceneRasterizerViewportV1,
    signal: AbortSignal,
  ): SceneRasterizerComposeResultV1 | Promise<SceneRasterizerComposeResultV1>;
}

export interface SceneRasterizerHostSessionV1 {
  readonly renderer: CandidateRendererIdentityV1;
  readonly capture: SceneRasterizerCaptureV1;
  dispose(): void | Promise<void>;
}

export interface CreateSceneRasterizerDependenciesV1 {
  createSession(
    graph: SceneGraph,
    signal: AbortSignal,
  ): SceneRasterizerHostSessionV1 | Promise<SceneRasterizerHostSessionV1>;
  readonly readiness: SceneRasterizerReadinessV1;
  readonly now?: () => number;
}

export interface SceneRasterizerV1 {
  rasterize(request: SceneRasterizerRequestV1 | unknown): Promise<SceneRasterizerResultV1>;
}

type LifecycleOperation = Extract<
  CandidateRasterizerFailureV1,
  { readonly kind: 'operation-failed' }
>['operation'];

class HostContractError extends Error {}

class MeasuredCandidateLimitError extends Error {
  readonly limit: 'dimension' | 'pixel-count' | 'output-bytes';
  readonly actual: number;
  readonly maximum: number;

  constructor(
    limit: MeasuredCandidateLimitError['limit'],
    actual: number,
    maximum: number,
  ) {
    super(`${limit} exceeds candidate limit`);
    this.limit = limit;
    this.actual = actual;
    this.maximum = maximum;
  }
}

function strictRecord(
  value: unknown,
  keys: readonly string[],
  label: string,
): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new HostContractError(`${label} must be an object`);
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new HostContractError(`${label} must have an ordinary prototype`);
  }
  const expected = new Set(keys);
  const actual = Reflect.ownKeys(value);
  if (
    actual.length !== keys.length ||
    actual.some((key) => typeof key !== 'string' || !expected.has(key))
  ) {
    throw new HostContractError(`${label} has an invalid field set`);
  }
  const output: Record<string, unknown> = {};
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (
      descriptor === undefined ||
      !('value' in descriptor) ||
      descriptor.enumerable !== true
    ) {
      throw new HostContractError(
        `${label}.${key} must be an own enumerable data field`,
      );
    }
    output[key] = descriptor.value;
  }
  return output;
}

function strictRecordWithOptional(
  value: unknown,
  required: readonly string[],
  optional: readonly string[],
  label: string,
): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new HostContractError(`${label} must be an object`);
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new HostContractError(`${label} must have an ordinary prototype`);
  }
  const allowed = new Set([...required, ...optional]);
  const actual = Reflect.ownKeys(value);
  if (actual.some((key) => typeof key !== 'string' || !allowed.has(key))) {
    throw new HostContractError(`${label} has an invalid field set`);
  }
  const output: Record<string, unknown> = {};
  for (const key of required) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (
      descriptor === undefined ||
      !('value' in descriptor) ||
      descriptor.enumerable !== true
    ) {
      throw new HostContractError(`${label}.${key} is required as data`);
    }
  }
  for (const key of actual as string[]) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key)!;
    if (!('value' in descriptor) || descriptor.enumerable !== true) {
      throw new HostContractError(`${label}.${key} must be enumerable data`);
    }
    output[key] = descriptor.value;
  }
  return output;
}

function strictFunction(value: unknown, label: string): (...args: never[]) => unknown {
  if (typeof value !== 'function') {
    throw new HostContractError(`${label} must be a function`);
  }
  return value as (...args: never[]) => unknown;
}

function strictArrayLength(value: unknown, maximum: number, label: string): number {
  if (!Array.isArray(value)) {
    throw new HostContractError(`${label} must be an array`);
  }
  let prototype: object | null;
  try {
    prototype = Object.getPrototypeOf(value);
  } catch {
    throw new HostContractError(`${label} prototype must be inspectable`);
  }
  if (prototype !== Array.prototype) {
    throw new HostContractError(`${label} must have the ordinary array prototype`);
  }
  const descriptor = Object.getOwnPropertyDescriptor(value, 'length');
  if (descriptor === undefined || !('value' in descriptor)) {
    throw new HostContractError(`${label} must have a data length`);
  }
  const length = descriptor.value as number;
  if (!Number.isInteger(length) || length < 0 || length > maximum) {
    throw new HostContractError(`${label} exceeds its count bound`);
  }
  return length;
}

function strictArray(value: unknown, maximum: number, label: string): unknown[] {
  const length = strictArrayLength(value, maximum, label);
  const keys = Reflect.ownKeys(value as object);
  if (keys.length !== length + 1) {
    throw new HostContractError(`${label} must be dense with no extra fields`);
  }
  const output: unknown[] = new Array(length);
  for (let index = 0; index < length; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
    if (
      descriptor === undefined ||
      !('value' in descriptor) ||
      descriptor.enumerable !== true
    ) {
      throw new HostContractError(`${label}[${index}] must be enumerable data`);
    }
    output[index] = descriptor.value;
  }
  return output;
}

function nonEmptyString(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new HostContractError(`${label} must be a non-empty string`);
  }
  return value;
}

function finiteNumber(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new HostContractError(`${label} must be finite`);
  }
  return value;
}

function nonNegativeInteger(value: unknown, label: string): number {
  const number = finiteNumber(value, label);
  if (!Number.isInteger(number) || number < 0) {
    throw new HostContractError(`${label} must be a non-negative integer`);
  }
  return number;
}

const typedArrayPrototype = Object.getPrototypeOf(Uint8Array.prototype) as object;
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

interface InspectedBytes {
  readonly value: Uint8Array;
  readonly byteLength: number;
}

function inspectBytes(value: unknown, label: string): InspectedBytes {
  let byteLength: number;
  let buffer: unknown;
  try {
    if (typedArrayTagGetter.call(value) !== 'Uint8Array') throw new TypeError();
    byteLength = typedArrayByteLengthGetter.call(value) as number;
    buffer = typedArrayBufferGetter.call(value);
    arrayBufferByteLengthGetter.call(buffer);
  } catch {
    throw new HostContractError(
      `${label} must be a Uint8Array backed by an ordinary ArrayBuffer`,
    );
  }
  if (byteLength <= 0) {
    throw new HostContractError(`${label} has an invalid byte length`);
  }
  return { value: value as Uint8Array, byteLength };
}

function copyInspectedBytes(inspected: InspectedBytes): Uint8Array {
  const copy = new Uint8Array(inspected.byteLength);
  typedArraySet.call(copy, inspected.value);
  return copy;
}

function snapshotBytes(
  value: unknown,
  maximum: number,
  label: string,
): Uint8Array {
  const inspected = inspectBytes(value, label);
  const { byteLength } = inspected;
  if (byteLength > maximum) {
    throw new MeasuredCandidateLimitError(
      'output-bytes',
      byteLength,
      maximum,
    );
  }
  return copyInspectedBytes(inspected);
}

function operationFailure(
  operation: LifecycleOperation,
  code: Extract<
    CandidateRasterizerFailureV1,
    { readonly kind: 'operation-failed' }
  >['code'],
  message: string,
  rootId: string | null = null,
): CandidateRasterizerFailureV1 {
  return Object.freeze({
    kind: 'operation-failed',
    operation,
    code,
    rootId,
    message,
  });
}

function failedResult(
  failures: readonly import('./SceneRasterizer').SceneRasterizerBoundaryFailureV1[],
): SceneRasterizerResultV1 {
  return Object.freeze({
    ok: false,
    failures: Object.freeze([...failures]),
  });
}

function cloneIdentity(value: unknown): CandidateRendererIdentityV1 {
  const record = strictRecord(
    value,
    ['rendererId', 'buildId', 'backend', 'colorProfile'],
    'session.renderer',
  );
  return Object.freeze({
    rendererId: nonEmptyString(record.rendererId, 'session.renderer.rendererId'),
    buildId: nonEmptyString(record.buildId, 'session.renderer.buildId'),
    backend: nonEmptyString(record.backend, 'session.renderer.backend'),
    colorProfile: nonEmptyString(
      record.colorProfile,
      'session.renderer.colorProfile',
    ),
  });
}

function cloneDiagnostic(value: unknown, label: string): CandidateRenderDiagnosticV1 {
  const record = strictRecord(
    value,
    ['kind', 'feature', 'nodeId'],
    label,
  );
  if (record.kind !== 'lossy-rendering') {
    throw new HostContractError(`${label}.kind is invalid`);
  }
  const nodeId =
    record.nodeId === null
      ? null
      : nonEmptyString(record.nodeId, `${label}.nodeId`);
  return Object.freeze({
    kind: 'lossy-rendering',
    feature: nonEmptyString(record.feature, `${label}.feature`),
    nodeId,
  });
}

function cloneDiagnostics(
  value: unknown,
  maximum: number,
  label: string,
): readonly CandidateRenderDiagnosticV1[] {
  return Object.freeze(
    strictArray(value, maximum, label).map((entry, index) =>
      cloneDiagnostic(entry, `${label}[${index}]`),
    ),
  );
}

function cloneDegradation(
  value: unknown,
  label: string,
): CandidateRenderDegradationV1 {
  const record = strictRecord(
    value,
    ['kind', 'resourceId', 'reason'],
    label,
  );
  if (record.kind !== 'undecodable-image') {
    throw new HostContractError(`${label}.kind is invalid`);
  }
  return Object.freeze({
    kind: 'undecodable-image',
    resourceId: nonEmptyString(record.resourceId, `${label}.resourceId`),
    reason: nonEmptyString(record.reason, `${label}.reason`),
  });
}

function cloneDegradations(
  value: unknown,
  maximum: number,
  label: string,
): readonly CandidateRenderDegradationV1[] {
  return Object.freeze(
    strictArray(value, maximum, label).map((entry, index) =>
      cloneDegradation(entry, `${label}[${index}]`),
    ),
  );
}

function cloneReason(value: unknown, label: string) {
  const record = strictRecordWithOptional(value, ['code'], ['detail'], label);
  const code = nonEmptyString(record.code, `${label}.code`);
  if (!EXPORT_DEGRADATION_CODES.includes(code as never)) {
    throw new HostContractError(`${label}.code is invalid`);
  }
  const detail =
    record.detail === undefined
      ? undefined
      : nonEmptyString(record.detail, `${label}.detail`);
  return Object.freeze({ code, ...(detail === undefined ? {} : { detail }) });
}

function cloneOutcome(
  value: unknown,
  nodeIds: ReadonlySet<string>,
  label: string,
): ExportElementOutcome {
  const kindRecord = strictRecordWithOptional(
    value,
    ['kind', 'nodeId'],
    ['reason'],
    label,
  );
  const nodeId = nonEmptyString(kindRecord.nodeId, `${label}.nodeId`);
  if (!nodeIds.has(nodeId)) {
    throw new HostContractError(`${label}.nodeId is outside the selected closure`);
  }
  if (kindRecord.kind === 'vector') {
    if (kindRecord.reason !== undefined) {
      throw new HostContractError(`${label}.reason is not allowed for vector`);
    }
    return Object.freeze({ kind: 'vector', nodeId });
  }
  if (
    kindRecord.kind !== 'rasterized' &&
    kindRecord.kind !== 'approximated' &&
    kindRecord.kind !== 'omitted'
  ) {
    throw new HostContractError(`${label}.kind is invalid`);
  }
  const reason = cloneReason(kindRecord.reason, `${label}.reason`);
  return Object.freeze({
    kind: kindRecord.kind,
    nodeId,
    reason,
  }) as ExportElementOutcome;
}

function cloneReport(
  value: unknown,
  maximum: number,
  nodeIds: ReadonlySet<string>,
  label: string,
): ExportReport {
  const record = strictRecord(value, ['outcomes'], label);
  const outcomes = strictArray(record.outcomes, maximum, `${label}.outcomes`).map(
    (outcome, index) =>
      cloneOutcome(outcome, nodeIds, `${label}.outcomes[${index}]`),
  );
  return Object.freeze({ outcomes: Object.freeze(outcomes) });
}

function cloneExportError(value: unknown, label: string): ExportError {
  const kindRecord = strictRecordWithOptional(
    value,
    ['kind'],
    ['limit', 'detail'],
    label,
  );
  if (kindRecord.kind === 'cancelled') {
    if (kindRecord.limit !== undefined || kindRecord.detail !== undefined) {
      throw new HostContractError(`${label} has fields invalid for cancelled`);
    }
    return Object.freeze({ kind: 'cancelled' });
  }
  if (kindRecord.kind === 'failed') {
    if (kindRecord.limit !== undefined) {
      throw new HostContractError(`${label}.limit is invalid for failed`);
    }
    const detail =
      kindRecord.detail === undefined
        ? undefined
        : nonEmptyString(kindRecord.detail, `${label}.detail`);
    return Object.freeze({
      kind: 'failed',
      ...(detail === undefined ? {} : { detail }),
    });
  }
  if (kindRecord.kind === 'resource-limit') {
    if (
      kindRecord.limit !== 'bytes' &&
      kindRecord.limit !== 'pixels' &&
      kindRecord.limit !== 'time'
    ) {
      throw new HostContractError(`${label}.limit is invalid`);
    }
    const detail =
      kindRecord.detail === undefined
        ? undefined
        : nonEmptyString(kindRecord.detail, `${label}.detail`);
    return Object.freeze({
      kind: 'resource-limit',
      limit: kindRecord.limit,
      ...(detail === undefined ? {} : { detail }),
    });
  }
  throw new HostContractError(`${label}.kind is invalid`);
}

type OwnedExportResult =
  | { readonly ok: true; readonly bytes: Uint8Array; readonly report: ExportReport }
  | { readonly ok: false; readonly error: ExportError; readonly report: ExportReport };

function snapshotExportResult(
  value: unknown,
  maximumBytes: number,
  retainedBytes: number,
  maximumOutcomes: number,
  nodeIds: ReadonlySet<string>,
): OwnedExportResult {
  if (value === null || typeof value !== 'object') {
    throw new HostContractError('export result must be an object');
  }
  const okDescriptor = Object.getOwnPropertyDescriptor(value, 'ok');
  if (
    okDescriptor === undefined ||
    !('value' in okDescriptor) ||
    okDescriptor.enumerable !== true
  ) {
    throw new HostContractError('export result.ok must be enumerable data');
  }
  if (okDescriptor.value === true) {
    const record = strictRecord(value, ['ok', 'bytes', 'report'], 'export result');
    const inspectedBytes = inspectBytes(record.bytes, 'export result.bytes');
    if (inspectedBytes.byteLength > maximumBytes - retainedBytes) {
      throw new MeasuredCandidateLimitError(
        'output-bytes',
        retainedBytes + inspectedBytes.byteLength,
        maximumBytes,
      );
    }
    const report = cloneReport(
      record.report,
      maximumOutcomes,
      nodeIds,
      'export result.report',
    );
    return Object.freeze({
      ok: true,
      bytes: copyInspectedBytes(inspectedBytes),
      report,
    });
  }
  if (okDescriptor.value === false) {
    const record = strictRecord(value, ['ok', 'error', 'report'], 'export result');
    return Object.freeze({
      ok: false,
      error: cloneExportError(record.error, 'export result.error'),
      report: cloneReport(
        record.report,
        maximumOutcomes,
        nodeIds,
        'export result.report',
      ),
    });
  }
  throw new HostContractError('export result.ok must be boolean');
}

function reportDiagnostics(report: ExportReport): readonly CandidateRenderDiagnosticV1[] {
  return Object.freeze(
    report.outcomes
      .filter(
        (outcome): outcome is Exclude<ExportElementOutcome, { kind: 'vector' }> =>
          outcome.kind !== 'vector',
      )
      .map((outcome) =>
        Object.freeze({
          kind: 'lossy-rendering' as const,
          feature: outcome.reason.code,
          nodeId: outcome.nodeId,
        }),
      ),
  );
}

function cloneCandidateFailure(
  value: unknown,
  label: string,
): CandidateRasterizerFailureV1 {
  if (value === null || typeof value !== 'object') {
    throw new HostContractError(`${label} must be an object`);
  }
  const kindDescriptor = Object.getOwnPropertyDescriptor(value, 'kind');
  if (
    kindDescriptor === undefined ||
    !('value' in kindDescriptor) ||
    kindDescriptor.enumerable !== true
  ) {
    throw new HostContractError(`${label}.kind must be enumerable data`);
  }
  switch (kindDescriptor.value) {
    case 'layout-unsettled': {
      const record = strictRecord(value, ['kind', 'passes', 'stages'], label);
      const stages = strictArray(
        record.stages,
        CANDIDATE_RENDER_LIMITS.maxNodes,
        `${label}.stages`,
      ).map((stage, index) => nonEmptyString(stage, `${label}.stages[${index}]`));
      return Object.freeze({
        kind: 'layout-unsettled',
        passes: nonNegativeInteger(record.passes, `${label}.passes`),
        stages: Object.freeze(stages),
      });
    }
    case 'missing-font': {
      const record = strictRecord(value, ['kind', 'resourceId'], label);
      return Object.freeze({
        kind: 'missing-font',
        resourceId: nonEmptyString(record.resourceId, `${label}.resourceId`),
      });
    }
    case 'unsupported-font': {
      const record = strictRecord(
        value,
        ['kind', 'resourceId', 'reason'],
        label,
      );
      return Object.freeze({
        kind: 'unsupported-font',
        resourceId: nonEmptyString(record.resourceId, `${label}.resourceId`),
        reason: nonEmptyString(record.reason, `${label}.reason`),
      });
    }
    case 'invalid-resource-acknowledgement': {
      const record = strictRecord(
        value,
        ['kind', 'issue', 'resourceKind', 'resourceId'],
        label,
      );
      if (
        record.issue !== 'missing' &&
        record.issue !== 'extra' &&
        record.issue !== 'duplicate' &&
        record.issue !== 'identity-mismatch' &&
        record.issue !== 'decoded-dimensions-mismatch'
      ) {
        throw new HostContractError(`${label}.issue is invalid`);
      }
      if (record.resourceKind !== 'font' && record.resourceKind !== 'image') {
        throw new HostContractError(`${label}.resourceKind is invalid`);
      }
      return Object.freeze({
        kind: 'invalid-resource-acknowledgement',
        issue: record.issue,
        resourceKind: record.resourceKind,
        resourceId: nonEmptyString(record.resourceId, `${label}.resourceId`),
      });
    }
    case 'render-incomplete': {
      const record = strictRecord(
        value,
        ['kind', 'frames', 'elapsedMs'],
        label,
      );
      return Object.freeze({
        kind: 'render-incomplete',
        frames: nonNegativeInteger(record.frames, `${label}.frames`),
        elapsedMs: finiteNumber(record.elapsedMs, `${label}.elapsedMs`),
      });
    }
    case 'resource-limit': {
      const record = strictRecord(
        value,
        ['kind', 'limit', 'actual', 'maximum'],
        label,
      );
      const limits = [
        'root-count',
        'node-count',
        'resource-count',
        'input-resource-bytes',
        'scale',
        'dimension',
        'pixel-count',
        'output-bytes',
        'wall-time',
      ] as const;
      if (!limits.includes(record.limit as never)) {
        throw new HostContractError(`${label}.limit is invalid`);
      }
      return Object.freeze({
        kind: 'resource-limit',
        limit: record.limit as (typeof limits)[number],
        actual: finiteNumber(record.actual, `${label}.actual`),
        maximum: finiteNumber(record.maximum, `${label}.maximum`),
      });
    }
    case 'operation-failed': {
      const record = strictRecord(
        value,
        ['kind', 'operation', 'code', 'rootId', 'message'],
        label,
      );
      const operations = [
        'create-session',
        'register-resources',
        'apply-snapshot',
        'settle-render',
        'export-root',
        'encode-png',
        'dispose-session',
      ] as const;
      const codes = [
        'host-unavailable',
        'host-rejected',
        'export-failed',
        'png-encode-failed',
        'deadline-exceeded',
        'internal-error',
      ] as const;
      if (!operations.includes(record.operation as never)) {
        throw new HostContractError(`${label}.operation is invalid`);
      }
      if (!codes.includes(record.code as never)) {
        throw new HostContractError(`${label}.code is invalid`);
      }
      return Object.freeze({
        kind: 'operation-failed',
        operation: record.operation as (typeof operations)[number],
        code: record.code as (typeof codes)[number],
        rootId:
          record.rootId === null
            ? null
            : nonEmptyString(record.rootId, `${label}.rootId`),
        message: nonEmptyString(record.message, `${label}.message`),
      });
    }
    default:
      throw new HostContractError(`${label}.kind is invalid`);
  }
}

interface OwnedReadinessSuccess {
  readonly ok: true;
  readonly rootBounds: readonly SceneRasterizerRootBoundsV1[];
  readonly diagnostics: readonly CandidateRenderDiagnosticV1[];
  readonly degradations: readonly CandidateRenderDegradationV1[];
}

type OwnedReadinessResult =
  | OwnedReadinessSuccess
  | { readonly ok: false; readonly failures: readonly CandidateRasterizerFailureV1[] };

function snapshotReadinessResult(
  value: unknown,
  prepared: PreparedSceneRasterizerRequestV1,
): OwnedReadinessResult {
  if (value === null || typeof value !== 'object') {
    throw new HostContractError('readiness result must be an object');
  }
  const okDescriptor = Object.getOwnPropertyDescriptor(value, 'ok');
  if (
    okDescriptor === undefined ||
    !('value' in okDescriptor) ||
    okDescriptor.enumerable !== true
  ) {
    throw new HostContractError('readiness result.ok must be enumerable data');
  }
  if (okDescriptor.value === false) {
    const record = strictRecord(value, ['ok', 'failures'], 'readiness result');
    const failures = strictArray(
      record.failures,
      CANDIDATE_RENDER_LIMITS.maxNodes,
      'readiness result.failures',
    );
    if (failures.length === 0) {
      throw new HostContractError('readiness failures must not be empty');
    }
    return Object.freeze({
      ok: false,
      failures: Object.freeze(
        failures.map((failure, index) =>
          cloneCandidateFailure(failure, `readiness result.failures[${index}]`),
        ),
      ),
    });
  }
  if (okDescriptor.value !== true) {
    throw new HostContractError('readiness result.ok must be boolean');
  }
  const record = strictRecord(
    value,
    ['ok', 'rootBounds', 'diagnostics', 'degradations'],
    'readiness result',
  );
  const rootBounds = strictArray(
    record.rootBounds,
    prepared.selection.rootIds.length,
    'readiness result.rootBounds',
  );
  if (rootBounds.length !== prepared.selection.rootIds.length) {
    throw new HostContractError('readiness root bounds must match selection count');
  }
  const ownedBounds = rootBounds.map((entry, index) => {
    const item = strictRecord(
      entry,
      ['rootId', 'bounds'],
      `readiness result.rootBounds[${index}]`,
    );
    const rootId = nonEmptyString(
      item.rootId,
      `readiness result.rootBounds[${index}].rootId`,
    );
    if (rootId !== prepared.selection.rootIds[index]) {
      throw new HostContractError('readiness root bounds order is not a bijection');
    }
    const bounds = strictRecord(
      item.bounds,
      ['width', 'height'],
      `readiness result.rootBounds[${index}].bounds`,
    );
    const width = finiteNumber(
      bounds.width,
      `readiness result.rootBounds[${index}].bounds.width`,
    );
    const height = finiteNumber(
      bounds.height,
      `readiness result.rootBounds[${index}].bounds.height`,
    );
    if (
      !isCandidateScaledDimensionWithinLimits(
        width,
        prepared.viewport.scale,
      ) ||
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
      throw new HostContractError('readiness root bounds exceed candidate limits');
    }
    return Object.freeze({
      rootId,
      bounds: Object.freeze({ width, height }),
    });
  });
  return Object.freeze({
    ok: true,
    rootBounds: Object.freeze(ownedBounds),
    diagnostics: cloneDiagnostics(
      record.diagnostics,
      CANDIDATE_RENDER_LIMITS.maxNodes,
      'readiness result.diagnostics',
    ),
    degradations: cloneDegradations(
      record.degradations,
      prepared.requiredResources.length,
      'readiness result.degradations',
    ),
  });
}

interface OwnedSession {
  readonly renderer: CandidateRendererIdentityV1;
  readonly exportNode: ExportChannel['exportNode'];
  readonly composePng: SceneRasterizerCaptureV1['composePng'];
  readonly dispose: SceneRasterizerHostSessionV1['dispose'];
}

function snapshotSession(value: unknown): OwnedSession {
  const session = strictRecord(
    value,
    ['renderer', 'capture', 'dispose'],
    'session',
  );
  const capture = strictRecord(
    session.capture,
    ['exportChannel', 'composePng'],
    'session.capture',
  );
  const exportChannel = strictRecord(
    capture.exportChannel,
    ['exportNode'],
    'session.capture.exportChannel',
  );
  const exportNode = strictFunction(
    exportChannel.exportNode,
    'session.capture.exportChannel.exportNode',
  );
  const composePng = strictFunction(
    capture.composePng,
    'session.capture.composePng',
  );
  const dispose = strictFunction(session.dispose, 'session.dispose');
  return Object.freeze({
    renderer: cloneIdentity(session.renderer),
    exportNode: exportNode.bind(capture.exportChannel) as ExportChannel['exportNode'],
    composePng: composePng.bind(session.capture) as SceneRasterizerCaptureV1['composePng'],
    dispose: dispose.bind(value) as SceneRasterizerHostSessionV1['dispose'],
  });
}

function snapshotComposeResult(
  value: unknown,
  maximumBytes: number,
): SceneRasterizerComposeResultV1 {
  const record = strictRecord(
    value,
    ['pngBytes', 'width', 'height', 'diagnostics'],
    'compose result',
  );
  const width = finiteNumber(record.width, 'compose result.width');
  const height = finiteNumber(record.height, 'compose result.height');
  if (!Number.isInteger(width) || !Number.isInteger(height)) {
    throw new HostContractError('compose result dimensions are invalid');
  }
  if (
    !isCandidateDimensionWithinLimits(width) ||
    !isCandidateDimensionWithinLimits(height)
  ) {
    throw new MeasuredCandidateLimitError(
      'dimension',
      Math.max(width, height),
      CANDIDATE_RENDER_LIMITS.maxDimension,
    );
  }
  if (!isCandidatePixelCountWithinLimits(width, height)) {
    throw new MeasuredCandidateLimitError(
      'pixel-count',
      width * height,
      CANDIDATE_RENDER_LIMITS.maxPixels,
    );
  }
  return Object.freeze({
    pngBytes: snapshotBytes(record.pngBytes, maximumBytes, 'compose result.pngBytes'),
    width,
    height,
    diagnostics: cloneDiagnostics(
      record.diagnostics,
      CANDIDATE_RENDER_LIMITS.maxNodes,
      'compose result.diagnostics',
    ),
  });
}

interface LifecycleContext {
  readonly controller: AbortController;
  readonly now: () => number;
  readonly deadline: number;
  lastNow: number;
  callerCancelled: boolean;
  deadlineExceeded: boolean;
}

type BoundaryStatus = 'ok' | 'cancelled' | 'deadline';

function remainingMs(context: LifecycleContext): number {
  const current = context.now();
  if (!Number.isFinite(current) || current < context.lastNow) {
    throw new HostContractError('clock must be finite and monotonic');
  }
  context.lastNow = current;
  return context.deadline - current;
}

function boundaryStatus(context: LifecycleContext): BoundaryStatus {
  if (context.callerCancelled) return 'cancelled';
  if (context.deadlineExceeded) return 'deadline';
  if (isAbortSignalAborted(context.controller.signal)) {
    return context.deadlineExceeded ? 'deadline' : 'cancelled';
  }
  if (remainingMs(context) <= 0) {
    context.deadlineExceeded = true;
    context.controller.abort();
    return 'deadline';
  }
  return 'ok';
}

type StageResult<T> =
  | { readonly status: 'value'; readonly value: T }
  | { readonly status: 'rejected'; readonly error: unknown }
  | { readonly status: 'cancelled' }
  | { readonly status: 'deadline' };

function awaitStage<T>(
  value: T | Promise<T>,
  context: LifecycleContext,
  onLateValue?: (value: T) => void,
): StageResult<T> | Promise<StageResult<T>> {
  if (!(value instanceof Promise)) {
    const status = boundaryStatus(context);
    return status === 'ok'
      ? { status: 'value', value }
      : { status };
  }
  const initialStatus = boundaryStatus(context);
  if (initialStatus !== 'ok') {
    value.then(
      (resolved) => onLateValue?.(resolved),
      () => undefined,
    );
    return { status: initialStatus };
  }
  const remaining = context.deadline - context.lastNow;
  return new Promise<StageResult<T>>((resolve) => {
    let settled = false;
    const finish = (result: StageResult<T>): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      removeAbortSignalListener(context.controller.signal, onAbort);
      resolve(result);
    };
    const onAbort = (): void => {
      finish({
        status:
          context.deadlineExceeded && !context.callerCancelled
            ? 'deadline'
            : 'cancelled',
      });
    };
    const timer = setTimeout(() => {
      context.deadlineExceeded = true;
      context.controller.abort();
      finish({ status: 'deadline' });
    }, remaining);
    addAbortSignalListener(context.controller.signal, onAbort);
    value.then(
      (resolved) => {
        if (settled) {
          onLateValue?.(resolved);
          return;
        }
        const status = boundaryStatus(context);
        if (status === 'ok') {
          finish({ status: 'value', value: resolved });
        } else {
          onLateValue?.(resolved);
          finish({ status });
        }
      },
      (error) => {
        const status = boundaryStatus(context);
        finish(
          status === 'ok'
            ? { status: 'rejected', error }
            : { status },
        );
      },
    );
  });
}

function cancelledFailure(message: string) {
  return Object.freeze({ kind: 'cancelled' as const, message });
}

function stageFailure(
  stage: Exclude<StageResult<unknown>['status'], 'value'>,
  operation: LifecycleOperation,
  rootId: string | null,
  error?: unknown,
) {
  if (stage === 'cancelled') {
    return cancelledFailure('Scene rasterizer request was cancelled');
  }
  if (stage === 'deadline') {
    return operationFailure(
      operation,
      'deadline-exceeded',
      'Scene rasterizer request exceeded its wall-time budget',
      rootId,
    );
  }
  return operationFailure(
    operation,
    'host-rejected',
    error instanceof Error ? error.message : 'Host stage rejected',
    rootId,
  );
}

function bestEffortDisposeRaw(value: unknown): void {
  try {
    if (value === null || typeof value !== 'object') return;
    const descriptor = Object.getOwnPropertyDescriptor(value, 'dispose');
    if (descriptor === undefined || !('value' in descriptor)) return;
    if (typeof descriptor.value !== 'function') return;
    const result = Reflect.apply(descriptor.value, value, []);
    if (result instanceof Promise) result.catch(() => undefined);
  } catch {
    // Late/hostile cleanup is intentionally absorbed.
  }
}

async function cleanupAllocated(
  session: OwnedSession | undefined,
  graph: SceneGraph | undefined,
  context: LifecycleContext,
  wait: boolean,
): Promise<
  import('./SceneRasterizer').SceneRasterizerBoundaryFailureV1 | undefined
> {
  let cleanup: void | Promise<void>;
  try {
    cleanup = session?.dispose();
  } catch (error) {
    cleanup = undefined;
    const status = boundaryStatus(context);
    if (graph) graph.destroy();
    if (status !== 'ok') {
      return stageFailure(status, 'dispose-session', null);
    }
    return operationFailure(
      'dispose-session',
      'host-rejected',
      error instanceof Error ? error.message : 'Session disposal failed',
    );
  }
  if (graph) graph.destroy();
  if (!(cleanup instanceof Promise)) {
    if (wait) {
      const status = boundaryStatus(context);
      if (status !== 'ok') {
        return stageFailure(status, 'dispose-session', null);
      }
    }
    return undefined;
  }
  if (!wait) {
    cleanup.catch(() => undefined);
    return undefined;
  }
  const pendingStage = awaitStage(cleanup, context);
  const stage =
    pendingStage instanceof Promise ? await pendingStage : pendingStage;
  if (stage.status === 'value') return undefined;
  return stageFailure(
    stage.status,
    'dispose-session',
    null,
    stage.status === 'rejected' ? stage.error : undefined,
  ) as CandidateRasterizerFailureV1;
}

function exportFailure(
  error: ExportError,
  rootId: string,
): import('./SceneRasterizer').SceneRasterizerBoundaryFailureV1 {
  if (error.kind === 'cancelled') {
    return cancelledFailure(`Root export "${rootId}" was cancelled`);
  }
  return operationFailure(
    'export-root',
    error.kind === 'resource-limit' && error.limit === 'time'
      ? 'deadline-exceeded'
      : 'export-failed',
    error.detail ?? `Root export "${rootId}" failed`,
    rootId,
  );
}

function candidateLimitFailure(
  error: MeasuredCandidateLimitError,
): CandidateRasterizerFailureV1 {
  return Object.freeze({
    kind: 'resource-limit',
    limit: error.limit,
    actual: error.actual,
    maximum: error.maximum,
  });
}

function createSceneRasterizerLifecycle(
  dependencies: CreateSceneRasterizerDependenciesV1,
): SceneRasterizerV1 {
  const createSession = dependencies.createSession.bind(dependencies);
  const prepareReadiness = dependencies.readiness.prepare.bind(
    dependencies.readiness,
  );
  const now = dependencies.now ?? (() => performance.now());

  return Object.freeze({
    rasterize: async (request: unknown): Promise<SceneRasterizerResultV1> => {
      let start: number;
      try {
        start = now();
        if (!Number.isFinite(start)) throw new Error('clock must be finite');
      } catch (error) {
        return failedResult([
          operationFailure(
            'create-session',
            'internal-error',
            error instanceof Error ? error.message : 'Clock failed',
          ),
        ]);
      }

      const preflight = preflightSceneRasterizerRequest(request);
      if (!preflight.ok) return failedResult([preflight.error]);
      const prepared = preflight.value;
      const controller = new AbortController();
      const context: LifecycleContext = {
        controller,
        now,
        deadline: start + prepared.timeoutMs,
        lastNow: start,
        callerCancelled: false,
        deadlineExceeded: false,
      };
      let callerListener: EventListener | undefined;
      if (prepared.signal) {
        callerListener = () => {
          context.callerCancelled = true;
          controller.abort();
        };
        addAbortSignalListener(prepared.signal, callerListener);
        if (isAbortSignalAborted(prepared.signal)) callerListener(new Event('abort'));
      }

      let graph: SceneGraph | undefined;
      let session: OwnedSession | undefined;
      const finishFailure = async (
        failures: readonly import('./SceneRasterizer').SceneRasterizerBoundaryFailureV1[],
      ): Promise<SceneRasterizerResultV1> => {
        const interrupted = failures.some(
          (failure) =>
            failure.kind === 'cancelled' ||
            (failure.kind === 'operation-failed' &&
              failure.code === 'deadline-exceeded'),
        );
        await cleanupAllocated(session, graph, context, !interrupted);
        session = undefined;
        graph = undefined;
        return failedResult(failures);
      };

      try {
        const beforeDecode = boundaryStatus(context);
        if (beforeDecode !== 'ok') {
          return await finishFailure([
            stageFailure(beforeDecode, 'create-session', null),
          ]);
        }
        try {
          graph = decodeNativeSceneSnapshot(prepared.snapshot);
        } catch (error) {
          const status = boundaryStatus(context);
          if (status !== 'ok') {
            return await finishFailure([
              stageFailure(status, 'create-session', null),
            ]);
          }
          return await finishFailure([
            operationFailure(
              'create-session',
              'internal-error',
              error instanceof Error ? error.message : 'Snapshot decode failed',
            ),
          ]);
        }
        const afterDecode = boundaryStatus(context);
        if (afterDecode !== 'ok') {
          return await finishFailure([
            stageFailure(afterDecode, 'create-session', null),
          ]);
        }

        let rawSessionValue:
          | SceneRasterizerHostSessionV1
          | Promise<SceneRasterizerHostSessionV1>;
        try {
          rawSessionValue = createSession(graph, controller.signal);
        } catch (error) {
          const status = boundaryStatus(context);
          if (status !== 'ok') {
            return await finishFailure([
              stageFailure(status, 'create-session', null),
            ]);
          }
          return await finishFailure([
            operationFailure(
              'create-session',
              'host-rejected',
              error instanceof Error ? error.message : 'Session creation failed',
            ),
          ]);
        }
        const pendingSessionStage = awaitStage(
          rawSessionValue,
          context,
          bestEffortDisposeRaw,
        );
        const sessionStage =
          pendingSessionStage instanceof Promise
            ? await pendingSessionStage
            : pendingSessionStage;
        if (sessionStage.status !== 'value') {
          if (!(rawSessionValue instanceof Promise)) {
            bestEffortDisposeRaw(rawSessionValue);
          }
          return await finishFailure([
            stageFailure(
              sessionStage.status,
              'create-session',
              null,
              sessionStage.status === 'rejected'
                ? sessionStage.error
                : undefined,
            ),
          ]);
        }
        const rawSession = sessionStage.value;
        try {
          session = snapshotSession(rawSession);
        } catch (error) {
          let status = boundaryStatus(context);
          bestEffortDisposeRaw(rawSession);
          if (status === 'ok') status = boundaryStatus(context);
          if (status !== 'ok') {
            return await finishFailure([
              stageFailure(status, 'create-session', null),
            ]);
          }
          return await finishFailure([
            operationFailure(
              'create-session',
              'host-rejected',
              error instanceof Error ? error.message : 'Malformed host session',
            ),
          ]);
        }

        const beforeSource = boundaryStatus(context);
        if (beforeSource !== 'ok') {
          return await finishFailure([
            stageFailure(beforeSource, 'settle-render', null),
          ]);
        }
        const source = createFrozenSceneResourceSource(
          prepared.selectedResources,
        );
        const beforeReadiness = boundaryStatus(context);
        if (beforeReadiness !== 'ok') {
          return await finishFailure([
            stageFailure(beforeReadiness, 'settle-render', null),
          ]);
        }
        const readinessRemaining = context.deadline - context.lastNow;
        const readinessInput = Object.freeze({
          graph,
          prepared,
          selection: prepared.selection,
          requiredResources: prepared.requiredResources,
          source,
          signal: controller.signal,
          remainingMs: readinessRemaining,
        });
        let readinessValue:
          | SceneRasterizerReadinessResultV1
          | Promise<SceneRasterizerReadinessResultV1>;
        try {
          readinessValue = prepareReadiness(readinessInput);
        } catch (error) {
          const status = boundaryStatus(context);
          if (status !== 'ok') {
            return await finishFailure([
              stageFailure(status, 'settle-render', null),
            ]);
          }
          return await finishFailure([
            operationFailure(
              'settle-render',
              'host-rejected',
              error instanceof Error ? error.message : 'Readiness failed',
            ),
          ]);
        }
        const pendingReadinessStage = awaitStage(readinessValue, context);
        const readinessStage =
          pendingReadinessStage instanceof Promise
            ? await pendingReadinessStage
            : pendingReadinessStage;
        if (readinessStage.status !== 'value') {
          return await finishFailure([
            stageFailure(
              readinessStage.status,
              'settle-render',
              null,
              readinessStage.status === 'rejected'
                ? readinessStage.error
                : undefined,
            ),
          ]);
        }
        let readiness: OwnedReadinessResult;
        try {
          readiness = snapshotReadinessResult(
            readinessStage.value,
            prepared,
          );
        } catch (error) {
          const status = boundaryStatus(context);
          if (status !== 'ok') {
            return await finishFailure([
              stageFailure(status, 'settle-render', null),
            ]);
          }
          return await finishFailure([
            operationFailure(
              'settle-render',
              'host-rejected',
              error instanceof Error ? error.message : 'Malformed readiness result',
            ),
          ]);
        }
        if (!readiness.ok) return await finishFailure(readiness.failures);

        const nodeIds = new Set(prepared.nodeIds);
        const rootExports: SceneRasterizerOrderedRootExportV1[] = [];
        const exportDiagnostics: CandidateRenderDiagnosticV1[] = [];
        let retainedRootBytes = 0;
        let retainedOutcomeCount = 0;
        for (const [index, rootId] of prepared.selection.rootIds.entries()) {
          const beforeExport = boundaryStatus(context);
          if (beforeExport !== 'ok') {
            return await finishFailure([
              stageFailure(beforeExport, 'export-root', rootId),
            ]);
          }
          const remaining = context.deadline - context.lastNow;
          let rawExport: ExportResult | Promise<ExportResult>;
          try {
            rawExport = session.exportNode(rootId, {
              scale: prepared.viewport.scale,
              format: 'png',
              contentsOnly: prepared.viewport.contentsOnly,
              bounds: readiness.rootBounds[index]!.bounds,
              limits: {
                maxBytes: prepared.viewport.maxOutputBytes,
                maxPixels: CANDIDATE_RENDER_LIMITS.maxPixels,
                maxMs: remaining,
              },
              signal: controller.signal,
            });
          } catch (error) {
            const status = boundaryStatus(context);
            if (status !== 'ok') {
              return await finishFailure([
                stageFailure(status, 'export-root', rootId),
              ]);
            }
            return await finishFailure([
              operationFailure(
                'export-root',
                'host-rejected',
                error instanceof Error ? error.message : 'Root export threw',
                rootId,
              ),
            ]);
          }
          const pendingExportStage = awaitStage(rawExport, context);
          const exportStage =
            pendingExportStage instanceof Promise
              ? await pendingExportStage
              : pendingExportStage;
          if (exportStage.status !== 'value') {
            return await finishFailure([
              stageFailure(
                exportStage.status,
                'export-root',
                rootId,
                exportStage.status === 'rejected'
                  ? exportStage.error
                  : undefined,
              ),
            ]);
          }
          let exported: OwnedExportResult;
          try {
            exported = snapshotExportResult(
              exportStage.value,
              prepared.viewport.maxOutputBytes,
              retainedRootBytes,
              prepared.nodeIds.length - retainedOutcomeCount,
              nodeIds,
            );
          } catch (error) {
            const status = boundaryStatus(context);
            if (status !== 'ok') {
              return await finishFailure([
                stageFailure(status, 'export-root', rootId),
              ]);
            }
            if (error instanceof MeasuredCandidateLimitError) {
              return await finishFailure([candidateLimitFailure(error)]);
            }
            return await finishFailure([
              operationFailure(
                'export-root',
                'host-rejected',
                error instanceof Error ? error.message : 'Malformed export result',
                rootId,
              ),
            ]);
          }
          retainedOutcomeCount += exported.report.outcomes.length;
          exportDiagnostics.push(...reportDiagnostics(exported.report));
          if (!exported.ok) {
            return await finishFailure([exportFailure(exported.error, rootId)]);
          }
          const nextTotal = retainedRootBytes + exported.bytes.length;
          retainedRootBytes = nextTotal;
          rootExports.push(
            Object.freeze({
              rootId,
              pngBytes: exported.bytes,
              report: exported.report,
            }),
          );
        }

        const beforeComposerInput = boundaryStatus(context);
        if (beforeComposerInput !== 'ok') {
          return await finishFailure([
            stageFailure(beforeComposerInput, 'encode-png', null),
          ]);
        }
        const composerInput = Object.freeze(
          rootExports.map((root) =>
            Object.freeze({
              rootId: root.rootId,
              pngBytes: new Uint8Array(root.pngBytes),
              report: root.report,
            }),
          ),
        );
        const beforeCompose = boundaryStatus(context);
        if (beforeCompose !== 'ok') {
          return await finishFailure([
            stageFailure(beforeCompose, 'encode-png', null),
          ]);
        }
        let rawComposition:
          | SceneRasterizerComposeResultV1
          | Promise<SceneRasterizerComposeResultV1>;
        try {
          rawComposition = session.composePng(
            composerInput,
            prepared.viewport,
            controller.signal,
          );
        } catch (error) {
          const status = boundaryStatus(context);
          if (status !== 'ok') {
            return await finishFailure([
              stageFailure(status, 'encode-png', null),
            ]);
          }
          return await finishFailure([
            operationFailure(
              'encode-png',
              'png-encode-failed',
              error instanceof Error ? error.message : 'PNG composition threw',
            ),
          ]);
        }
        const pendingCompositionStage = awaitStage(rawComposition, context);
        const compositionStage =
          pendingCompositionStage instanceof Promise
            ? await pendingCompositionStage
            : pendingCompositionStage;
        if (compositionStage.status !== 'value') {
          return await finishFailure([
            stageFailure(
              compositionStage.status,
              'encode-png',
              null,
              compositionStage.status === 'rejected'
                ? compositionStage.error
                : undefined,
            ),
          ]);
        }
        let composition: SceneRasterizerComposeResultV1;
        try {
          composition = snapshotComposeResult(
            compositionStage.value,
            prepared.viewport.maxOutputBytes,
          );
        } catch (error) {
          const status = boundaryStatus(context);
          if (status !== 'ok') {
            return await finishFailure([
              stageFailure(status, 'encode-png', null),
            ]);
          }
          if (error instanceof MeasuredCandidateLimitError) {
            return await finishFailure([candidateLimitFailure(error)]);
          }
          return await finishFailure([
            operationFailure(
              'encode-png',
              'png-encode-failed',
              error instanceof Error ? error.message : 'Malformed PNG result',
            ),
          ]);
        }

        const beforeHash = boundaryStatus(context);
        if (beforeHash !== 'ok') {
          return await finishFailure([
            stageFailure(beforeHash, 'encode-png', null),
          ]);
        }
        const digestBytes = new Uint8Array(composition.pngBytes);
        const digest = `sha256:${sha256Bytes(digestBytes)}`;
        const afterHash = boundaryStatus(context);
        if (afterHash !== 'ok') {
          return await finishFailure([
            stageFailure(afterHash, 'encode-png', null),
          ]);
        }
        const artifact = Object.freeze({
          sourceSnapshotHash: prepared.snapshotHash,
          rootIds: Object.freeze([...prepared.selection.rootIds]),
          pngBytes: new Uint8Array(digestBytes),
          sha256: digest,
          width: composition.width,
          height: composition.height,
          renderer: session.renderer,
          diagnostics: Object.freeze([
            ...readiness.diagnostics,
            ...exportDiagnostics,
            ...composition.diagnostics,
          ]),
          degradations: Object.freeze([...readiness.degradations]),
        });
        const cleanupFailure = await cleanupAllocated(
          session,
          graph,
          context,
          true,
        );
        session = undefined;
        graph = undefined;
        if (cleanupFailure) return failedResult([cleanupFailure]);
        return Object.freeze({ ok: true, artifact });
      } catch (error) {
        return await finishFailure([
          operationFailure(
            'create-session',
            'internal-error',
            error instanceof Error ? error.message : 'Rasterizer failed',
          ),
        ]);
      } finally {
        if (prepared.signal && callerListener) {
          removeAbortSignalListener(prepared.signal, callerListener);
        }
      }
    },
  });
}

export function createSceneRasterizer(
  dependencies: CreateSceneRasterizerDependenciesV1,
): SceneRasterizerV1 {
  return createSceneRasterizerLifecycle(dependencies);
}
