import type { FrozenSceneResourceSourceV1 } from './SceneResourceSource';
import {
  EXPORT_DEGRADATION_CODES,
  type ExportElementOutcome,
  type ExportError,
  type ExportReport,
  type ExportResult,
} from '@repo/engine/export';
import { fitSceneSelection } from './fitSceneSelection';
import type {
  SceneRasterizerFailureV1,
  SceneRasterizerFileOutputV1,
  SceneRasterizerFileResultV1,
  SceneRasterizerSelectionFrameV1,
} from './SceneRasterizer';
import { decodeNativeSceneSnapshot } from '@repo/engine/serialization';
import type { SceneGraph } from '@repo/engine/scene';
import { sha256Bytes, devTrace, devTraceId } from '@repo/shared';
import type {
  CandidateRasterizerFailureV1,
  CandidateRenderDiagnosticV1,
  CandidateRenderRequiredResourceV1,
  CandidateRendererIdentityV1,
} from './candidateRenderContracts';
import { createFrozenSceneResourceSource } from './SceneResourceSource';
import type {
  SceneRasterizerRequestV1,
  SceneRasterizerPhaseEventV1,
  SceneRasterizerResultV1,
} from './SceneRasterizer';
import { preflightSceneRasterizerRequest } from './SceneRasterizer';
import {
  CANDIDATE_RENDER_LIMITS,
  isCandidateDimensionWithinLimits,
  isCandidatePixelCountWithinLimits,
} from './candidateRenderLimits';
import {
  addAbortSignalListener,
  isAbortSignalAborted,
  removeAbortSignalListener,
} from './abortSignalBoundary';
import { SceneGeometryProjection } from '../systems/SceneGeometryProjection';
import {
  CANDIDATE_RENDER_READINESS_LIMITS,
  prepareCandidateRenderGeometry,
} from './candidateRenderGeometry';
import {
  mergeCandidateRenderDegradations,
  reduceCandidateRenderCollectionDiagnostics,
  reduceCandidateRenderResourceAcknowledgements,
  snapshotCandidateRenderApplySnapshotResult,
  snapshotCandidateRenderSettleEvidence,
} from './candidateRenderReadiness';
import type {
  SceneRasterizerApplySnapshotResultV1,
  SceneRasterizerCaptureV1,
  SceneRasterizerComposeResultV1,
  SceneRasterizerHostFactoryV1,
  SceneRasterizerHostReadinessV1,
  SceneRasterizerHostSessionV1,
  SceneRasterizerOrderedRootExportV1,
} from './candidateRenderHost';

export interface CreateSceneRasterizerTestingHooksV1 {
  readonly now?: () => number;
  readonly projection?: SceneGeometryProjection;
}

export interface SceneRasterizerV1 {
  /** The selected roots as one picture (a look): framed, composed and encoded as PNG. */
  rasterize(
    request: SceneRasterizerRequestV1 | unknown,
    binarySource?: FrozenSceneResourceSourceV1,
  ): Promise<SceneRasterizerResultV1>;
  /**
   * The one selected root as a file in `output`'s format, through the same session, resources,
   * canonical geometry and settled render as `rasterize`. The viewport's scale and
   * contents-only framing are the export's; the request may not ask for framing.
   */
  exportFile(
    request: SceneRasterizerRequestV1 | unknown,
    output: SceneRasterizerFileOutputV1,
    binarySource?: FrozenSceneResourceSourceV1,
  ): Promise<SceneRasterizerFileResultV1>;
}

type LifecycleOperation = Extract<
  CandidateRasterizerFailureV1,
  { readonly kind: 'operation-failed' }
>['operation'];

class HostContractError extends Error {}

const measuredCandidateLimitErrors = new WeakSet<object>();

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
    measuredCandidateLimitErrors.add(this);
  }
}

const MAX_ERROR_MESSAGE_CODE_UNITS = 1_024;

function isObjectLike(value: unknown): value is object {
  return (
    (typeof value === 'object' && value !== null) || typeof value === 'function'
  );
}

function isMeasuredCandidateLimitError(
  value: unknown,
): value is MeasuredCandidateLimitError {
  return isObjectLike(value) && measuredCandidateLimitErrors.has(value);
}

