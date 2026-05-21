// apps/web/src/features/ai-preview/installPreviewConsumer.ts
import type { PreviewPayload } from '@repo/ai/bridge';
import type { PresenceProvider } from '@repo/renderer';
import type { SceneGraph } from '@repo/engine';
import { DraftScene } from './DraftScene';
import { GhostContainer, type GhostRendererBridge } from './render/GhostContainer';
import { type ResolveVariableFn } from './render/groupCOverlay';
import { applyOpToDraft } from './interpreter';

export interface SelectionHandlerHook {
  setHitTestExclusion(fn: (() => ReadonlySet<string>) | null): void;
}

export interface RendererHook {
  getPageContainer(pageId: string): import('pixi.js').Container | undefined;
  /** Renderer's own current page container — used as a fallback when the
   *  consumer's `pageId` doesn't match the renderer's internal page-group key
   *  (e.g. before any workspace page id is propagated through engine context,
   *  the renderer falls back to `'__default__'`). */
  getActivePageContainer?(): import('pixi.js').Container | undefined;
  getShape(id: string): { container: import('pixi.js').Container } | undefined;
  getPixiApp(): import('pixi.js').Application | null;
  /** Force the host engine to re-render. Ghost-layer mutations don't trigger
   *  the engine's dirty pipeline, so the consumer needs to drive this
   *  explicitly after each preview update. */
  requestRender?(): void;
}

export interface InstallPreviewConsumerOptions {
  presence: PresenceProvider;
  renderer: RendererHook;
  selectionHandler: SelectionHandlerHook;
  sceneGraph: SceneGraph;
  pageId: string;        // attach ghost container under this page's Pixi container
  signal: AbortSignal;
  /**
   * Optional resolver for variable bindings.  When provided, variable-binding
   * overrides are resolved to their concrete values (e.g. RGBA color) and
   * written into the cloned node before the ghost shape is rendered.
   */
  resolveVariable?: ResolveVariableFn;
}

export function installPreviewConsumer(opts: InstallPreviewConsumerOptions): void {
  const pageContainer =
    opts.renderer.getPageContainer(opts.pageId) ?? opts.renderer.getActivePageContainer?.();
  if (!pageContainer) {
    console.warn('[ai-preview] no page container available (pageId=', opts.pageId, ')');
    return;
  }
  const draft = new DraftScene();
  const bridge: GhostRendererBridge = {
    getShape: (id) => opts.renderer.getShape(id),
    getPixiApp: () => opts.renderer.getPixiApp(),
    subscribeNode: (id, cb) => opts.sceneGraph.subscribeNode(id, cb),
    requestRender: () => opts.renderer.requestRender?.(),
  };
  const ghost = new GhostContainer(draft, pageContainer, bridge, (id) => opts.sceneGraph.getNode(id), opts.resolveVariable);

  // Subscribe to preview payloads (local writes from bridge.preview.set).
  const offKeyed = opts.presence.subscribeKeyed('ai/preview/*', (_userId, _key, payload) => {
    draft.clear();
    if (payload == null) return;
    const parsed = payload as PreviewPayload;
    if (!Array.isArray(parsed.ops)) return;
    for (const op of parsed.ops) {
      try { applyOpToDraft(op, draft, opts.sceneGraph); }
      catch (e) { console.warn('[ai-preview] interpreter skipped op', op.kind, e); }
    }
  });

  // Cascade cleanup when real nodes vanish from main scene.
  const offStructure = opts.sceneGraph.subscribeStructure(({ removed }) => {
    for (const id of removed) draft.handleRealNodeRemoved(id);
  });

  // Hit-test exclusion: ghosts never receive pointer events.
  opts.selectionHandler.setHitTestExclusion(() => draft.ghostIds());

  // Teardown.
  opts.signal.addEventListener('abort', () => {
    offKeyed();
    offStructure();
    opts.selectionHandler.setHitTestExclusion(null);
    ghost.destroy();
    draft.clear();
  }, { once: true });
}
