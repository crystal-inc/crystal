import { decodeNativeSceneSnapshot, type NativeSceneSnapshotV1 } from '@repo/engine/serialization';
import type { SceneGraph } from '@repo/engine';
import {
  preflightSceneRasterizerRequest,
  type SceneRasterizer,
  type SceneRasterizerDiagnostic,
  type SceneRasterizerError,
  type SceneRasterizerHostFactory,
  type SceneRasterizerHostSession,
  type SceneRasterizerOrderedRootExport,
  type SceneRasterizerResult,
  type SceneRasterizerRootOptions,
  type SceneRasterizerVariableState,
} from './SceneRasterizer';
import {
  isCandidateDimensionWithinLimits,
  isCandidatePixelCountWithinLimits,
} from './candidateRenderLimits';
import { createFrozenSceneResourceSource } from './SceneResourceSource';
import { isSha256, sha256 } from './sha256';

type MaybePromise<T> = T | Promise<T>;

export interface CreateSceneRasterizerDependencies {
  readonly hostFactory: SceneRasterizerHostFactory;
  readonly decodeSnapshot?: (
    snapshot: NativeSceneSnapshotV1,
    signal: AbortSignal,
  ) => MaybePromise<SceneGraph>;
  readonly hash?: (bytes: Uint8Array) => Promise<string>;
}

export type {
  SceneRasterizerHostFactory,
  SceneRasterizerHostSession,
} from './SceneRasterizer';

class AbortedStageError extends Error {}

class RasterizerFailure extends Error {
  constructor(readonly detail: SceneRasterizerError) {
    super(detail.message);
  }
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function copyDiagnostics(
  diagnostics: readonly SceneRasterizerDiagnostic[] | void,
): SceneRasterizerDiagnostic[] {
  return diagnostics?.map((diagnostic) => ({ ...diagnostic })) ?? [];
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
  if (signal.aborted) return Promise.reject(new AbortedStageError('Rasterization aborted'));

  const pending = Promise.resolve().then(operation);
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const finish = (callback: () => void): void => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', abort);
      callback();
    };
    const abort = (): void => finish(() => reject(new AbortedStageError('Rasterization aborted')));
    signal.addEventListener('abort', abort, { once: true });
    pending.then(
      (value) => {
        if (settled) {
          if (disposeLateValue) void Promise.resolve(disposeLateValue(value)).catch(() => {});
          return;
        }
        finish(() => resolve(value));
      },
      (error) => finish(() => reject(error)),
    );
  });
}

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) throw new AbortedStageError('Rasterization aborted');
}

