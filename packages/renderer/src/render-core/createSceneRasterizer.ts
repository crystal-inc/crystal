import { decodeNativeSceneSnapshot, type NativeSceneSnapshotV1 } from '@repo/engine/serialization';
import type { SceneGraph } from '@repo/engine';
import {
  preflightSceneRasterizerRequest,
  type SceneRasterizer,
  type SceneRasterizerDiagnostic,
  type SceneRasterizerEncodeOptions,
  type SceneRasterizerError,
  type SceneRasterizerHostFactory,
  type SceneRasterizerHostMetadata,
  type SceneRasterizerHostSession,
  type SceneRasterizerOrderedRootExport,
  type SceneRasterizerResult,
  type SceneRasterizerRootExport,
  type SceneRasterizerRootOptions,
  type SceneRasterizerVariableState,
  type SceneResourceDiagnosticKind,
} from './SceneRasterizer';
import {
  isCandidateDimensionWithinLimits,
  isCandidatePixelCountWithinLimits,
} from './candidateRenderLimits';
import { createFrozenSceneResourceSource } from './SceneResourceSource';
import { isSha256, sha256 } from './sha256';
import {
  addAbortSignalListener,
  isAbortSignalAborted,
  removeAbortSignalListener,
} from './abortSignalBoundary';

type MaybePromise<T> = T | Promise<T>;

const TYPED_ARRAY_PROTOTYPE = Object.getPrototypeOf(Uint8Array.prototype) as object;
const TYPED_ARRAY_BYTE_LENGTH_GETTER =
  Object.getOwnPropertyDescriptor(TYPED_ARRAY_PROTOTYPE, 'byteLength')?.get;
const TYPED_ARRAY_TAG_GETTER =
  Object.getOwnPropertyDescriptor(TYPED_ARRAY_PROTOTYPE, Symbol.toStringTag)?.get;
const UINT8_ARRAY_SET = Uint8Array.prototype.set;

export interface CreateSceneRasterizerDependencies {
  readonly hostFactory: SceneRasterizerHostFactory;
  readonly decodeSnapshot?: (
    snapshot: NativeSceneSnapshotV1,
    signal: AbortSignal,
  ) => MaybePromise<SceneGraph>;
  readonly hash?: (bytes: Uint8Array) => Promise<string>;
  readonly now?: () => number;
}

export type {
  SceneRasterizerHostFactory,
  SceneRasterizerHostSession,
} from './SceneRasterizer';

class AbortedStageError extends Error {}

class RasterizerFailure extends Error {
  readonly detail: SceneRasterizerError;

  constructor(detail: SceneRasterizerError) {
    super(detail.message);
    this.detail = detail;
  }
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function copyDiagnostics(
  diagnostics: readonly SceneRasterizerDiagnostic[] | void,
): SceneRasterizerDiagnostic[] {
  return diagnostics?.map((diagnostic) => Object.freeze({ ...diagnostic })) ?? [];
}

function rootOptions(options: {
  readonly scale: number;
  readonly width: number;
  readonly height: number;
  readonly contentsOnly: boolean;
  readonly background: SceneRasterizerRootOptions['background'];
}): SceneRasterizerRootOptions {
  return Object.freeze({
    scale: options.scale,
    width: options.width,
    height: options.height,
    contentsOnly: options.contentsOnly,
    background: Object.freeze({ ...options.background }),
  });
}

function encodeOptions(options: {
  readonly scale: number;
  readonly width: number;
  readonly height: number;
  readonly contentsOnly: boolean;
  readonly background: SceneRasterizerRootOptions['background'];
  readonly maxOutputBytes: number;
}): SceneRasterizerEncodeOptions {
  return Object.freeze({
    ...rootOptions(options),
    maxOutputBytes: options.maxOutputBytes,
  });
}

function variableState(resources: {
  readonly variableSets: SceneRasterizerVariableState['variableSets'];
  readonly variableModes: SceneRasterizerVariableState['variableModes'];
  readonly variableCollections: SceneRasterizerVariableState['variableCollections'];
  readonly activeVariableModes: SceneRasterizerVariableState['activeVariableModes'];
}): SceneRasterizerVariableState {
  return Object.freeze({
    variableSets: resources.variableSets,
    variableModes: resources.variableModes,
    variableCollections: resources.variableCollections,
    activeVariableModes: resources.activeVariableModes,
  });
}

function awaitStage<T>(
  signal: AbortSignal,
  operation: () => MaybePromise<T>,
  disposeLateValue?: (value: T) => MaybePromise<void>,
): Promise<T> {
  if (isAbortSignalAborted(signal)) return Promise.reject(new AbortedStageError('Rasterization aborted'));

  const pending = Promise.resolve().then(() => {
    throwIfAborted(signal);
    return operation();
  });
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const finish = (callback: () => void): void => {
      if (settled) return;
      settled = true;
      try {
        removeAbortSignalListener(signal, abort);
      } finally {
        callback();
      }
    };
    const abort = (): void => finish(() => reject(new AbortedStageError('Rasterization aborted')));
    addAbortSignalListener(signal, abort);
    pending.then(
      (value) => {
        if (settled) {
          if (disposeLateValue) {
            void Promise.resolve()
              .then(() => disposeLateValue(value))
              .catch(() => {});
          }
          return;
        }
        finish(() => resolve(value));
      },
      (error) => finish(() => reject(error)),
    );
  });
}