function safeErrorMessage(value: unknown, fallback: string): string {
  if (!isObjectLike(value)) return fallback;
  try {
    const descriptor = Object.getOwnPropertyDescriptor(value, 'message');
    if (
      descriptor !== undefined &&
      'value' in descriptor &&
      typeof descriptor.value === 'string' &&
      descriptor.value.length > 0 &&
      descriptor.value.length <= MAX_ERROR_MESSAGE_CODE_UNITS
    ) {
      return descriptor.value;
    }
  } catch {
    // Hostile error descriptors use the deterministic fallback.
  }
  return fallback;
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

function strictFunction(
  value: unknown,
  label: string,
): (...args: never[]) => unknown {
  if (typeof value !== 'function') {
    throw new HostContractError(`${label} must be a function`);
  }
  return value as (...args: never[]) => unknown;
}

function strictArrayLength(
  value: unknown,
  maximum: number,
  label: string,
): number {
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
    throw new HostContractError(
      `${label} must have the ordinary array prototype`,
    );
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

function strictArray(
  value: unknown,
  maximum: number,
  label: string,
): unknown[] {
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
    throw new MeasuredCandidateLimitError('output-bytes', byteLength, maximum);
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

const GRAPH_MUTATION_MESSAGE = 'Host mutated the geometry-prepared scene graph';

function graphMutationFailure(
  graph: SceneGraph,
  preparedVersion: number,
  operation: LifecycleOperation,
  rootId: string | null = null,
): CandidateRasterizerFailureV1 | undefined {
  if (graph.getVersion() === preparedVersion) return undefined;
  return operationFailure(
    operation,
    'host-rejected',
    GRAPH_MUTATION_MESSAGE,
    rootId,
  );
}

function failedResult(
  failures: readonly import('./SceneRasterizer').SceneRasterizerBoundaryFailureV1[],
): SceneRasterizerFailureV1 {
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
    rendererId: nonEmptyString(
      record.rendererId,
      'session.renderer.rendererId',
    ),
    buildId: nonEmptyString(record.buildId, 'session.renderer.buildId'),
    backend: nonEmptyString(record.backend, 'session.renderer.backend'),
    colorProfile: nonEmptyString(
      record.colorProfile,
      'session.renderer.colorProfile',
    ),
  });
}

function cloneDiagnostic(
  value: unknown,
  label: string,
): CandidateRenderDiagnosticV1 {
  const record = strictRecord(value, ['kind', 'feature', 'nodeId'], label);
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
    throw new HostContractError(
      `${label}.nodeId is outside the selected closure`,
    );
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
  const outcomes = strictArray(
    record.outcomes,
    maximum,
    `${label}.outcomes`,
  ).map((outcome, index) =>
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
  | {
      readonly ok: true;
      readonly bytes: Uint8Array;
      readonly report: ExportReport;
    }
  | {
      readonly ok: false;
      readonly error: ExportError;
      readonly report: ExportReport;
    };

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
    const record = strictRecord(
      value,
      ['ok', 'bytes', 'report'],
      'export result',
    );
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
    const record = strictRecord(
      value,
      ['ok', 'error', 'report'],
      'export result',
    );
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

function reportDiagnostics(
  report: ExportReport,
): readonly CandidateRenderDiagnosticV1[] {
  return Object.freeze(
    report.outcomes
      .filter(
        (
          outcome,
        ): outcome is Exclude<ExportElementOutcome, { kind: 'vector' }> =>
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

interface OwnedSession {
  readonly renderer: CandidateRendererIdentityV1;
  readonly registerResources: SceneRasterizerHostReadinessV1['registerResources'];
  readonly prepareGeometry: SceneRasterizerHostReadinessV1['prepareGeometry'];
  readonly applySnapshot: SceneRasterizerHostReadinessV1['applySnapshot'];
  readonly settleRender: SceneRasterizerHostReadinessV1['settleRender'];
  readonly exportNode: SceneRasterizerCaptureV1['exportChannel']['exportNode'];
  readonly composePng: SceneRasterizerCaptureV1['composePng'];
  readonly exportSelectionPng?: SceneRasterizerCaptureV1['exportSelectionPng'];
  readonly dispose: SceneRasterizerHostSessionV1['dispose'];
}

function snapshotGeometryResult(
  value: unknown,
): ReturnType<typeof prepareCandidateRenderGeometry> {
  if (value === null || typeof value !== 'object') {
    throw new HostContractError('geometry result must be an object');
  }
  const ok = Object.getOwnPropertyDescriptor(value, 'ok');
  if (!ok || !('value' in ok) || ok.enumerable !== true) {
    throw new HostContractError('geometry result.ok must be enumerable data');
  }
  if (ok.value === true) {
    strictRecord(value, ['ok'], 'geometry result');
    return Object.freeze({ ok: true });
  }
  if (ok.value !== false) {
    throw new HostContractError('geometry result.ok must be boolean');
  }
  const result = strictRecord(value, ['ok', 'failure'], 'geometry result');
  if (result.failure === null || typeof result.failure !== 'object') {
    throw new HostContractError('geometry result.failure must be an object');
  }
  const kind = Object.getOwnPropertyDescriptor(result.failure, 'kind');
  if (!kind || !('value' in kind)) {
    throw new HostContractError('geometry result.failure.kind is invalid');
  }
  if (kind.value === 'layout-unsettled') {
    const failure = strictRecord(
      result.failure,
      ['kind', 'passes', 'stages'],
      'geometry result.failure',
    );
    const passes = finiteNumber(
      failure.passes,
      'geometry result.failure.passes',
    );
    if (!Number.isSafeInteger(passes) || passes <= 0) {
      throw new HostContractError('geometry result.failure.passes is invalid');
    }
    const stages = strictArray(
      failure.stages,
      CANDIDATE_RENDER_READINESS_LIMITS.maxGeometryPasses,
      'geometry result.failure.stages',
    ).map((stage, index) =>
      nonEmptyString(stage, `geometry result.failure.stages[${index}]`),
    );
    return Object.freeze({
      ok: false,
      failure: Object.freeze({
        kind: 'layout-unsettled',
        passes,
        stages: Object.freeze(stages),
      }),
    });
  }
  if (kind.value === 'text-measurement-unavailable') {
    const failure = strictRecord(
      result.failure,
      ['kind', 'reason', 'message'],
      'geometry result.failure',
    );
    const reasons = new Set([
      'provider-unavailable',
      'resource-unavailable',
      'measurement-unavailable',
      'measurement-limit-exceeded',
    ]);
    if (!reasons.has(failure.reason as string)) {
      throw new HostContractError('geometry result.failure.reason is invalid');
    }
    const message = nonEmptyString(
      failure.message,
      'geometry result.failure.message',
    );
    if (message.length > MAX_ERROR_MESSAGE_CODE_UNITS) {
      throw new HostContractError(
        'geometry result.failure.message is too long',
      );
    }
    return Object.freeze({
      ok: false,
      failure: Object.freeze({
        kind: 'text-measurement-unavailable',
        reason: failure.reason as
          | 'provider-unavailable'
          | 'resource-unavailable'
          | 'measurement-unavailable'
          | 'measurement-limit-exceeded',
        message,
      }),
    });
  }
  throw new HostContractError('geometry result.failure.kind is invalid');
}

function snapshotSession(value: unknown): OwnedSession {
  const session = strictRecord(
    value,
    ['renderer', 'readiness', 'capture', 'dispose'],
    'session',
  );
  const readiness = strictRecord(
    session.readiness,
    ['registerResources', 'prepareGeometry', 'applySnapshot', 'settleRender'],
    'session.readiness',
  );
  const capture = strictRecordWithOptional(
    session.capture,
    ['exportChannel', 'composePng'],
    ['exportSelectionPng'],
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
  const exportSelectionPng = capture.exportSelectionPng === undefined ? undefined : strictFunction(
    capture.exportSelectionPng,
    'session.capture.exportSelectionPng',
  );
  const dispose = strictFunction(session.dispose, 'session.dispose');
  const registerResources = strictFunction(
    readiness.registerResources,
    'session.readiness.registerResources',
  );
  const applySnapshot = strictFunction(
    readiness.applySnapshot,
    'session.readiness.applySnapshot',
  );
  const prepareGeometry = strictFunction(
    readiness.prepareGeometry,
    'session.readiness.prepareGeometry',
  );
  const settleRender = strictFunction(
    readiness.settleRender,
    'session.readiness.settleRender',
  );
  return Object.freeze({
    renderer: cloneIdentity(session.renderer),
    registerResources: registerResources.bind(
      session.readiness,
    ) as SceneRasterizerHostReadinessV1['registerResources'],
    prepareGeometry: prepareGeometry.bind(
      session.readiness,
    ) as SceneRasterizerHostReadinessV1['prepareGeometry'],
    applySnapshot: applySnapshot.bind(
      session.readiness,
    ) as SceneRasterizerHostReadinessV1['applySnapshot'],
    settleRender: settleRender.bind(
      session.readiness,
    ) as SceneRasterizerHostReadinessV1['settleRender'],
    exportNode: exportNode.bind(
      capture.exportChannel,
    ) as SceneRasterizerCaptureV1['exportChannel']['exportNode'],
    composePng: composePng.bind(
      session.capture,
    ) as SceneRasterizerCaptureV1['composePng'],
    ...(exportSelectionPng ? {
      exportSelectionPng: exportSelectionPng.bind(session.capture) as NonNullable<SceneRasterizerCaptureV1['exportSelectionPng']>,
    } : {}),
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
    pngBytes: snapshotBytes(
      record.pngBytes,
      maximumBytes,
      'compose result.pngBytes',
    ),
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

const promiseThen = Promise.prototype.then;
const stageResultPromises = new WeakSet<object>();

function captureGenuinePromise<T>(value: unknown): Promise<T> | undefined {
  let resolveOwned!: (resolved: T | PromiseLike<T>) => void;
  let rejectOwned!: (reason?: unknown) => void;
  const owned = new Promise<T>((resolve, reject) => {
    resolveOwned = resolve;
    rejectOwned = reject;
  });
  try {
    Reflect.apply(promiseThen, value, [resolveOwned, rejectOwned]);
  } catch {
    return undefined;
  }
  return owned;
}

function markStageResultPromise<T>(
  value: Promise<StageResult<T>>,
): Promise<StageResult<T>> {
  stageResultPromises.add(value);
  return value;
}

function isStageResultPromise<T>(
  value: StageResult<T> | Promise<StageResult<T>>,
): value is Promise<StageResult<T>> {
  return isObjectLike(value) && stageResultPromises.has(value);
}

function awaitStage<T>(
  value: T | Promise<T>,
  context: LifecycleContext,
  onLateValue?: (value: T) => void,
): StageResult<T> | Promise<StageResult<T>> {
  const promisedValue = captureGenuinePromise<T>(value);
  if (!promisedValue) {
    const status = boundaryStatus(context);
    if (status !== 'ok') onLateValue?.(value as T);
    return status === 'ok'
      ? { status: 'value', value: value as T }
      : { status };
  }
  const initialStatus = boundaryStatus(context);
  if (initialStatus !== 'ok') {
    void promisedValue.then(
      (resolved) => onLateValue?.(resolved),
      () => undefined,
    );
    return { status: initialStatus };
  }
  const remaining = context.deadline - context.lastNow;
  return markStageResultPromise(
    new Promise<StageResult<T>>((resolve) => {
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
      void promisedValue.then(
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
          finish(status === 'ok' ? { status: 'rejected', error } : { status });
        },
      );
    }),
  );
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
    safeErrorMessage(error, 'Host stage rejected'),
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
    const promise = captureGenuinePromise(result);
    if (promise) void promise.then(undefined, () => undefined);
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
      safeErrorMessage(error, 'Session disposal failed'),
    );
  }
  if (graph) graph.destroy();
  const cleanupPromise = captureGenuinePromise<void>(cleanup);
  if (!cleanupPromise) {
    if (wait) {
      const status = boundaryStatus(context);
      if (status !== 'ok') {
        return stageFailure(status, 'dispose-session', null);
      }
    }
    return undefined;
  }
  if (!wait) {
    void cleanupPromise.then(undefined, () => undefined);
    return undefined;
  }
  const pendingStage = awaitStage(cleanupPromise, context);
  const stage = isStageResultPromise(pendingStage)
    ? await pendingStage
    : pendingStage;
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

function candidateImageLimitFailure(
  requiredResources: readonly CandidateRenderRequiredResourceV1[],
): CandidateRasterizerFailureV1 | undefined {
  let maximumDimension = 0;
  let maximumPixels = 0;
  for (const resource of requiredResources) {
    if (resource.kind !== 'image') continue;
    maximumDimension = Math.max(
      maximumDimension,
      resource.declaredWidth,
      resource.declaredHeight,
    );
    maximumPixels = Math.max(
      maximumPixels,
      resource.declaredWidth * resource.declaredHeight,
    );
  }
  if (maximumDimension > CANDIDATE_RENDER_LIMITS.maxDimension) {
    return Object.freeze({
      kind: 'resource-limit',
      limit: 'dimension',
      actual: maximumDimension,
      maximum: CANDIDATE_RENDER_LIMITS.maxDimension,
    });
  }
  if (maximumPixels > CANDIDATE_RENDER_LIMITS.maxPixels) {
    return Object.freeze({
      kind: 'resource-limit',
      limit: 'pixel-count',
      actual: maximumPixels,
      maximum: CANDIDATE_RENDER_LIMITS.maxPixels,
    });
  }
  return undefined;
}

/** Why a file export cannot run for this request: it names one root and no fitted framing. */
function fileOutputRefusal(
  file: SceneRasterizerFileOutputV1,
  prepared: import('./SceneRasterizer').PreparedSceneRasterizerRequestV1,
): import('./SceneRasterizer').SceneRasterizerBoundaryFailureV1 | null {
  const invalid = (field: string, message: string) =>
    Object.freeze({ kind: 'invalid-input' as const, field, message });
  if (!['png', 'jpg', 'pdf'].includes(file.format))
    return invalid('output.format', 'file format must be png, jpg or pdf');
  if (
    file.quality !== undefined &&
    !(Number.isInteger(file.quality) && file.quality >= 1 && file.quality <= 100)
  )
    return invalid('output.quality', 'JPEG quality must be an integer 1..100');
  if (prepared.selection.rootIds.length !== 1)
    return invalid('selection.rootIds', 'a file export selects exactly one root');
  if (prepared.framing)
    return invalid('framing', 'a file export is framed at the viewport scale, never fitted');
  return null;
}

function createSceneRasterizerLifecycle(
  hostFactory: SceneRasterizerHostFactoryV1,
  hooks?: CreateSceneRasterizerTestingHooksV1,
): SceneRasterizerV1 {
  const createSession = hostFactory.createSession.bind(hostFactory);
  const now = hooks?.now ?? (() => performance.now());
  const testingProjection = hooks?.projection;

  const run = async (
    request: unknown,
    binarySource: FrozenSceneResourceSourceV1 | undefined,
    file: SceneRasterizerFileOutputV1 | undefined,
  ): Promise<SceneRasterizerResultV1 | SceneRasterizerFileResultV1> => {
      const traceStartedAt = performance.now();
      let start: number;
      try {
        start = now();
        if (!Number.isFinite(start)) throw new Error('clock must be finite');
      } catch (error) {
        return failedResult([
          operationFailure(
            'create-session',
            'internal-error',
            safeErrorMessage(error, 'Clock failed'),
          ),
        ]);
      }

      // Inspect only an own data callback; diagnostics cannot invoke request getters.
      let onPhase: ((event: SceneRasterizerPhaseEventV1) => void) | undefined;
      try {
        const descriptor = isObjectLike(request)
          ? Object.getOwnPropertyDescriptor(request, 'onPhase')
          : undefined;
        if (
          descriptor &&
          'value' in descriptor &&
          typeof descriptor.value === 'function'
        )
          onPhase = descriptor.value;
      } catch {
        /* Best effort diagnostics. */
      }
      let activePhase: SceneRasterizerPhaseEventV1['stage'] | undefined;
      let activeExecution: 'sync' | 'async' = 'sync';
      let phaseAt = performance.now();
      let phaseBudget = 0;
      let invocationMs: number | undefined;
      let invocationAt: number | undefined;
      let awaitedAt: number | undefined;
      let awaitedMs: number | undefined;
      const phase = (
        stage: SceneRasterizerPhaseEventV1['stage'],
        execution: 'sync' | 'async',
        metrics: Partial<SceneRasterizerPhaseEventV1> = {},
      ): void => {
        endPhase('completed');
        activePhase = stage;
        activeExecution = execution;
        phaseAt = performance.now();
        invocationMs = undefined;
        invocationAt = undefined;
        awaitedAt = undefined;
        awaitedMs = undefined;
        emitPhase({
          stage,
          state: 'started',
          elapsedMs: 0,
          execution,
          ...metrics,
        });
      };
      const emitPhase = (event: SceneRasterizerPhaseEventV1): void => {
        try {
          onPhase?.(event);
        } catch {
          /* Diagnostics cannot fail rendering. */
        }
      };
      const endPhase = (state: SceneRasterizerPhaseEventV1['state']): void => {
        if (!activePhase) return;
        emitPhase({
          stage: activePhase,
          state,
          elapsedMs: performance.now() - phaseAt,
          execution: activeExecution,
          ...(invocationAt === undefined ? {} : { invocationMs: invocationMs ?? performance.now() - invocationAt }),
          ...(awaitedMs === undefined ? {} : { awaitedMs }),
          ...(phaseBudget === 0
            ? {}
            : {
                budgetMs: phaseBudget,
                remainingMs: Math.max(
                  0,
                  phaseBudget - (performance.now() - traceStartedAt),
                ),
              }),
        });
        activePhase = undefined;
      };
      phase('preflight', 'sync');
      const preflight = preflightSceneRasterizerRequest(request, binarySource);
      if (!preflight.ok) {
        endPhase('failed');
        return failedResult([preflight.error]);
      }
      const prepared = preflight.value;
      const fileRefusal = file && fileOutputRefusal(file, prepared);
      if (fileRefusal) {
        endPhase('failed');
        return failedResult([fileRefusal]);
      }
      phaseBudget = prepared.timeoutMs;
      endPhase('completed');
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
        if (isAbortSignalAborted(prepared.signal))
          callerListener(new Event('abort'));
      }

      const traceId = devTraceId('raster');
      let phaseStartedAt = traceStartedAt;
      const tracePhase = (operation: string, status: string): void => {
        const traceNow = performance.now();
        try {
          devTrace('design-agent.raster-phase', {
            requestId: traceId,
            operation,
            status,
            elapsedMs: traceNow - phaseStartedAt,
            requestElapsedMs: traceNow - traceStartedAt,
            remainingMs: Math.max(
              0,
              prepared.timeoutMs - (traceNow - traceStartedAt),
            ),
          });
        } catch {
          /* Diagnostics cannot fail a render. */
        }
        phaseStartedAt = traceNow;
      };
      tracePhase('preflight', 'value');
      let viewport = prepared.viewport;
      let framing: SceneRasterizerSelectionFrameV1 | undefined;
      let graph: SceneGraph | undefined;
      let session: OwnedSession | undefined;
      const finishFailure = async (
        failures: readonly import('./SceneRasterizer').SceneRasterizerBoundaryFailureV1[],
      ): Promise<SceneRasterizerFailureV1> => {
        endPhase(
          failures.some((failure) => failure.kind === 'cancelled')
            ? 'cancelled'
            : 'failed',
        );
        tracePhase('terminal', 'failed');
        const interrupted = failures.some(
          (failure) =>
            failure.kind === 'cancelled' ||
            (failure.kind === 'operation-failed' &&
              failure.code === 'deadline-exceeded'),
        );
        phase('disposal', 'async');
        const cleanupFailure = await cleanupAllocated(session, graph, context, !interrupted);
        endPhase(cleanupFailure ? 'failed' : 'completed');
        session = undefined;
        graph = undefined;
        return failedResult(failures);
      };
      const imageLimitFailure = candidateImageLimitFailure(
        prepared.requiredResources,
      );

      try {
        const beforeDecode = boundaryStatus(context);
        if (beforeDecode !== 'ok') {
          return await finishFailure([
            stageFailure(beforeDecode, 'create-session', null),
          ]);
        }
        if (imageLimitFailure) {
          return await finishFailure([imageLimitFailure]);
        }
        try {
          phase('snapshot', 'sync', {
            itemCount: prepared.snapshot.nodes.length,
          });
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
              safeErrorMessage(error, 'Snapshot decode failed'),
            ),
          ]);
        }
        const afterDecode = boundaryStatus(context);
        if (afterDecode !== 'ok') {
          return await finishFailure([
            stageFailure(afterDecode, 'create-session', null),
          ]);
        }

        tracePhase('snapshot-decode', 'value');
        let preparedGraphVersion = graph.getVersion();
        if (testingProjection) {
          let geometry: ReturnType<typeof prepareCandidateRenderGeometry>;
          try {
            geometry = prepareCandidateRenderGeometry(graph, testingProjection);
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
                safeErrorMessage(error, 'Geometry projection failed'),
              ),
            ]);
          }
          const afterGeometry = boundaryStatus(context);
          if (afterGeometry !== 'ok') {
            return await finishFailure([
              stageFailure(afterGeometry, 'create-session', null),
            ]);
          }
          if (!geometry.ok) return await finishFailure([geometry.failure]);
          preparedGraphVersion = graph.getVersion();
        }

        const collectionReadiness = reduceCandidateRenderCollectionDiagnostics(
          prepared.collectionDiagnostics,
        );
        const afterCollection = boundaryStatus(context);
        if (afterCollection !== 'ok') {
          return await finishFailure([
            stageFailure(afterCollection, 'create-session', null),
          ]);
        }
        if (collectionReadiness.failures.length > 0) {
          return await finishFailure(collectionReadiness.failures);
        }
        let source;
        try {
          source = prepared.binarySource ?? createFrozenSceneResourceSource(prepared.selectedResources);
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
              safeErrorMessage(error, 'Resource source creation failed'),
            ),
          ]);
        }
        const afterSource = boundaryStatus(context);
        if (afterSource !== 'ok') {
          return await finishFailure([
            stageFailure(afterSource, 'create-session', null),
          ]);
        }

        let rawSessionValue:
          | SceneRasterizerHostSessionV1
          | Promise<SceneRasterizerHostSessionV1>;
        try {
          phase('session', 'async');
          invocationAt = performance.now();
          rawSessionValue = createSession(controller.signal);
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
              safeErrorMessage(error, 'Session creation failed'),
            ),
          ]);
        }
        invocationMs = invocationAt === undefined ? undefined : performance.now() - invocationAt;
        const pendingSessionStage = awaitStage(
          rawSessionValue,
          context,
          bestEffortDisposeRaw,
        );
        const sessionStage = isStageResultPromise(pendingSessionStage)
          ? await ((awaitedAt = performance.now()), pendingSessionStage)
          : pendingSessionStage;
        if (awaitedAt !== undefined) {
          awaitedMs = performance.now() - awaitedAt;
          awaitedAt = undefined;
        }
        tracePhase('create-session', sessionStage.status);
        if (sessionStage.status !== 'value') {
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
              safeErrorMessage(error, 'Malformed host session'),
            ),
          ]);
        }

        const beforeRegister = boundaryStatus(context);
        if (beforeRegister !== 'ok') {
          return await finishFailure([
            stageFailure(beforeRegister, 'register-resources', null),
          ]);
        }
        const registerInput = Object.freeze({
          graph,
          requiredResources: prepared.requiredResources,
          source,
          signal: controller.signal,
          remainingMs: context.deadline - context.lastNow,
        });
        let rawAcknowledgements: ReturnType<OwnedSession['registerResources']>;
        try {
          phase('resources', 'async', {
            itemCount: prepared.requiredResources.length,
            byteCount: prepared.requiredResources.reduce(
              (sum, resource) => sum + resource.byteLength,
              0,
            ),
          });
          invocationAt = performance.now();
          rawAcknowledgements = session.registerResources(registerInput);
        } catch (error) {
          const status = boundaryStatus(context);
          if (status !== 'ok') {
            return await finishFailure([
              stageFailure(status, 'register-resources', null),
            ]);
          }
          return await finishFailure([
            operationFailure(
              'register-resources',
              'host-rejected',
              safeErrorMessage(error, 'Resource registration threw'),
            ),
          ]);
        }
        invocationMs = invocationAt === undefined ? undefined : performance.now() - invocationAt;
        const pendingRegisterStage = awaitStage(rawAcknowledgements, context);
        const registerStage = isStageResultPromise(pendingRegisterStage)
          ? await ((awaitedAt = performance.now()), pendingRegisterStage)
          : pendingRegisterStage;
        if (awaitedAt !== undefined) {
          awaitedMs = performance.now() - awaitedAt;
          awaitedAt = undefined;
        }
        tracePhase('register-resources', registerStage.status);
        if (registerStage.status !== 'value') {
          return await finishFailure([
            stageFailure(
              registerStage.status,
              'register-resources',
              null,
              registerStage.status === 'rejected'
                ? registerStage.error
                : undefined,
            ),
          ]);
        }
        const registerMutation = graphMutationFailure(
          graph,
          preparedGraphVersion,
          'register-resources',
        );
        if (registerMutation) return await finishFailure([registerMutation]);
        let resourceReadiness;
        try {
          resourceReadiness = reduceCandidateRenderResourceAcknowledgements(
            prepared.requiredResources,
            registerStage.value,
          );
        } catch (error) {
          const status = boundaryStatus(context);
          if (status !== 'ok') {
            return await finishFailure([
              stageFailure(status, 'register-resources', null),
            ]);
          }
          return await finishFailure([
            operationFailure(
              'register-resources',
              'host-rejected',
              safeErrorMessage(error, 'Malformed resource acknowledgements'),
            ),
          ]);
        }
        const afterRegisterFacts = boundaryStatus(context);
        if (afterRegisterFacts !== 'ok') {
          return await finishFailure([
            stageFailure(afterRegisterFacts, 'register-resources', null),
          ]);
        }
        if (resourceReadiness.failures.length > 0) {
          return await finishFailure(resourceReadiness.failures);
        }

        if (!testingProjection) {
          const beforeGeometry = boundaryStatus(context);
          if (beforeGeometry !== 'ok') {
            return await finishFailure([
              stageFailure(beforeGeometry, 'prepare-geometry', null),
            ]);
          }
          let rawGeometry: ReturnType<OwnedSession['prepareGeometry']>;
          try {
            phase('geometry', 'async');
            invocationAt = performance.now();
          rawGeometry = session.prepareGeometry(
              Object.freeze({
                signal: controller.signal,
                remainingMs: context.deadline - context.lastNow,
              }),
            );
          } catch (error) {
            const status = boundaryStatus(context);
            if (status !== 'ok') {
              return await finishFailure([
                stageFailure(status, 'prepare-geometry', null),
              ]);
            }
            return await finishFailure([
              operationFailure(
                'prepare-geometry',
                'host-rejected',
                safeErrorMessage(error, 'Geometry preparation threw'),
              ),
            ]);
          }
          invocationMs = invocationAt === undefined ? undefined : performance.now() - invocationAt;
          const pendingGeometryStage = awaitStage(rawGeometry, context);
          const geometryStage = isStageResultPromise(pendingGeometryStage)
            ? await ((awaitedAt = performance.now()), pendingGeometryStage)
            : pendingGeometryStage;
          if (awaitedAt !== undefined) {
            awaitedMs = performance.now() - awaitedAt;
            awaitedAt = undefined;
          }
          tracePhase('prepare-geometry', geometryStage.status);
          if (geometryStage.status !== 'value') {
            return await finishFailure([
              stageFailure(
                geometryStage.status,
                'prepare-geometry',
                null,
                geometryStage.status === 'rejected'
                  ? geometryStage.error
                  : undefined,
              ),
            ]);
          }
          let geometry: ReturnType<typeof prepareCandidateRenderGeometry>;
          try {
            geometry = snapshotGeometryResult(geometryStage.value);
          } catch (error) {
            const status = boundaryStatus(context);
            if (status !== 'ok') {
              return await finishFailure([
                stageFailure(status, 'prepare-geometry', null),
              ]);
            }
            return await finishFailure([
              operationFailure(
                'prepare-geometry',
                'host-rejected',
                safeErrorMessage(error, 'Malformed geometry result'),
              ),
            ]);
          }
          if (!geometry.ok) return await finishFailure([geometry.failure]);
          preparedGraphVersion = graph.getVersion();
        }

        // A file is framed at its own scale, so the session's surface covers its root; a scale
        // the limits would lower is refused, never exported smaller than asked.
        const framingRequest = file
          ? {
              kind: 'fit-selection' as const,
              maxEdgePx: CANDIDATE_RENDER_LIMITS.maxDimension,
              maxScale: prepared.viewport.scale,
            }
          : prepared.framing;
        if (framingRequest) {
          const fitted = fitSceneSelection(
            graph,
            prepared.selection.rootIds,
            prepared.nodeIds,
            viewport,
            framingRequest,
          );
          if (!fitted.ok) return await finishFailure([fitted.error]);
          if (file && fitted.viewport.scale !== prepared.viewport.scale) {
            return await finishFailure([
              Object.freeze({
                kind: 'invalid-input' as const,
                field: 'viewport.scale',
                message: `the root does not fit ${CANDIDATE_RENDER_LIMITS.maxDimension} px at scale ${prepared.viewport.scale}`,
              }),
            ]);
          }
          viewport = fitted.viewport;
          framing = fitted.framing;
          preparedGraphVersion = graph.getVersion();
        }

        const beforeApply = boundaryStatus(context);
        if (beforeApply !== 'ok') {
          return await finishFailure([
            stageFailure(beforeApply, 'apply-snapshot', null),
          ]);
        }
        const applyInput = Object.freeze({
          selection: prepared.selection,
          viewport,
          signal: controller.signal,
          remainingMs: context.deadline - context.lastNow,
        });
        let rawApplied: ReturnType<OwnedSession['applySnapshot']>;
        try {
          phase('apply', 'async');
          invocationAt = performance.now();
          rawApplied = session.applySnapshot(applyInput);
        } catch (error) {
          const status = boundaryStatus(context);
          if (status !== 'ok') {
            return await finishFailure([
              stageFailure(status, 'apply-snapshot', null),
            ]);
          }
          return await finishFailure([
            operationFailure(
              'apply-snapshot',
              'host-rejected',
              safeErrorMessage(error, 'Snapshot application threw'),
            ),
          ]);
        }
        invocationMs = invocationAt === undefined ? undefined : performance.now() - invocationAt;
        const pendingApplyStage = awaitStage(rawApplied, context);
        const applyStage = isStageResultPromise(pendingApplyStage)
          ? await ((awaitedAt = performance.now()), pendingApplyStage)
          : pendingApplyStage;
        if (awaitedAt !== undefined) {
          awaitedMs = performance.now() - awaitedAt;
          awaitedAt = undefined;
        }
        tracePhase('apply-snapshot', applyStage.status);
        if (applyStage.status !== 'value') {
          return await finishFailure([
            stageFailure(
              applyStage.status,
              'apply-snapshot',
              null,
              applyStage.status === 'rejected' ? applyStage.error : undefined,
            ),
          ]);
        }
        const applyMutation = graphMutationFailure(
          graph,
          preparedGraphVersion,
          'apply-snapshot',
        );
        if (applyMutation) return await finishFailure([applyMutation]);
        let applied: SceneRasterizerApplySnapshotResultV1;
        try {
          applied = snapshotCandidateRenderApplySnapshotResult(
            applyStage.value,
            prepared,
          );
        } catch (error) {
          const status = boundaryStatus(context);
          if (status !== 'ok') {
            return await finishFailure([
              stageFailure(status, 'apply-snapshot', null),
            ]);
          }
          return await finishFailure([
            operationFailure(
              'apply-snapshot',
              'host-rejected',
              safeErrorMessage(error, 'Malformed apply result'),
            ),
          ]);
        }
        const afterApplyFacts = boundaryStatus(context);
        if (afterApplyFacts !== 'ok') {
          return await finishFailure([
            stageFailure(afterApplyFacts, 'apply-snapshot', null),
          ]);
        }
        const applyFactMutation = graphMutationFailure(
          graph,
          preparedGraphVersion,
          'apply-snapshot',
        );
        if (applyFactMutation) return await finishFailure([applyFactMutation]);

        const beforeSettle = boundaryStatus(context);
        if (beforeSettle !== 'ok') {
          return await finishFailure([
            stageFailure(beforeSettle, 'settle-render', null),
          ]);
        }
        const settleBudget = Object.freeze({
          maxFrames: CANDIDATE_RENDER_READINESS_LIMITS.maxSettleFrames,
          maxWallTimeMs: context.deadline - context.lastNow,
        });
        const settleInput = Object.freeze({
          budget: settleBudget,
          signal: controller.signal,
        });
        let rawSettle: ReturnType<OwnedSession['settleRender']>;
        try {
          phase('settle', 'async');
          invocationAt = performance.now();
          rawSettle = session.settleRender(settleInput);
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
              safeErrorMessage(error, 'Render settling threw'),
            ),
          ]);
        }
        invocationMs = invocationAt === undefined ? undefined : performance.now() - invocationAt;
        const pendingSettleStage = awaitStage(rawSettle, context);
        const settleStage = isStageResultPromise(pendingSettleStage)
          ? await ((awaitedAt = performance.now()), pendingSettleStage)
          : pendingSettleStage;
        if (awaitedAt !== undefined) {
          awaitedMs = performance.now() - awaitedAt;
          awaitedAt = undefined;
        }
        tracePhase('settle-render', settleStage.status);
        if (settleStage.status !== 'value') {
          return await finishFailure([
            stageFailure(
              settleStage.status,
              'settle-render',
              null,
              settleStage.status === 'rejected' ? settleStage.error : undefined,
            ),
          ]);
        }
        const settleMutation = graphMutationFailure(
          graph,
          preparedGraphVersion,
          'settle-render',
        );
        if (settleMutation) return await finishFailure([settleMutation]);
        let settleEvidence;
        try {
          settleEvidence = snapshotCandidateRenderSettleEvidence(
            settleStage.value,
            settleBudget,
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
              safeErrorMessage(error, 'Malformed settle evidence'),
            ),
          ]);
        }
        const afterSettleFacts = boundaryStatus(context);
        if (afterSettleFacts !== 'ok') {
          return await finishFailure([
            stageFailure(afterSettleFacts, 'settle-render', null),
          ]);
        }
        const settleFactMutation = graphMutationFailure(
          graph,
          preparedGraphVersion,
          'settle-render',
        );
        if (settleFactMutation) {
          return await finishFailure([settleFactMutation]);
        }
        if (settleEvidence.status === 'exhausted') {
          return await finishFailure([
            Object.freeze({
              kind: 'render-incomplete',
              frames: settleEvidence.frames,
              elapsedMs: settleEvidence.elapsedMs,
            }),
          ]);
        }

        if (file) {
          // A file is one root exported in its own format; there is nothing to compose.
          const rootId = prepared.selection.rootIds[0]!;
          phase('export', 'async', { itemCount: 1 });
          const beforeExport = boundaryStatus(context);
          if (beforeExport !== 'ok') {
            return await finishFailure([
              stageFailure(beforeExport, 'export-root', rootId),
            ]);
          }
          let rawExport: ExportResult | Promise<ExportResult>;
          try {
            rawExport = session.exportNode(
              rootId,
              file.format === 'pdf'
                ? {
                    format: 'pdf',
                    scale: viewport.scale,
                    contentsOnly: viewport.contentsOnly,
                    limits: { maxBytes: viewport.maxOutputBytes },
                  }
                : {
                    format: file.format,
                    scale: viewport.scale,
                    contentsOnly: viewport.contentsOnly,
                    ...(file.quality !== undefined
                      ? { quality: file.quality }
                      : {}),
                    bounds: applied.rootBounds[0]!.bounds,
                    limits: {
                      maxBytes: viewport.maxOutputBytes,
                      maxPixels: CANDIDATE_RENDER_LIMITS.maxPixels,
                      maxMs: context.deadline - context.lastNow,
                    },
                    signal: controller.signal,
                  },
            );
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
                safeErrorMessage(error, 'Root export threw'),
                rootId,
              ),
            ]);
          }
          const pendingFileStage = awaitStage(rawExport, context);
          const fileStage = isStageResultPromise(pendingFileStage)
            ? await pendingFileStage
            : pendingFileStage;
          tracePhase('export-root', fileStage.status);
          if (fileStage.status !== 'value') {
            return await finishFailure([
              stageFailure(
                fileStage.status,
                'export-root',
                rootId,
                fileStage.status === 'rejected' ? fileStage.error : undefined,
              ),
            ]);
          }
          const fileMutation = graphMutationFailure(
            graph,
            preparedGraphVersion,
            'export-root',
            rootId,
          );
          if (fileMutation) return await finishFailure([fileMutation]);
          let exported: OwnedExportResult;
          try {
            exported = snapshotExportResult(
              fileStage.value,
              viewport.maxOutputBytes,
              0,
              prepared.nodeIds.length,
              new Set(prepared.nodeIds),
            );
          } catch (error) {
            const status = boundaryStatus(context);
            if (status !== 'ok') {
              return await finishFailure([
                stageFailure(status, 'export-root', rootId),
              ]);
            }
            if (isMeasuredCandidateLimitError(error)) {
              return await finishFailure([candidateLimitFailure(error)]);
            }
            return await finishFailure([
              operationFailure(
                'export-root',
                'host-rejected',
                safeErrorMessage(error, 'Malformed export result'),
                rootId,
              ),
            ]);
          }
          if (!exported.ok) {
            return await finishFailure([exportFailure(exported.error, rootId)]);
          }
          const fileBytes = new Uint8Array(exported.bytes);
          const fileArtifact = Object.freeze({
            sourceSnapshotHash: prepared.snapshotHash,
            rootId,
            format: file.format,
            bytes: fileBytes,
            sha256: `sha256:${sha256Bytes(fileBytes)}`,
            report: exported.report,
            renderer: session.renderer,
            diagnostics: Object.freeze([
              ...collectionReadiness.diagnostics,
              ...applied.diagnostics,
              ...reportDiagnostics(exported.report),
            ]),
            degradations: mergeCandidateRenderDegradations(
              collectionReadiness.degradations,
              resourceReadiness.degradations,
            ),
          });
          phase('disposal', 'async', { byteCount: fileBytes.length });
          const fileCleanupFailure = await cleanupAllocated(
            session,
            graph,
            context,
            true,
          );
          session = undefined;
          graph = undefined;
          endPhase(fileCleanupFailure ? 'failed' : 'completed');
          if (fileCleanupFailure) return failedResult([fileCleanupFailure]);
          return Object.freeze({ ok: true, file: fileArtifact });
        }

        const nodeIds = new Set(prepared.nodeIds);
        const rootExports: SceneRasterizerOrderedRootExportV1[] = [];
        phase('export', 'async', {
          itemCount: prepared.selection.rootIds.length,
        });
        const exportDiagnostics: CandidateRenderDiagnosticV1[] = [];
        let retainedRootBytes = 0;
        let retainedOutcomeCount = 0;
        // One raster owns shared fractional pixels. Hosts without selection capture
        // retain the independently exported, strictly disjoint composition contract.
        // A Slice is a document-region crop, rather than an isolated subtree.
        const captureGraph = graph;
        const jointCapture =
          prepared.selection.rootIds.length > 1 &&
          prepared.selection.rootIds.every(
            (id) => captureGraph.getNode(id)?.type !== 'slice',
          )
            ? session.exportSelectionPng
            : undefined;
        const individualRoots = jointCapture ? [] : prepared.selection.rootIds;
        for (const [index, rootId] of individualRoots.entries()) {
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
              scale: viewport.scale,
              format: 'png',
              contentsOnly: viewport.contentsOnly,
              bounds: applied.rootBounds[index]!.bounds,
              limits: {
                maxBytes: viewport.maxOutputBytes,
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
                safeErrorMessage(error, 'Root export threw'),
                rootId,
              ),
            ]);
          }
          const pendingExportStage = awaitStage(rawExport, context);
          const exportStage = isStageResultPromise(pendingExportStage)
            ? await pendingExportStage
            : pendingExportStage;
          tracePhase('export-root', exportStage.status);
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
          const exportMutation = graphMutationFailure(
            graph,
            preparedGraphVersion,
            'export-root',
            rootId,
          );
          if (exportMutation) return await finishFailure([exportMutation]);
          let exported: OwnedExportResult;
          try {
            exported = snapshotExportResult(
              exportStage.value,
              viewport.maxOutputBytes,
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
            if (isMeasuredCandidateLimitError(error)) {
              return await finishFailure([candidateLimitFailure(error)]);
            }
            return await finishFailure([
              operationFailure(
                'export-root',
                'host-rejected',
                safeErrorMessage(error, 'Malformed export result'),
                rootId,
              ),
            ]);
          }
          const exportFactMutation = graphMutationFailure(
            graph,
            preparedGraphVersion,
            'export-root',
            rootId,
          );
          if (exportFactMutation) {
            return await finishFailure([exportFactMutation]);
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

        phase('png', 'async');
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
          invocationAt = performance.now();
          rawComposition = jointCapture
            ? jointCapture(
                viewport,
                controller.signal,
                context.deadline - context.lastNow,
              )
            : session.composePng(composerInput, viewport, controller.signal);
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
              safeErrorMessage(error, 'PNG composition threw'),
            ),
          ]);
        }
        invocationMs = invocationAt === undefined ? undefined : performance.now() - invocationAt;
        const pendingCompositionStage = awaitStage(rawComposition, context);
        const compositionStage = isStageResultPromise(pendingCompositionStage)
          ? await ((awaitedAt = performance.now()), pendingCompositionStage)
          : pendingCompositionStage;
        if (awaitedAt !== undefined) {
          awaitedMs = performance.now() - awaitedAt;
          awaitedAt = undefined;
        }
        tracePhase('encode-png', compositionStage.status);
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
        const compositionMutation = graphMutationFailure(
          graph,
          preparedGraphVersion,
          'encode-png',
        );
        if (compositionMutation) {
          return await finishFailure([compositionMutation]);
        }
        let composition: SceneRasterizerComposeResultV1;
        try {
          composition = snapshotComposeResult(
            compositionStage.value,
            viewport.maxOutputBytes,
          );
        } catch (error) {
          const status = boundaryStatus(context);
          if (status !== 'ok') {
            return await finishFailure([
              stageFailure(status, 'encode-png', null),
            ]);
          }
          if (isMeasuredCandidateLimitError(error)) {
            return await finishFailure([candidateLimitFailure(error)]);
          }
          return await finishFailure([
            operationFailure(
              'encode-png',
              'png-encode-failed',
              safeErrorMessage(error, 'Malformed PNG result'),
            ),
          ]);
        }
        const compositionFactMutation = graphMutationFailure(
          graph,
          preparedGraphVersion,
          'encode-png',
        );
        if (compositionFactMutation) {
          return await finishFailure([compositionFactMutation]);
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
          ...(framing ? { framing } : {}),
          diagnostics: Object.freeze([
            ...collectionReadiness.diagnostics,
            ...applied.diagnostics,
            ...exportDiagnostics,
            ...composition.diagnostics,
          ]),
          degradations: mergeCandidateRenderDegradations(
            collectionReadiness.degradations,
            resourceReadiness.degradations,
          ),
        });
        phase('disposal', 'async', {
          byteCount: artifact.pngBytes.length,
          pixelCount: artifact.width * artifact.height,
        });
        const cleanupFailure = await cleanupAllocated(
          session,
          graph,
          context,
          true,
        );
        session = undefined;
        graph = undefined;
        endPhase(cleanupFailure ? 'failed' : 'completed');
        if (cleanupFailure) return failedResult([cleanupFailure]);
        return Object.freeze({ ok: true, artifact });
      } catch (error) {
        return await finishFailure([
          operationFailure(
            'create-session',
            'internal-error',
            safeErrorMessage(error, 'Rasterizer failed'),
          ),
        ]);
      } finally {
        if (prepared.signal && callerListener) {
          removeAbortSignalListener(prepared.signal, callerListener);
        }
      }
  };

  return Object.freeze({
    rasterize: (request: unknown, binarySource?: FrozenSceneResourceSourceV1) =>
      run(request, binarySource, undefined) as Promise<SceneRasterizerResultV1>,
    exportFile: (
      request: unknown,
      output: SceneRasterizerFileOutputV1,
      binarySource?: FrozenSceneResourceSourceV1,
    ) => run(request, binarySource, output) as Promise<SceneRasterizerFileResultV1>,
  });
}

export function createSceneRasterizer(
  hostFactory: SceneRasterizerHostFactoryV1,
): SceneRasterizerV1 {
  return createSceneRasterizerLifecycle(hostFactory);
}

export function createSceneRasterizerForTesting(
  hostFactory: SceneRasterizerHostFactoryV1,
  hooks: CreateSceneRasterizerTestingHooksV1,
): SceneRasterizerV1 {
  return createSceneRasterizerLifecycle(hostFactory, hooks);
}
