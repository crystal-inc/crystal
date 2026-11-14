import { useCallback } from 'react';
import { captureScenePresentation } from './scene-presentation/captureScenePresentation';
import { getClientHost } from '@/platform';
import { useCanvasSession } from '@/features/editor/core/workspace/CanvasSessionContext';
import { subscribeWorkspaceCanonicalActivity } from '@/features/editor/core/workspace/workspaceCanonicalActivity';
import { useOptionalAgentSessionService } from '../context/AgentSessionContext';
import { createAgentCanvasTints } from './agentCanvasAnimations';
import { mountAgentCanvasPresentation } from './agentCanvasPresentation';
import { canvasNodeImageSources } from './image-reveal/agentImageReveal';
import {
  readAgentCanvasGeometry,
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
        getGeometry: (id) => readAgentCanvasGeometry(session, id),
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
        captureChanges: (isGrowing) =>
          captureScenePresentation(session, isGrowing),
        getAncestorIds: (id) =>
          session.binding.state.scene
            .getState()
            .graph?.getAncestors(id)
            .map((node) => node.id) ?? [],
        setReveals: (reveals) => session.getEngine()?.sceneReveal?.set(reveals),
        getPageId: () =>
          session.binding.state.scene.getState().graph
            ? session.binding.getPage().id
            : '',
        getFrameIds: (ids) => readAgentCanvasFrameIds(session, ids),
        getRootIds: () => readAgentCanvasRootIds(session),
        getWorkingIndicator: (id) =>
          session.getEngine()?.containerLabels?.readWorkingIndicator(id) ?? null,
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
        subscribeGeometry(listener) {
          let offGraph: (() => void) | undefined;
          let offLocal: (() => void) | undefined;
          const bind = () => {
            offGraph?.();
            offLocal?.();
            offGraph = session.binding.state.scene
              .getState()
              .graph?.subscribeAll(() => listener());
            offLocal = session.getLocalScene()?.subscribe(() => listener());
            listener();
          };
          const offRenderer = session.subscribeRenderer(bind);
          const offScene = session.binding.state.scene.subscribe(bind);
          bind();
          return () => {
            offGraph?.();
            offLocal?.();
            offRenderer();
            offScene();
          };
        },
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