function throwIfAborted(signal: AbortSignal): void {
  if (isAbortSignalAborted(signal)) throw new AbortedStageError('Rasterization aborted');
}

function ownDataField(
  value: object,
  key: string,
  label: string,
): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  if (!descriptor || !('value' in descriptor)) {
    throw new RasterizerFailure({
      code: 'host-error',
      message: `${label}.${key} must be an own data property`,
    });
  }
  return descriptor.value;
}

function exactDataObject(
  value: unknown,
  label: string,
  keys: readonly string[],
): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new RasterizerFailure({ code: 'host-error', message: `${label} must be an object` });
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new RasterizerFailure({ code: 'host-error', message: `${label} has an unsupported prototype` });
  }
  const expected = new Set(keys);
  const output: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string' || !expected.has(key)) {
      throw new RasterizerFailure({ code: 'host-error', message: `${label} has an unknown field` });
    }
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !descriptor.enumerable || !('value' in descriptor)) {
      throw new RasterizerFailure({
        code: 'host-error',
        message: `${label}.${key} must be an enumerable data field`,
      });
    }
    output[key] = descriptor.value;
  }
  for (const key of keys) {
    if (!Object.hasOwn(output, key)) {
      throw new RasterizerFailure({ code: 'host-error', message: `${label}.${key} is required` });
    }
  }
  return output;
}

const RESOURCE_KINDS: ReadonlySet<SceneResourceDiagnosticKind> = new Set([
  'font',
  'image',
  'variable',
  'variable-set',
  'variable-mode',
  'variable-collection',
]);

function stringField(value: unknown, label: string): string {
  if (typeof value !== 'string') {
    throw new RasterizerFailure({ code: 'host-error', message: `${label} must be a string` });
  }
  return value;
}

