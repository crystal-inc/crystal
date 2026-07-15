import { LocalScene, type SceneGraph } from '@repo/engine';
import { getIntersectionArea } from '@repo/engine/geometry';
import { cloneCanonicalJson, hashCanonicalJsonValue } from '@repo/engine/serialization';
import {
  createRenderCoreExportChannel,
  sha256,
  type RenderCoreExportExports,
  type SceneRasterizerDiagnostic,
  type SceneRasterizerEncodedPng,
  type SceneRasterizerEncodeOptions,
  type SceneRasterizerHostFactory,
  type SceneRasterizerHostMetadata,
  type SceneRasterizerHostSession,
  type SceneRasterizerOrderedRootExport,
  type SceneRasterizerVariableState,
} from '@repo/renderer';
import { DeltaSerializerV2 } from '@repo/renderer/render-core/DeltaSerializerV2';
import type { FrozenSceneResourceSource } from '@repo/renderer/render-core/SceneResourceSource';

export interface DetachedRenderCoreLoadResult {
  readonly rasterExport: RenderCoreExportExports;
  applyDeltas(buffer: ArrayBuffer): number;
  registerFont(
    id: number,
    bytes: Uint8Array,
    options: { readonly weight: number; readonly italic: boolean },
  ): void;
  registerAsset(id: number, bytes: Uint8Array): void;
  teardown(): void;
}

export interface DetachedRenderCoreIdentity {
  readonly rendererId: string;
  readonly buildId: string;
  readonly backend: string;
  readonly devicePixelRatio: number;
  readonly colorProfile: string;
}

export interface DetachedRenderCoreRootPng {
  readonly rootId: string;
  readonly pngBytes: Uint8Array;
  readonly worldBounds: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
}

export interface DetachedRenderCoreComposeRequest {
  readonly roots: readonly DetachedRenderCoreRootPng[];
  readonly options: SceneRasterizerEncodeOptions;
  readonly signal: AbortSignal;
  readonly createCanvas: () => HTMLCanvasElement;
}

export type DetachedRenderCorePngComposer = (
  request: DetachedRenderCoreComposeRequest,
) => SceneRasterizerEncodedPng | Promise<SceneRasterizerEncodedPng>;

export interface CreateDetachedRenderCoreHostDependencies {
  readonly load?: (canvas: HTMLCanvasElement) => Promise<DetachedRenderCoreLoadResult>;
  readonly createCanvas?: () => HTMLCanvasElement;
  readonly composePng?: DetachedRenderCorePngComposer;
  readonly identity?: Partial<Omit<DetachedRenderCoreIdentity, 'buildId'>> & {
    readonly buildId: string;
  };
}

interface MutableHostMetadata {
  backend: string;
  devicePixelRatio: number;
  colorProfile: string;
  resourceTrace: SceneRasterizerHostMetadata['resourceTrace'];
  variableStateHash: string;
  activeVariableModes: SceneRasterizerHostMetadata['activeVariableModes'];
}

const EMPTY_VARIABLE_STATE: SceneRasterizerVariableState = {
  variableSets: [],
  variableModes: [],
  variableCollections: [],
  activeVariableModes: [],
};

const DEFAULT_IDENTITY = {
  rendererId: 'render-core',
  backend: 'wasm-webgl2',
  devicePixelRatio: 1,
  colorProfile: 'srgb',
} as const;

const BUILD_ID_PATTERN = /^(?:sha256:[a-f0-9]{64}|[a-f0-9]{7,64})$/;

function resolveIdentity(
  identity: CreateDetachedRenderCoreHostDependencies['identity'],
): DetachedRenderCoreIdentity {
  if (!identity || !BUILD_ID_PATTERN.test(identity.buildId)) {
    throw new Error('Detached render-core buildId must be a real hash identity');
  }
  const resolved = { ...DEFAULT_IDENTITY, ...identity };
  if (
    resolved.rendererId.length === 0 ||
    resolved.backend.length === 0 ||
    resolved.colorProfile.length === 0 ||
    !Number.isFinite(resolved.devicePixelRatio) ||
    resolved.devicePixelRatio <= 0
  ) {
    throw new Error('Detached render-core identity is invalid');
  }
  return Object.freeze(resolved);
}

async function defaultLoadRenderCore(
  canvas: HTMLCanvasElement,
): Promise<DetachedRenderCoreLoadResult> {
  const { loadRenderCore } = await import('./loadRenderCore');
  return loadRenderCore(canvas);
}

function abortError(): DOMException {
  return new DOMException('Detached render-core operation was aborted', 'AbortError');
}

