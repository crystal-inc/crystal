import {
  decodeNativeSceneSnapshot,
  type SceneGraph,
} from '@repo/engine';
import {
  RenderCoreCanvasEngine,
  createFrozenSceneResourceSource,
  createSceneRasterizer,
  preflightSceneRasterizerRequest,
  sha256,
  type CanvasStateProvider,
  type PresenceProvider,
  type SceneRasterizerDiagnostic,
} from '@repo/renderer';
import renderCoreWasmUrl from '@repo/render-core/dist/render_core.wasm?url';

import { createDetachedRenderCoreHost } from '../createDetachedRenderCoreHost';
import { loadRenderCore, type LoadedRenderCore } from '../loadRenderCore';
import type { CandidateRendererParityFixture } from './candidateRendererParity';

interface RasterImage {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8ClampedArray;
}

export interface CandidateRendererParityResult {
  readonly fixtureId: string;
  readonly matches: boolean;
  readonly mutation: null | {
    readonly kind: 'isolated-scale';
    readonly productScale: number;
    readonly isolatedScale: number;
  };
  readonly isolated: {
    readonly width: number;
    readonly height: number;
    readonly diagnostics: readonly SceneRasterizerDiagnostic[];
  };
  readonly product: {
    readonly width: number;
    readonly height: number;
    readonly diagnostics: readonly SceneRasterizerDiagnostic[];
  };
  readonly meanAbsoluteError: number;
  readonly buildId: string;
}

export interface CandidateRendererParityRunOptions {
  /** Mutation-control only: product export always retains the fixture scale. */
  readonly isolatedScale?: number;
}

interface FontFallbackRejectionFixture {
  readonly snapshot: CandidateRendererParityFixture['snapshot'];
  readonly resources: CandidateRendererParityFixture['resources'];
  readonly options: CandidateRendererParityFixture['options'];
}

export function runCandidateRendererFontFallbackRejection(
  fixture: FontFallbackRejectionFixture,
): {
  readonly rejected: boolean;
  readonly hostCreated: false;
  readonly diagnostics: readonly SceneRasterizerDiagnostic[];
} {
  const preflight = preflightSceneRasterizerRequest({
    snapshot: fixture.snapshot,
    resources: fixture.resources,
    options: fixture.options,
    timeoutMs: 30_000,
  });
  const diagnostics = preflight.diagnostics.filter(
    (diagnostic) =>
      diagnostic.code === 'missing-resource' && diagnostic.resourceKind === 'font',
  );
  return Object.freeze({
    rejected: diagnostics.length > 0,
    hostCreated: false,
    diagnostics: Object.freeze(diagnostics.map((diagnostic) => Object.freeze({ ...diagnostic }))),
  });
}

function makePresence(): PresenceProvider {
  return {
    getLocalPresence: () => null,
    setLocalPresence: () => {},
    getRemotePresences: () => new Map(),
    subscribe: () => () => {},
    setLocalKey: () => {},
    setSharedKey: () => {},
    getKeyedPresences: () => new Map(),
    subscribeKeyed: () => () => {},
  };
}

