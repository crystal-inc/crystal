// apps/web/src/features/ai-preview/installPreviewConsumer.ts
import type { PreviewPayload } from '@repo/ai/bridge';
import type { PresenceProvider } from '@repo/renderer';
import type { SceneGraph } from '@repo/engine';
import { DraftScene } from './DraftScene';
import { GhostContainer, type GhostRendererBridge } from './render/GhostContainer';
import { applyOpToDraft } from './interpreter';

export interface SelectionHandlerHook {
  setHitTestExclusion(fn: (() => ReadonlySet<string>) | null): void;
}

export interface RendererHook extends GhostRendererBridge {
  getPageContainer(pageId: string): import('pixi.js').Container | undefined;
}

export interface InstallPreviewConsumerOptions {
  presence: PresenceProvider;
  renderer: RendererHook;
  selectionHandler: SelectionHandlerHook;
  sceneGraph: SceneGraph;
  pageId: string;        // attach ghost container under this page's Pixi container
  signal: AbortSignal;
}

export function installPreviewConsumer(opts: InstallPreviewConsumerOptions): void {
  const pageContainer = opts.renderer.getPageContainer(opts.pageId);
  if (!pageContainer) {
    console.warn('[ai-preview] page container not found for pageId=', opts.pageId);
    return;
  }
  const draft = new DraftScene();
  const ghost = new GhostContainer(draft, pageContainer, opts.renderer, (id) => opts.sceneGraph.getNode(id));

  // Subscribe to preview payloads (local writes from bridge.preview.set).
  const offKeyed = opts.presence.subscribeKeyed('ai/preview/*', (_userId, _key, payload) => {
    draft.clear();
    if (payload == null) return;
    const parsed = payload as PreviewPayload;
    if (!parsed.ops) return;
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
