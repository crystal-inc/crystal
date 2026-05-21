import type { PreviewPayload } from '@repo/ai/bridge';
import type { PresenceProvider } from '@repo/renderer';
import type { SceneGraph, LocalScene } from '@repo/engine/scene';
import { DraftScene } from './DraftScene';
import { applyOpToDraft } from './interpreter/applyOpToDraft';

export interface InstallPreviewConsumerOptions {
  presence: PresenceProvider;
  sceneGraph: SceneGraph;
  localScene: LocalScene;
  signal: AbortSignal;
}

export function installPreviewConsumer(opts: InstallPreviewConsumerOptions): void {
  const draft = new DraftScene();

  // Bridge payloads → ghost ops in LocalScene
  const offKeyed = opts.presence.subscribeKeyed('ai/preview/*', (_userId, _key, payload) => {
    opts.localScene.clear();
    draft.clear();
    if (payload == null) return;
    const parsed = payload as PreviewPayload;
    if (!Array.isArray(parsed.ops)) return;
    for (const op of parsed.ops) {
      try {
        applyOpToDraft(op, draft, opts.localScene, opts.sceneGraph);
      } catch (e) {
        console.warn('[ai-preview] interpreter skipped op', op.kind, e);
      }
    }
  });

  // Real-node cleanup cascade
  const offStructure = opts.sceneGraph.subscribeStructure(({ removed }) => {
    for (const id of removed) opts.localScene.handleRealNodeRemoved(id);
  });

  // Teardown
  opts.signal.addEventListener('abort', () => {
    offKeyed();
    offStructure();
    opts.localScene.clear();
    draft.clear();
  }, { once: true });
}