function validateEncodedPng(
  encoded: unknown,
  maxOutputBytes: number,
): asserts encoded is {
  readonly pngBytes: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly diagnostics: readonly SceneRasterizerDiagnostic[];
} {
  if (!encoded || typeof encoded !== 'object')
    throw new RasterizerFailure({ code: 'host-error', message: 'Host PNG result must be an object' });
  if (Object.hasOwn(encoded, 'sha256'))
    throw new RasterizerFailure({ code: 'host-error', message: 'Host must not provide the final PNG hash' });
  const value = encoded as Record<string, unknown>;
  if (!(value.pngBytes instanceof Uint8Array))
    throw new RasterizerFailure({ code: 'host-error', message: 'Host PNG bytes must be a Uint8Array' });
  if (value.pngBytes.byteLength === 0)
    throw new RasterizerFailure({ code: 'host-error', message: 'Host PNG bytes must not be empty' });
  if (value.pngBytes.byteLength > maxOutputBytes) {
    throw new RasterizerFailure({
      code: 'limit-exceeded',
      limit: 'maxOutputBytes',
      message: 'Host PNG bytes exceed maxOutputBytes',
    });
  }
  if (
    typeof value.width !== 'number' ||
    typeof value.height !== 'number' ||
    !Number.isInteger(value.width) ||
    !Number.isInteger(value.height) ||
    value.width <= 0 ||
    value.height <= 0
  ) {
    throw new RasterizerFailure({
      code: 'host-error',
      message: 'Host PNG dimensions must be positive integers',
    });
  }
  if (
    !isCandidateDimensionWithinLimits(value.width) ||
    !isCandidateDimensionWithinLimits(value.height)
  ) {
    throw new RasterizerFailure({
      code: 'limit-exceeded',
      limit: 'maxDimension',
      message: 'Host PNG dimensions exceed maxDimension',
    });
  }
  if (!isCandidatePixelCountWithinLimits(value.width, value.height)) {
    throw new RasterizerFailure({
      code: 'limit-exceeded',
      limit: 'maxPixels',
      message: 'Host PNG pixels exceed maxPixels',
    });
  }
  if (!Array.isArray(value.diagnostics))
    throw new RasterizerFailure({ code: 'host-error', message: 'Host PNG diagnostics must be an array' });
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

async function cleanup(
  host: SceneRasterizerHostSession | undefined,
  graph: SceneGraph | undefined,
): Promise<unknown[]> {
  const errors: unknown[] = [];
  if (host) {
    try {
      await host.dispose();
    } catch (error) {
      errors.push(error);
    }
  }
  if (graph) {
    try {
      graph.destroy();
    } catch (error) {
      errors.push(error);
    }
  }
  return errors;
}

/** Build an isolated, one-host-per-call scene rasterizer. */
export function createSceneRasterizer(
  dependencies: CreateSceneRasterizerDependencies,
): SceneRasterizer {
  const decode = dependencies.decodeSnapshot ?? ((snapshot) => decodeNativeSceneSnapshot(snapshot));
  const hash = dependencies.hash ?? sha256;

  return {
    async rasterize(input): Promise<SceneRasterizerResult> {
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
      if (prepared.signal?.aborted) {
        return failure({ code: 'cancelled', message: 'Rasterization was cancelled' }, diagnostics);
      }

      const controller = new AbortController();
      let timedOut = false;
      const onExternalAbort = (): void => controller.abort();
      prepared.signal?.addEventListener('abort', onExternalAbort, { once: true });
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, prepared.timeoutMs);
      let graph: SceneGraph | undefined;
      let host: SceneRasterizerHostSession | undefined;
      let result: SceneRasterizerResult;

      try {
        graph = await awaitStage(
          controller.signal,
          () => decode(prepared.snapshot, controller.signal),
          (lateGraph) => { lateGraph.destroy(); },
        );
        throwIfAborted(controller.signal);
        host = await awaitStage(
          controller.signal,
          () => dependencies.hostFactory.create(graph!, controller.signal),
          (lateHost) => lateHost.dispose(),
        );
        throwIfAborted(controller.signal);
        if (host.rendererId.length === 0 || host.buildId.length === 0) {
          throw new RasterizerFailure({
            code: 'host-error',
            message: 'Host rendererId and buildId must be non-empty',
          });
        }

        const source = createFrozenSceneResourceSource(prepared.resources);
        const registered = await awaitStage(controller.signal, () =>
          host!.registerResources(source, variableState(prepared.resources), controller.signal));
        diagnostics.push(...copyDiagnostics(registered));
        throwIfAborted(controller.signal);

        const options = rootOptions(prepared.options);
        const roots: SceneRasterizerOrderedRootExport[] = [];
        for (const rootId of prepared.snapshot.rootIds) {
          const exported = await awaitStage(controller.signal, () => host!.exportRoot({
            graph: graph!,
            rootId,
            options,
            signal: controller.signal,
          }));
          diagnostics.push(...copyDiagnostics(exported.diagnostics));
          roots.push(Object.freeze({ rootId, value: exported.value, diagnostics: copyDiagnostics(exported.diagnostics) }));
          throwIfAborted(controller.signal);
        }

        const encoded = await awaitStage(controller.signal, () =>
          host!.encodePng(Object.freeze([...roots]), options, controller.signal));
        validateEncodedPng(encoded, prepared.options.maxOutputBytes);
        diagnostics.push(...copyDiagnostics(encoded.diagnostics));
        const pngBytes = Uint8Array.from(encoded.pngBytes);
        const digest = await awaitStage(controller.signal, () => hash(pngBytes));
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
            pngBytes,
            sha256: digest,
            width: encoded.width,
            height: encoded.height,
            rendererId: host.rendererId,
            buildId: host.buildId,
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

      const cleanupErrors = await cleanup(host, graph);
      clearTimeout(timer);
      prepared.signal?.removeEventListener('abort', onExternalAbort);
      if (result.ok && controller.signal.aborted) {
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
      } else if (result.ok && cleanupErrors.length > 0) {
        result = failure({
          code: 'host-error',
          message: `Rasterization cleanup failed: ${cleanupErrors.map(message).join('; ')}`,
        }, diagnostics);
      }
      return result;
    },
  };
}
