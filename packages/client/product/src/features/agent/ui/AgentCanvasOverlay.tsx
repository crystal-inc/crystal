import { useCallback } from 'react';
import { captureScenePresentation } from './scene-presentation/captureScenePresentation';
import { getClientHost } from '@/platform';
import { useCanvasSession } from '@/features/editor/core/workspace/CanvasSessionContext';
import { subscribeWorkspaceCanonicalActivity } from '@/features/editor/core/workspace/workspaceCanonicalActivity';
import { useOptionalAgentSessionService } from '../context/AgentSessionContext';
import { createAgentCanvasTints } from './agentCanvasAnimations';
import { mountAgentCanvasPresentation } from './agentCanvasPresentation';
import { canvasNodeImageSources } from './image-reveal/agentImageReveal';
import { attachedCanvasScene } from '@/features/editor/core/workspace/attachedCanvasScene';
import {
  createAgentCanvasGeometrySource,
  readAgentCanvasFrameIds,
  readAgentCanvasRootIds,
  captureAgentCanvasGeometry,
} from './agentCanvasGeometry';
import './AgentCanvasOverlay.css';

/**
 * A view borrows document activity; ref cleanup owns only this view's presentation.
 * TODO: When the shared shader pipeline is introduced, evaluate moving these
 * canvas effects to its animation backend. Keep activity lifecycle and placement
 * independent of the playback backend so that migration stays local.
 */
export function AgentCanvasOverlay() {
  const session = useCanvasSession();
  const service = useOptionalAgentSessionService();
  const attach = useCallback(
    (element: HTMLDivElement | null) => {
      if (!element || !service) return;
      const lease = service.canvas.acquire(session.document);
      const tints = createAgentCanvasTints(element);
      const geometry = createAgentCanvasGeometrySource(session);
      const release = mountAgentCanvasPresentation(element, {
        getAnimationPort: () => session.getEngine()?.canvasAnimations,
        subscribeRenderer: (listener) => session.subscribeRenderer(listener),
        getTints: tints.read,
        subscribeTints: tints.subscribe,
        documentVisibility:
          getClientHost().renderer.kind === 'native'
            ? 'native-window'
            : 'browser',
        store: lease.store,
        getGeometry: geometry.read,
        captureGeometry: () => captureAgentCanvasGeometry(session),
        imageAssets: {
          captureSources() {
            const nodes = session.binding.state.scene
              .getState()
              .graph?.getAllNodes();
            return (id) => canvasNodeImageSources(nodes?.get(id));
          },
          readSources: (id) =>
            canvasNodeImageSources(
              session.binding.state.scene.getState().graph?.getNode(id),
            ),
          waitUntilReady: (src) =>
            session.getEngine()?.waitForImageAsset?.(src) ?? null,
        },
        captureChanges: (isGrowing, oldGeometry) =>
          captureScenePresentation(
            session,
            isGrowing,
            oldGeometry,
            geometry.read,
          ),
        getAncestorIds: (id) =>
          session.binding.state.scene
            .getState()
            .graph?.getAncestors(id)
            .map((node) => node.id) ?? [],
        setReveals: (reveals) => session.getEngine()?.sceneReveal?.set(reveals),
        supportsFrameGrowth: () =>
          session.getEngine()?.sceneReveal?.supportsFrameGrowth === true,
        getPageId: () => attachedCanvasScene(session)?.page.id ?? '',
        getFrameIds: (ids) => readAgentCanvasFrameIds(session, ids),
        getRootIds: () => readAgentCanvasRootIds(session),
        getWorkingIndicator: (id) =>
          session.getEngine()?.containerLabels?.readWorkingIndicator(id) ??
          null,
        setWorkingFrames: (ids) =>
          session.getEngine()?.containerLabels?.setWorkingFrames(ids),
        subscribeFrameLabels(listener) {
          let off = () => {};
          const bind = () => {
            off();
            off =
              session.getEngine()?.containerLabels?.subscribe(listener) ??
              (() => {});
            listener();
          };
          const offRenderer = session.subscribeRenderer(bind);
          bind();
          return () => {
            offRenderer();
            off();
          };
        },
        subscribeCanonical: (listener) =>
          subscribeWorkspaceCanonicalActivity(session.document, listener),
        subscribeGeometry: geometry.subscribeInvalidation,
      });
      let disposed = false;
      const dispose = () => {
        if (disposed) return;
        disposed = true;
        release();
        lease.release();
      };
      session.signal.addEventListener('abort', dispose, { once: true });
      return () => {
        session.signal.removeEventListener('abort', dispose);
        dispose();
      };
    },
    [session, service],
  );
  if (!service) return null;
  return (
    <div ref={attach} className='agent-canvas-overlay' aria-hidden='true' />
  );
}