function snapshotDiagnostic(value: unknown, label: string): SceneRasterizerDiagnostic {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new RasterizerFailure({ code: 'host-error', message: `${label} must be an object` });
  }
  const codeDescriptor = Object.getOwnPropertyDescriptor(value, 'code');
  if (!codeDescriptor || !codeDescriptor.enumerable || !('value' in codeDescriptor)) {
    throw new RasterizerFailure({ code: 'host-error', message: `${label}.code must be an enumerable data field` });
  }
  if (codeDescriptor.value === 'missing-resource') {
    const hasReferencedBy = Object.hasOwn(value, 'referencedBy');
    const data = exactDataObject(
      value,
      label,
      hasReferencedBy ? ['code', 'resourceKind', 'id', 'referencedBy'] : ['code', 'resourceKind', 'id'],
    );
    const resourceKind = stringField(data.resourceKind, `${label}.resourceKind`);
    if (!RESOURCE_KINDS.has(resourceKind as SceneResourceDiagnosticKind)) {
      throw new RasterizerFailure({ code: 'host-error', message: `${label}.resourceKind is invalid` });
    }
    return Object.freeze({
      code: 'missing-resource',
      resourceKind: resourceKind as SceneResourceDiagnosticKind,
      id: stringField(data.id, `${label}.id`),
      ...(hasReferencedBy
        ? { referencedBy: stringField(data.referencedBy, `${label}.referencedBy`) }
        : {}),
    }) as SceneRasterizerDiagnostic;
  }
  if (codeDescriptor.value === 'unsupported-resource') {
    const data = exactDataObject(value, label, ['code', 'resourceKind', 'id', 'reason']);
    const resourceKind = stringField(data.resourceKind, `${label}.resourceKind`);
    if (!RESOURCE_KINDS.has(resourceKind as SceneResourceDiagnosticKind)) {
      throw new RasterizerFailure({ code: 'host-error', message: `${label}.resourceKind is invalid` });
    }
    return Object.freeze({
      code: 'unsupported-resource',
      resourceKind: resourceKind as SceneResourceDiagnosticKind,
      id: stringField(data.id, `${label}.id`),
      reason: stringField(data.reason, `${label}.reason`),
    }) as SceneRasterizerDiagnostic;
  }
  if (codeDescriptor.value === 'lossy-rendering') {
    const hasNodeId = Object.hasOwn(value, 'nodeId');
    const data = exactDataObject(value, label, hasNodeId ? ['code', 'feature', 'nodeId'] : ['code', 'feature']);
    return Object.freeze({
      code: 'lossy-rendering',
      feature: stringField(data.feature, `${label}.feature`),
      ...(hasNodeId ? { nodeId: stringField(data.nodeId, `${label}.nodeId`) } : {}),
    });
  }
  throw new RasterizerFailure({ code: 'host-error', message: `${label}.code is invalid` });
}

function snapshotHostDiagnostics(value: unknown, label: string): SceneRasterizerDiagnostic[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) {
    throw new RasterizerFailure({ code: 'host-error', message: `${label} must be a plain array` });
  }
  const lengthDescriptor = Object.getOwnPropertyDescriptor(value, 'length');
  if (!lengthDescriptor || !('value' in lengthDescriptor) || !Number.isSafeInteger(lengthDescriptor.value)) {
    throw new RasterizerFailure({ code: 'host-error', message: `${label} has an invalid length` });
  }
  const length = lengthDescriptor.value as number;
  const keys = Reflect.ownKeys(value);
  if (keys.length !== length + 1 || keys.some((key) =>
    key !== 'length' && (typeof key !== 'string' || !/^\d+$/.test(key) || Number(key) >= length))) {
    throw new RasterizerFailure({ code: 'host-error', message: `${label} has an unknown or missing field` });
  }
  const diagnostics: SceneRasterizerDiagnostic[] = [];
  for (let index = 0; index < length; index++) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
    if (!descriptor || !descriptor.enumerable || !('value' in descriptor)) {
      throw new RasterizerFailure({
        code: 'host-error',
        message: `${label}[${index}] must be an enumerable data field`,
      });
    }
    diagnostics.push(snapshotDiagnostic(descriptor.value, `${label}[${index}]`));
  }
  return diagnostics;
}

function snapshotRegisteredDiagnostics(value: unknown): SceneRasterizerDiagnostic[] {
  return value === undefined ? [] : snapshotHostDiagnostics(value, 'Host registration diagnostics');
}

function snapshotRootExport(value: unknown): SceneRasterizerRootExport {
  const data = exactDataObject(value, 'Host root export', ['value', 'diagnostics']);
  return Object.freeze({
    value: data.value,
    diagnostics: Object.freeze(snapshotHostDiagnostics(data.diagnostics, 'Host root export diagnostics')),
  });
}

function snapshotHostIdentity(host: SceneRasterizerHostSession): {
  readonly rendererId: string;
  readonly buildId: string;
} {
  const rendererId = ownDataField(host, 'rendererId', 'Host');
  const buildId = ownDataField(host, 'buildId', 'Host');
  if (
    typeof rendererId !== 'string' ||
    typeof buildId !== 'string' ||
    rendererId.length === 0 ||
    buildId.length === 0
  ) {
    throw new RasterizerFailure({
      code: 'host-error',
      message: 'Host rendererId and buildId must be non-empty primitive strings',
    });
  }
  return Object.freeze({ rendererId, buildId });
}