function throwIfUnavailable(disposed: boolean, signal: AbortSignal): void {
  if (disposed) throw new Error('Detached render-core session is disposed');
  if (signal.aborted) throw abortError();
}

function requireDetachedCanvas(createCanvas: () => HTMLCanvasElement): HTMLCanvasElement {
  const canvas = createCanvas();
  if (canvas.isConnected) throw new Error('Detached render-core canvas must not be connected');
  canvas.width = 1;
  canvas.height = 1;
  return canvas;
}

function resetDetachedCanvas(canvas: HTMLCanvasElement): void {
  canvas.width = 0;
  canvas.height = 0;
}

function teardownLateCoreBestEffort(core: DetachedRenderCoreLoadResult): void {
  try {
    core.teardown();
  } catch {
    // The caller already observed abort. A late loader result has no consumer,
    // so cleanup cannot replace that settled outcome or escape as a rejection.
  }
}

function awaitLoad(
  pending: Promise<DetachedRenderCoreLoadResult>,
  signal: AbortSignal,
): Promise<DetachedRenderCoreLoadResult> {
  if (signal.aborted) return Promise.reject(abortError());
  return new Promise((resolve, reject) => {
    let settled = false;
    const onAbort = (): void => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', onAbort);
      reject(abortError());
    };
    signal.addEventListener('abort', onAbort, { once: true });
    pending.then(
      (core) => {
        if (settled) {
          teardownLateCoreBestEffort(core);
          return;
        }
        settled = true;
        signal.removeEventListener('abort', onAbort);
        resolve(core);
      },
      (error) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        reject(error);
      },
    );
  });
}

function rgba32ToCss(rgba: number): string {
  const value = rgba >>> 0;
  const red = (value >>> 24) & 0xff;
  const green = (value >>> 16) & 0xff;
  const blue = (value >>> 8) & 0xff;
  const alpha = value & 0xff;
  return `rgba(${red}, ${green}, ${blue}, ${alpha / 255})`;
}

function canvasPngBlob(
  canvas: HTMLCanvasElement,
  signal: AbortSignal,
): Promise<Blob> {
  if (signal.aborted) return Promise.reject(abortError());
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (callback: () => void): void => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', onAbort);
      callback();
    };
    const onAbort = (): void => finish(() => reject(abortError()));
    signal.addEventListener('abort', onAbort, { once: true });
    canvas.toBlob((blob) => finish(() => {
      if (blob) resolve(blob);
      else reject(new Error('Detached render-core canvas failed to encode PNG'));
    }), 'image/png');
  });
}

async function defaultComposePng({
  roots,
  options,
  signal,
  createCanvas,
}: DetachedRenderCoreComposeRequest): Promise<SceneRasterizerEncodedPng> {
  throwIfUnavailable(false, signal);
  const width = Math.ceil(options.width * options.scale);
  const height = Math.ceil(options.height * options.scale);
  const canvas = requireDetachedCanvas(createCanvas);
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { alpha: true });
  if (!context) {
    resetDetachedCanvas(canvas);
    throw new Error('Detached render-core PNG compositor requires a 2D canvas');
  }
  if (typeof createImageBitmap !== 'function') {
    resetDetachedCanvas(canvas);
    throw new Error('Detached render-core PNG compositor requires createImageBitmap');
  }

  const bitmaps: ImageBitmap[] = [];
  try {
    context.clearRect(0, 0, width, height);
    if (options.background.kind === 'solid') {
      context.fillStyle = rgba32ToCss(options.background.rgba);
      context.fillRect(0, 0, width, height);
    }
    for (const root of roots) {
      throwIfUnavailable(false, signal);
      const bitmap = await createImageBitmap(new Blob(
        [Uint8Array.from(root.pngBytes).buffer],
        { type: 'image/png' },
      ));
      bitmaps.push(bitmap);
      throwIfUnavailable(false, signal);
      // Product export already applied `scale`. Draw its natural pixels once;
      // applying scale here again would double-scale each root. Requested root
      // order is the deterministic back-to-front composition order.
      context.drawImage(
        bitmap,
        root.worldBounds.x * options.scale,
        root.worldBounds.y * options.scale,
      );
    }
    const blob = await canvasPngBlob(canvas, signal);
    throwIfUnavailable(false, signal);
    if (blob.size > options.maxOutputBytes) {
      throw new Error('Detached render-core PNG exceeds maxOutputBytes');
    }
    const buffer = await blob.arrayBuffer();
    throwIfUnavailable(false, signal);
    if (buffer.byteLength > options.maxOutputBytes) {
      throw new Error('Detached render-core PNG exceeds maxOutputBytes');
    }
    return {
      pngBytes: new Uint8Array(buffer),
      width,
      height,
      diagnostics: [],
    };
  } finally {
    for (const bitmap of bitmaps) bitmap.close();
    resetDetachedCanvas(canvas);
  }
}