function makeStateProvider(graph: SceneGraph): CanvasStateProvider {
  let viewport = { x: 0, y: 0, scale: 1 };
  return {
    getScene: () => ({ nodes: graph.getAllNodes(), rootIds: graph.getRootIds() }),
    getGraph: () => graph,
    getSelection: () => ({
      selectedIds: new Set<string>(),
      hoveredId: null,
      dropTargetFrameId: null,
    }),
    getViewport: () => viewport,
    getActiveTool: () => ({ activeTool: 'move', activeSubTool: 'move' }),
    getTheme: () => ({
      theme: 'light',
      dotColor: 0xcccccc,
      background: 0xffffff,
      primaryColor: 0x4f6ef7ff,
      selectionColor: 0x0d99ffff,
      backgroundPattern: 'plain',
      canvasColor: '#ffffff',
    }),
    getEditingPathId: () => null,
    getPages: () => [{ id: 'parity', name: 'Parity' }],
    getActivePageId: () => 'parity',
    getLocks: () => ({ isEscapeLocked: () => false, isEnterLocked: () => false }),
    addNode: () => {},
    removeNode: () => {},
    moveNode: () => {},
    reorderChildren: () => {},
    updateNode: () => {},
    updateComponent: () => {},
    updateCollectionItem: () => {},
    insertCollectionItem: () => {},
    removeCollectionItem: () => {},
    commit: async (_label, operation) => operation(),
    commitEphemeral: (operation) => operation(),
    select: () => {},
    deselect: () => {},
    toggleSelect: () => {},
    clearSelection: () => {},
    setHovered: () => {},
    setDropTargetFrame: () => {},
    setViewport: (next) => {
      viewport = { ...viewport, ...next };
    },
    setActiveTool: () => {},
    setActiveSubTool: () => {},
    setCursor: () => {},
    setActivePage: () => {},
    setCanvasBackground: () => {},
    setLock: () => {},
    clearLock: () => {},
    tryReleaseLock: () => {},
    setEditingPathId: () => {},
    createComponentFromSelection: () => {},
    createInstance: () => null,
    removeComponent: () => {},
    toggleAutoLayoutOnSelection: () => {},
    getEditingState: () => ({
      nodeId: null,
      cursorPos: 0,
      selectionStart: null,
      selectionEnd: null,
    }),
    enterEditing: () => {},
    exitEditing: () => {},
    updateEditingCursor: () => {},
    subscribe: () => () => {},
    getVariableStore: () => null,
  };
}

async function currentRenderCoreBuildId(): Promise<string> {
  const response = await fetch(renderCoreWasmUrl, { cache: 'no-store' });
  if (!response.ok) throw new Error(`Cannot read render-core wasm (${response.status})`);
  return sha256(new Uint8Array(await response.arrayBuffer()));
}

function detachedCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  if (canvas.isConnected) throw new Error('Parity canvas unexpectedly mounted');
  return canvas;
}

async function decodePng(bytes: Uint8Array): Promise<RasterImage> {
  const bitmap = await createImageBitmap(new Blob([Uint8Array.from(bytes)], { type: 'image/png' }));
  try {
    const canvas = detachedCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext('2d', { alpha: true, willReadFrequently: true });
    if (!context) throw new Error('Parity PNG decoder requires a 2D canvas');
    context.drawImage(bitmap, 0, 0);
    return {
      width: bitmap.width,
      height: bitmap.height,
      rgba: context.getImageData(0, 0, bitmap.width, bitmap.height).data,
    };
  } finally {
    bitmap.close();
  }
}

function meanAbsoluteError(left: Uint8ClampedArray, right: Uint8ClampedArray): number {
  if (left.length !== right.length) return Number.POSITIVE_INFINITY;
  let total = 0;
  for (let index = 0; index < left.length; index += 1) {
    total += Math.abs(left[index]! - right[index]!);
  }
  return left.length === 0 ? 0 : total / left.length;
}

function diagnosticsEqual(
  left: readonly SceneRasterizerDiagnostic[],
  right: readonly SceneRasterizerDiagnostic[],
): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

