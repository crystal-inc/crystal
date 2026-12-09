import {
  LOCAL_AGENT_EDITOR_TIMEOUTS,
  type LocalAgentEditorWorkObserver,
} from '@repo/api-contracts/local-ai/helper';
import {
  createSceneRasterizer,
  type SceneRasterizerHostFactoryV1,
  type SceneRasterizerV1,
} from '@repo/renderer';
import type { DetachedPngComposer } from '@repo/renderer/render-core/browserCandidateRuntime';
import {
  getActiveTextLayoutMetricsProvider,
  type TextLayoutMetricsProvider,
} from '@repo/renderer/text-metrics';
import { getClientHost } from '@/platform';
import { LocalAgentEditorRequestError } from '@/platform/localAgentEditorRequestError';
import type { CanvasSession } from '@/features/editor/core/workspace/canvasSession';
import type {
  DetachedRenderEditorAccess,
  DetachedRenderJob,
  DetachedRenderResult,
  RenderDetachedOffThread,
} from './detachedRenderJob';
import { runDetachedRenderJob } from './runDetachedRenderJob';
import { editorFontResourceSource } from './scene/editorFonts';
import {
  collectUsedSceneFonts,
  residentSceneFonts,
  type FontResourceSource,
} from './scene/sceneFonts';

export interface DetachedRenderDeps {
  /** The canvas's canonical text metrics; `null` until the canvas is ready. */
  readonly provider: TextLayoutMetricsProvider | null;
  /** The editor thread's own rasterizer, for when no host worker answers. */
  readonly rasterizer: SceneRasterizerV1;
  readonly liveCanvas?: CanvasSession;
  readonly pngComposer?: DetachedPngComposer;
  /** The host's worker, when it renders away from the editor's interaction thread. */
  readonly renderOffThread?: RenderDetachedOffThread;
  /** The open document's image bytes by key; `undefined` when it cannot load one. */
  images(key: string): Promise<Uint8Array | undefined>;
  readonly fonts: FontResourceSource;
  readonly signal?: AbortSignal;
  readonly observer?: LocalAgentEditorWorkObserver;
}

/**
 * Render one job away from the canvas. A host worker renders it when the host has one; when
 * it cannot (no worker, or it reports the renderer unavailable), the same job runs here, on a
 * rasterizer of the editor's own. Either way only the document's resource bytes are lent.
 */
export async function renderDetached<J extends DetachedRenderJob>(
  job: J,
  deps: DetachedRenderDeps,
): Promise<DetachedRenderResult<J>> {
  if (deps.renderOffThread) {
    const signal =
      deps.signal ?? AbortSignal.timeout(LOCAL_AGENT_EDITOR_TIMEOUTS.renderMs);
    const editor: DetachedRenderEditorAccess = {
      images: deps.images,
      residentFonts: (tuples) => residentSceneFonts(tuples, deps.fonts),
    };
    const result = await deps
      .renderOffThread(job, editor, signal, deps.observer)
      .catch((error: unknown) => {
        signal.throwIfAborted();
        if (error instanceof LocalAgentEditorRequestError) throw error;
        console.warn(
          '[detached-render] off-thread render failed; rendering here',
          error,
        );
        return null;
      });
    signal.throwIfAborted();
    // Without the worker the job renders here, as it does on a host without one.
    if (
      result?.op === job.op &&
      (result.ok || result.reason !== 'renderer-unavailable')
    )
      return result as DetachedRenderResult<J>;
  }
  if (!deps.provider)
    throw new LocalAgentEditorRequestError('unavailable', 'canvas not ready');
  return runDetachedRenderJob(job, {
    ...deps,
    loadFonts: (usages) =>
      collectUsedSceneFonts(usages, deps.fonts, deps.signal),
  });
}

const rasterizers = new WeakMap<
  SceneRasterizerHostFactoryV1,
  SceneRasterizerV1
>();

/**
 * How this editor renders away from the canvas: the host's worker, if it has one, and a
 * rasterizer over the host's detached renderer for the editor's thread. The one place a
 * detached render reads the host; a host that gains a worker changes only what it installs.
 */
export function editorDetachedRender(): Pick<
  DetachedRenderDeps,
  'renderOffThread' | 'rasterizer'
> {
  const host = getClientHost();
  const factory = host.detachedRenderer;
  let rasterizer = rasterizers.get(factory);
  if (!rasterizer) {
    rasterizer = createSceneRasterizer(factory);
    rasterizers.set(factory, rasterizer);
  }
  return {
    rasterizer,
    ...(host.renderDetached ? { renderOffThread: host.renderDetached } : {}),
  };
}

/** The editor's dependencies for rendering a job of `images`' document. */
export function detachedRenderDeps(options: {
  images(key: string): Promise<Uint8Array | undefined>;
  readonly signal?: AbortSignal;
  readonly observer?: LocalAgentEditorWorkObserver;
  readonly liveCanvas?: CanvasSession;
}): DetachedRenderDeps {
  return {
    get provider() {
      return getActiveTextLayoutMetricsProvider();
    },
    fonts: editorFontResourceSource,
    ...editorDetachedRender(),
    ...options,
  };
}

/** Keep the host's worker warm while the editor expects to render away from the canvas. */
export function retainDetachedRender(): () => void {
  return getClientHost().retainDetachedRender?.() ?? (() => {});
}