function disposeDetachedSessionResources(
  serializer: DeltaSerializerV2,
  core: DetachedRenderCoreLoadResult,
  canvas: HTMLCanvasElement,
): void {
  let firstFailure: { readonly error: unknown } | undefined;
  const rememberFailure = (error: unknown): void => {
    firstFailure ??= { error };
  };
  try {
    serializer.dispose();
  } catch (error) {
    rememberFailure(error);
  } finally {
    try {
      core.teardown();
    } catch (error) {
      rememberFailure(error);
    } finally {
      try {
        resetDetachedCanvas(canvas);
      } catch (error) {
        rememberFailure(error);
      }
    }
  }
  if (firstFailure) throw firstFailure.error;
}

function createSession(
  graph: SceneGraph,
  canvas: HTMLCanvasElement,
  core: DetachedRenderCoreLoadResult,
  createCanvas: () => HTMLCanvasElement,
  composePng: DetachedRenderCorePngComposer,
  identity: DetachedRenderCoreIdentity,
): SceneRasterizerHostSession {
  const localScene = new LocalScene(graph);
  let resourceSource: FrozenSceneResourceSource | undefined;
  let disposed = false;
  const serializer = new DeltaSerializerV2(graph, localScene, {
    kind: 'frozen',
    getFont: (key) => resourceSource?.getFont(key),
    getAsset: (id) => resourceSource?.getAsset(id),
    listFonts: () => resourceSource?.listFonts() ?? [],
    listAssets: () => resourceSource?.listAssets() ?? [],
    subscribeFonts: () => () => {},
    subscribeAssets: () => () => {},
  });
  let status: number;
  try {
    status = core.applyDeltas(serializer.serializeBulk());
  } catch (error) {
    serializer.dispose();
    throw error;
  }
  if (status !== 0) {
    serializer.dispose();
    throw new Error(`Detached render-core rejected the bulk scene delta (${status})`);
  }
  const exportChannel = createRenderCoreExportChannel(
    core.rasterExport,
    (id) => serializer.internedId(id),
  );
  const metadata: MutableHostMetadata = {
    backend: identity.backend,
    devicePixelRatio: identity.devicePixelRatio,
    colorProfile: identity.colorProfile,
    resourceTrace: [],
    variableStateHash: hashCanonicalJsonValue(EMPTY_VARIABLE_STATE),
    activeVariableModes: [],
  };

  return {
    rendererId: identity.rendererId,
    buildId: identity.buildId,
    metadata,
    async registerResources(source, variables, signal): Promise<readonly SceneRasterizerDiagnostic[]> {
      throwIfUnavailable(disposed, signal);
      if (source.kind !== 'frozen') {
        return [{
          code: 'unsupported-resource',
          resourceKind: 'variable',
          id: 'resource-source',
          reason: 'Detached rendering accepts only a frozen resource source',
        }];
      }
      const fonts = source.listFonts().map((font) => ({ ...font, bytes: Uint8Array.from(font.bytes) }));
      const assets = source.listAssets().map((asset) => ({ ...asset, bytes: Uint8Array.from(asset.bytes) }));
      const frozenVariables = cloneCanonicalJson(
        variables as unknown as Parameters<typeof cloneCanonicalJson>[0],
      ) as unknown as SceneRasterizerVariableState;
      const traces = await Promise.all([
        ...fonts.map(async (font) => ({
          resourceKind: 'font' as const,
          id: font.id,
          byteLength: font.bytes.byteLength,
          sha256: await sha256(font.bytes),
        })),
        ...assets.map(async (asset) => ({
          resourceKind: 'image' as const,
          id: asset.id,
          byteLength: asset.bytes.byteLength,
          sha256: await sha256(asset.bytes),
        })),
      ]);
      throwIfUnavailable(disposed, signal);
      resourceSource = source;
      for (const font of fonts) {
        core.registerFont(
          serializer.resolveFontId(font.family, font.weight, font.italic),
          font.bytes,
          { weight: font.weight, italic: font.italic },
        );
      }
      for (const asset of assets) {
        core.registerAsset(serializer.resolveAssetId(asset.id), asset.bytes);
      }
      metadata.resourceTrace = traces;
      metadata.variableStateHash = hashCanonicalJsonValue(
        frozenVariables as unknown as Parameters<typeof hashCanonicalJsonValue>[0],
      );
      metadata.activeVariableModes = frozenVariables.activeVariableModes.map((mode) => ({
        collectionId: mode.collectionId,
        modeId: mode.modeId,
      }));
      return [];
    },
    async exportRoot({ graph: requestedGraph, rootId, options, signal }) {
      throwIfUnavailable(disposed, signal);
      if (requestedGraph !== graph) throw new Error('Detached render-core session received another graph');
      const exported = await exportChannel.exportNodeWithBounds(rootId, {
        format: 'png',
        scale: options.scale,
        contentsOnly: options.contentsOnly,
      });
      throwIfUnavailable(disposed, signal);
      if (!exported) {
        return {
          value: null,
          diagnostics: [{ code: 'lossy-rendering', feature: 'render-core-export-unavailable', nodeId: rootId }],
        };
      }
      return {
        value: {
          pngBytes: Uint8Array.from(exported.bytes),
          worldBounds: { ...exported.worldBounds },
        },
        diagnostics: [],
      };
    },
    async encodePng(roots: readonly SceneRasterizerOrderedRootExport[], options, signal) {
      throwIfUnavailable(disposed, signal);
      const orderedRoots = roots.map(({ rootId, value }) => {
        if (
          !value ||
          typeof value !== 'object' ||
          !('pngBytes' in value) ||
          !(value.pngBytes instanceof Uint8Array) ||
          !('worldBounds' in value) ||
          !value.worldBounds ||
          typeof value.worldBounds !== 'object'
        ) {
          throw new Error(`Detached render-core root export "${rootId}" is unavailable`);
        }
        const bounds = value.worldBounds as DetachedRenderCoreRootPng['worldBounds'];
        if (
          ![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite) ||
          bounds.width <= 0 ||
          bounds.height <= 0
        ) {
          throw new Error(`Detached render-core root export "${rootId}" has invalid bounds`);
        }
        return {
          rootId,
          pngBytes: Uint8Array.from(value.pngBytes),
          worldBounds: { ...bounds },
        };
      });
      for (let left = 0; left < orderedRoots.length; left += 1) {
        for (let right = left + 1; right < orderedRoots.length; right += 1) {
          const first = orderedRoots[left]!;
          const second = orderedRoots[right]!;
          if (getIntersectionArea(first.worldBounds, second.worldBounds) > 0) {
            throw new Error(
              `Detached render-core cannot compose overlapping root exports "${first.rootId}" and "${second.rootId}"`,
            );
          }
        }
      }
      const encoded = await composePng({ roots: orderedRoots, options, signal, createCanvas });
      throwIfUnavailable(disposed, signal);
      if (encoded.pngBytes.byteLength > options.maxOutputBytes) {
        throw new Error('Detached render-core PNG exceeds maxOutputBytes');
      }
      const expectedWidth = Math.ceil(options.width * options.scale);
      const expectedHeight = Math.ceil(options.height * options.scale);
      if (encoded.width !== expectedWidth || encoded.height !== expectedHeight) {
        throw new Error('Detached render-core PNG compositor returned unexpected dimensions');
      }
      return {
        pngBytes: Uint8Array.from(encoded.pngBytes),
        width: encoded.width,
        height: encoded.height,
        diagnostics: encoded.diagnostics.map((diagnostic) => ({ ...diagnostic })),
      };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      disposeDetachedSessionResources(serializer, core, canvas);
    },
  };
}