function snapshotHostMetadata(host: SceneRasterizerHostSession): SceneRasterizerHostMetadata {
  const raw = ownDataField(host, 'metadata', 'Host');
  const data = exactDataObject(raw, 'Host metadata', [
    'backend',
    'devicePixelRatio',
    'colorProfile',
    'resourceTrace',
    'variableStateHash',
    'activeVariableModes',
  ]);
  const backend = stringField(data.backend, 'Host metadata.backend');
  const colorProfile = stringField(data.colorProfile, 'Host metadata.colorProfile');
  const devicePixelRatio = data.devicePixelRatio;
  if (!Number.isFinite(devicePixelRatio) || !(devicePixelRatio as number > 0)) {
    throw new RasterizerFailure({
      code: 'host-error',
      message: 'Host metadata.devicePixelRatio must be a positive finite number',
    });
  }
  const variableStateHash = stringField(
    data.variableStateHash,
    'Host metadata.variableStateHash',
  );
  if (!isSha256(variableStateHash)) {
    throw new RasterizerFailure({
      code: 'host-error',
      message: 'Host metadata.variableStateHash must be a SHA-256 digest',
    });
  }

  if (!Array.isArray(data.resourceTrace) || Object.getPrototypeOf(data.resourceTrace) !== Array.prototype) {
    throw new RasterizerFailure({ code: 'host-error', message: 'Host metadata.resourceTrace must be a plain array' });
  }
  const resourceTrace = data.resourceTrace.map((entry, index) => {
    const trace = exactDataObject(entry, `Host metadata.resourceTrace[${index}]`, [
      'resourceKind', 'id', 'byteLength', 'sha256',
    ]);
    if (trace.resourceKind !== 'font' && trace.resourceKind !== 'image') {
      throw new RasterizerFailure({
        code: 'host-error',
        message: `Host metadata.resourceTrace[${index}].resourceKind is invalid`,
      });
    }
    const id = stringField(trace.id, `Host metadata.resourceTrace[${index}].id`);
    const sha = stringField(trace.sha256, `Host metadata.resourceTrace[${index}].sha256`);
    if (!Number.isSafeInteger(trace.byteLength) || (trace.byteLength as number) < 0 || !isSha256(sha)) {
      throw new RasterizerFailure({
        code: 'host-error',
        message: `Host metadata.resourceTrace[${index}] is invalid`,
      });
    }
    return Object.freeze({
      resourceKind: trace.resourceKind,
      id,
      byteLength: trace.byteLength as number,
      sha256: sha,
    });
  });

  if (!Array.isArray(data.activeVariableModes) || Object.getPrototypeOf(data.activeVariableModes) !== Array.prototype) {
    throw new RasterizerFailure({ code: 'host-error', message: 'Host metadata.activeVariableModes must be a plain array' });
  }
  const activeVariableModes = data.activeVariableModes.map((entry, index) => {
    const mode = exactDataObject(entry, `Host metadata.activeVariableModes[${index}]`, [
      'collectionId', 'modeId',
    ]);
    return Object.freeze({
      collectionId: stringField(mode.collectionId, `Host metadata.activeVariableModes[${index}].collectionId`),
      modeId: stringField(mode.modeId, `Host metadata.activeVariableModes[${index}].modeId`),
    });
  });

  return Object.freeze({
    backend,
    devicePixelRatio: devicePixelRatio as number,
    colorProfile,
    resourceTrace: Object.freeze(resourceTrace),
    variableStateHash,
    activeVariableModes: Object.freeze(activeVariableModes),
  });
}

function intrinsicUint8ArrayByteLength(value: unknown): number {
  if (
    value === null ||
    typeof value !== 'object' ||
    !TYPED_ARRAY_BYTE_LENGTH_GETTER ||
    !TYPED_ARRAY_TAG_GETTER
  ) {
    throw new RasterizerFailure({ code: 'host-error', message: 'Host PNG bytes must be a Uint8Array' });
  }
  try {
    const tag = Reflect.apply(TYPED_ARRAY_TAG_GETTER, value, []) as unknown;
    if (tag !== 'Uint8Array') throw new TypeError('Unexpected typed-array brand');
    return Reflect.apply(TYPED_ARRAY_BYTE_LENGTH_GETTER, value, []) as number;
  } catch {
    throw new RasterizerFailure({ code: 'host-error', message: 'Host PNG bytes must be a genuine Uint8Array' });
  }
}