async function productExport(
  fixture: CandidateRendererParityFixture,
): Promise<Uint8Array> {
  const graph = decodeNativeSceneSnapshot(fixture.snapshot);
  let core: LoadedRenderCore | undefined;
  let engine: RenderCoreCanvasEngine | undefined;
  try {
    const canvas = detachedCanvas(
      Math.ceil(fixture.options.width * window.devicePixelRatio),
      Math.ceil(fixture.options.height * window.devicePixelRatio),
    );
    core = await loadRenderCore(canvas);
    const source = createFrozenSceneResourceSource(fixture.resources);
    // The product engine normally decodes images off-thread before pushing raw
    // RGBA. Parity needs a deterministic registration barrier, so this dedicated
    // product setup removes that optional fast path and synchronously registers
    // the exact encoded bytes before `settleToFull()` can export.
    const encodedFallbackCore = { ...core, registerAssetRgba: undefined };
    engine = new RenderCoreCanvasEngine(encodedFallbackCore, canvas, source);
    const container = document.createElement('div');
    Object.defineProperties(container, {
      clientWidth: { value: fixture.options.width },
      clientHeight: { value: fixture.options.height },
    });
    engine.init(container, makeStateProvider(graph), makePresence());
    if (!engine.settleToFull()) throw new Error('Product render-core did not settle');
    const channel = engine.getExportChannel();
    if (!channel) throw new Error('Product export channel is unavailable');
    const rootId = fixture.snapshot.rootIds[0];
    if (!rootId || fixture.snapshot.rootIds.length !== 1) {
      throw new Error('Parity fixtures must contain exactly one root');
    }
    const bytes = await channel.exportNode(rootId, {
      format: 'png',
      scale: fixture.options.scale,
      contentsOnly: fixture.options.contentsOnly,
    });
    if (!bytes) throw new Error('Product export returned no bytes');
    return Uint8Array.from(bytes);
  } finally {
    try {
      engine?.destroy();
    } finally {
      try {
        core?.teardown();
      } finally {
        graph.destroy();
      }
    }
  }
}

export async function runCandidateRendererParityFixture(
  fixture: CandidateRendererParityFixture,
  runOptions: CandidateRendererParityRunOptions = {},
): Promise<CandidateRendererParityResult> {
  const buildId = await currentRenderCoreBuildId();
  const isolatedScale = runOptions.isolatedScale ?? fixture.options.scale;
  const mutation = runOptions.isolatedScale === undefined
    ? null
    : Object.freeze({
        kind: 'isolated-scale' as const,
        productScale: fixture.options.scale,
        isolatedScale,
      });
  const isolated = createSceneRasterizer({
    hostFactory: createDetachedRenderCoreHost({
      identity: {
        buildId,
        rendererId: 'render-core',
        backend: 'wasm-webgl2',
        devicePixelRatio: window.devicePixelRatio,
        colorProfile: 'srgb',
      },
    }),
  });
  const isolatedResult = await isolated.rasterize({
    snapshot: fixture.snapshot,
    resources: fixture.resources,
    options: { ...fixture.options, scale: isolatedScale },
    timeoutMs: 30_000,
  });
  if (!isolatedResult.ok) {
    throw new Error(`Isolated raster failed: ${JSON.stringify(isolatedResult.errors)}`);
  }

  const productBytes = await productExport(fixture);
  const [isolatedImage, productImage] = await Promise.all([
    decodePng(isolatedResult.artifact.pngBytes),
    decodePng(productBytes),
  ]);
  const error = meanAbsoluteError(isolatedImage.rgba, productImage.rgba);
  const productDiagnostics: readonly SceneRasterizerDiagnostic[] = Object.freeze([]);
  const sameDimensions =
    isolatedImage.width === productImage.width &&
    isolatedImage.height === productImage.height &&
    isolatedResult.artifact.width === isolatedImage.width &&
    isolatedResult.artifact.height === isolatedImage.height;
  const sameDiagnostics = diagnosticsEqual(isolatedResult.diagnostics, productDiagnostics);
  const matches =
    sameDimensions &&
    sameDiagnostics &&
    error <= fixture.comparison.maxMeanAbsoluteError;
  return {
    fixtureId: fixture.id,
    matches,
    mutation,
    isolated: {
      width: isolatedImage.width,
      height: isolatedImage.height,
      diagnostics: isolatedResult.diagnostics,
    },
    product: {
      width: productImage.width,
      height: productImage.height,
      diagnostics: productDiagnostics,
    },
    meanAbsoluteError: error,
    buildId,
  };
}