/** Create one detached, resource-isolated render-core host per raster request. */
export function createDetachedRenderCoreHost(
  dependencies: CreateDetachedRenderCoreHostDependencies = {},
): SceneRasterizerHostFactory {
  const load = dependencies.load ?? defaultLoadRenderCore;
  const createCanvas = dependencies.createCanvas ?? (() => document.createElement('canvas'));
  const composePng = dependencies.composePng ?? defaultComposePng;
  const identity = resolveIdentity(dependencies.identity);
  return {
    async create(graph, signal) {
      if (signal.aborted) throw abortError();
      const canvas = requireDetachedCanvas(createCanvas);
      let core: DetachedRenderCoreLoadResult;
      try {
        core = await awaitLoad(load(canvas), signal);
      } catch (error) {
        resetDetachedCanvas(canvas);
        throw error;
      }
      if (signal.aborted) {
        try {
          core.teardown();
        } catch {
          // Cancellation is the primary outcome; teardown is best-effort here.
        }
        resetDetachedCanvas(canvas);
        throw abortError();
      }
      try {
        return createSession(graph as SceneGraph, canvas, core, createCanvas, composePng, identity);
      } catch (error) {
        try {
          core.teardown();
        } finally {
          resetDetachedCanvas(canvas);
        }
        throw error;
      }
    },
  };
}