function copyUint8Array(value: Uint8Array, byteLength = intrinsicUint8ArrayByteLength(value)): Uint8Array {
  const copy = new Uint8Array(byteLength);
  Reflect.apply(UINT8_ARRAY_SET, copy, [value]);
  return copy;
}

function snapshotEncodedPng(
  encoded: unknown,
  maxOutputBytes: number,
): {
  readonly pngBytes: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly diagnostics: readonly SceneRasterizerDiagnostic[];
} {
  const data = exactDataObject(encoded, 'Host PNG result', ['pngBytes', 'width', 'height', 'diagnostics']);
  const { pngBytes, width, height, diagnostics } = data;
  const byteLength = intrinsicUint8ArrayByteLength(pngBytes);
  if (byteLength === 0)
    throw new RasterizerFailure({ code: 'host-error', message: 'Host PNG bytes must not be empty' });
  if (byteLength > maxOutputBytes) {
    throw new RasterizerFailure({
      code: 'limit-exceeded',
      limit: 'maxOutputBytes',
      message: 'Host PNG bytes exceed maxOutputBytes',
    });
  }
  const ownedBytes = copyUint8Array(pngBytes as Uint8Array, byteLength);
  if (
    typeof width !== 'number' ||
    typeof height !== 'number' ||
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width <= 0 ||
    height <= 0
  ) {
    throw new RasterizerFailure({
      code: 'host-error',
      message: 'Host PNG dimensions must be positive integers',
    });
  }
  if (
    !isCandidateDimensionWithinLimits(width) ||
    !isCandidateDimensionWithinLimits(height)
  ) {
    throw new RasterizerFailure({
      code: 'limit-exceeded',
      limit: 'maxDimension',
      message: 'Host PNG dimensions exceed maxDimension',
    });
  }
  if (!isCandidatePixelCountWithinLimits(width, height)) {
    throw new RasterizerFailure({
      code: 'limit-exceeded',
      limit: 'maxPixels',
      message: 'Host PNG pixels exceed maxPixels',
    });
  }
  return Object.freeze({
    pngBytes: ownedBytes,
    width,
    height,
    diagnostics: Object.freeze(snapshotHostDiagnostics(diagnostics, 'Host PNG diagnostics')),
  });
}

function equalBytes(left: Uint8Array, right: Uint8Array): boolean {
  const leftByteLength = intrinsicUint8ArrayByteLength(left);
  const rightByteLength = intrinsicUint8ArrayByteLength(right);
  if (leftByteLength !== rightByteLength) return false;
  for (let index = 0; index < leftByteLength; index++) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

function failure(
  error: SceneRasterizerError,
  diagnostics: readonly SceneRasterizerDiagnostic[],
): SceneRasterizerResult {
  return Object.freeze({
    ok: false,
    errors: Object.freeze([{ ...error }]),
    diagnostics: Object.freeze(copyDiagnostics(diagnostics)),
  });
}

function startCleanup(
  host: SceneRasterizerHostSession | undefined,
  graph: SceneGraph | undefined,
): Promise<unknown[]> {
  const tasks: Promise<unknown | undefined>[] = [];
  if (host) {
    tasks.push(
      Promise.resolve()
        .then(() => host.dispose())
        .then(() => undefined, (error: unknown) => error),
    );
  }
  if (graph) {
    tasks.push(
      Promise.resolve()
        .then(() => graph.destroy())
        .then(() => undefined, (error: unknown) => error),
    );
  }
  return Promise.all(tasks).then((results) =>
    results.filter((error): error is unknown => error !== undefined));
}

function awaitCleanupUntilAbort(
  completion: Promise<unknown[]>,
  signal: AbortSignal,
): Promise<unknown[] | undefined> {
  if (isAbortSignalAborted(signal)) return Promise.resolve(undefined);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: unknown[] | undefined): void => {
      if (settled) return;
      settled = true;
      try {
        removeAbortSignalListener(signal, abort);
      } finally {
        resolve(value);
      }
    };
    const abort = (): void => finish(undefined);
    addAbortSignalListener(signal, abort);
    completion.then(
      (errors) => finish(errors),
      () => finish([new Error('Rasterization cleanup failed')]),
    );
  });
}

/** Build an isolated, one-host-per-call scene rasterizer. */
export function createSceneRasterizer(
  dependencies: CreateSceneRasterizerDependencies,
): SceneRasterizer {
  const decode = dependencies.decodeSnapshot ?? ((snapshot) => decodeNativeSceneSnapshot(snapshot));
  const hash = dependencies.hash ?? sha256;
  const now = dependencies.now ?? (() => performance.now());

  return {
    async rasterize(input): Promise<SceneRasterizerResult> {
      const startedAt = now();
      const preflight = preflightSceneRasterizerRequest(input);
      if (!preflight.ok) {
        return Object.freeze({
          ok: false,
          errors: Object.freeze(preflight.errors.map((error) => ({ ...error }))),
          diagnostics: Object.freeze(copyDiagnostics(preflight.diagnostics)),
        });
      }

      const prepared = preflight.request;
      const diagnostics = copyDiagnostics(preflight.diagnostics);
      const controller = new AbortController();
      let timedOut = false;
      const elapsed = (): number => Math.max(0, now() - startedAt);
      const markTimedOut = (): void => {
        timedOut = true;
        controller.abort();
      };
      const throwIfDeadlineExceeded = (): void => {
        if (elapsed() >= prepared.timeoutMs) {
          markTimedOut();
          throw new AbortedStageError('Rasterization timed out');
        }
      };
      const elapsedAfterPreflight = elapsed();
      if (elapsedAfterPreflight >= prepared.timeoutMs) {
        markTimedOut();
        return failure({
          code: 'timeout',
          timeoutMs: prepared.timeoutMs,
          message: `Rasterization timed out after ${prepared.timeoutMs}ms`,
        }, diagnostics);
      }
      if (prepared.signal) {
        try {
          if (isAbortSignalAborted(prepared.signal)) {
            return failure({ code: 'cancelled', message: 'Rasterization was cancelled' }, diagnostics);
          }
        } catch (error) {
          return failure({ code: 'invalid-request', message: message(error) }, diagnostics);
        }
      }

      const onExternalAbort = (): void => controller.abort();
      let externalListenerAttached = false;
      if (prepared.signal) {
        try {
          addAbortSignalListener(prepared.signal, onExternalAbort);
          externalListenerAttached = true;
        } catch (error) {
          return failure({ code: 'host-error', message: message(error) }, diagnostics);
        }
      }
      const timer = setTimeout(() => {
        markTimedOut();
      }, prepared.timeoutMs - elapsedAfterPreflight);
      let graph: SceneGraph | undefined;
      let host: SceneRasterizerHostSession | undefined;
      let identity: { readonly rendererId: string; readonly buildId: string } | undefined;
      let result: SceneRasterizerResult;

      try {
        graph = await awaitStage(
          controller.signal,
          () => decode(prepared.snapshot, controller.signal),
          (lateGraph) => { lateGraph.destroy(); },
        );
        throwIfDeadlineExceeded();
        throwIfAborted(controller.signal);
        host = await awaitStage(
          controller.signal,
          () => dependencies.hostFactory.create(graph!, controller.signal),
          (lateHost) => lateHost.dispose(),
        );
        throwIfDeadlineExceeded();
        identity = snapshotHostIdentity(host);
        throwIfDeadlineExceeded();
        throwIfAborted(controller.signal);

        const source = createFrozenSceneResourceSource(prepared.resources);
        const registered = await awaitStage(controller.signal, () =>
          host!.registerResources(source, variableState(prepared.resources), controller.signal));
        throwIfDeadlineExceeded();
        diagnostics.push(...snapshotRegisteredDiagnostics(registered));
        throwIfDeadlineExceeded();
        throwIfAborted(controller.signal);

        const options = rootOptions(prepared.options);
        const pngOptions = encodeOptions(prepared.options);
        const roots: SceneRasterizerOrderedRootExport[] = [];
        for (const rootId of prepared.snapshot.rootIds) {
          const hostExport = await awaitStage(controller.signal, () => host!.exportRoot({
            graph: graph!,
            rootId,
            options,
            signal: controller.signal,
          }));
          throwIfDeadlineExceeded();
          const exported = snapshotRootExport(hostExport);
          throwIfDeadlineExceeded();
          diagnostics.push(...exported.diagnostics);
          roots.push(Object.freeze({ rootId, value: exported.value, diagnostics: exported.diagnostics }));
          throwIfAborted(controller.signal);
        }

        const encoded = await awaitStage(controller.signal, () =>
          host!.encodePng(Object.freeze([...roots]), pngOptions, controller.signal));
        throwIfDeadlineExceeded();
        const ownedEncoded = snapshotEncodedPng(encoded, prepared.options.maxOutputBytes);
        throwIfDeadlineExceeded();
        diagnostics.push(...ownedEncoded.diagnostics);
        const hashInput = copyUint8Array(ownedEncoded.pngBytes);
        const hashBaseline = copyUint8Array(hashInput);
        const digest = await awaitStage(controller.signal, () => hash(hashInput));
        throwIfDeadlineExceeded();
        if (!equalBytes(hashInput, hashBaseline)) {
          throw new RasterizerFailure({
            code: 'host-error',
            message: 'SHA-256 dependency mutated its input bytes',
          });
        }
        if (!isSha256(digest)) {
          throw new RasterizerFailure({
            code: 'host-error',
            message: 'SHA-256 dependency returned an invalid digest',
          });
        }
        throwIfAborted(controller.signal);

        result = Object.freeze({
          ok: true,
          artifact: Object.freeze({
            pngBytes: copyUint8Array(ownedEncoded.pngBytes),
            sha256: digest,
            width: ownedEncoded.width,
            height: ownedEncoded.height,
            rendererId: identity.rendererId,
            buildId: identity.buildId,
            metadata: snapshotHostMetadata(host),
            rootIds: Object.freeze([...prepared.snapshot.rootIds]),
            options: Object.freeze({
              ...prepared.options,
              background: Object.freeze({ ...prepared.options.background }),
            }),
          }),
          diagnostics: Object.freeze(copyDiagnostics(diagnostics)),
        });
      } catch (error) {
        const detail = error instanceof RasterizerFailure
          ? error.detail
          : error instanceof AbortedStageError
            ? timedOut
              ? {
                  code: 'timeout' as const,
                  timeoutMs: prepared.timeoutMs,
                  message: `Rasterization timed out after ${prepared.timeoutMs}ms`,
                }
              : { code: 'cancelled' as const, message: 'Rasterization was cancelled' }
            : { code: 'host-error' as const, message: message(error) };
        result = failure(detail, diagnostics);
      }

      const cleanupCompletion = startCleanup(host, graph);
      const cleanupErrors = await awaitCleanupUntilAbort(cleanupCompletion, controller.signal);
      if (elapsed() >= prepared.timeoutMs) markTimedOut();
      clearTimeout(timer);
      let externalRemovalError: unknown;
      if (prepared.signal && externalListenerAttached) {
        try {
          removeAbortSignalListener(prepared.signal, onExternalAbort);
        } catch (error) {
          externalRemovalError = error;
        }
      }
      if (timedOut || (result.ok && isAbortSignalAborted(controller.signal))) {
        result = failure(
          timedOut
            ? {
                code: 'timeout',
                timeoutMs: prepared.timeoutMs,
                message: `Rasterization timed out after ${prepared.timeoutMs}ms`,
              }
            : { code: 'cancelled', message: 'Rasterization was cancelled' },
          diagnostics,
        );
      } else if (result.ok && cleanupErrors && cleanupErrors.length > 0) {
        result = failure({
          code: 'host-error',
          message: `Rasterization cleanup failed: ${cleanupErrors.map(message).join('; ')}`,
        }, diagnostics);
      } else if (result.ok && externalRemovalError) {
        result = failure({
          code: 'host-error',
          message: `Rasterization signal cleanup failed: ${message(externalRemovalError)}`,
        }, diagnostics);
      }
      return result;
    },
  };
}
