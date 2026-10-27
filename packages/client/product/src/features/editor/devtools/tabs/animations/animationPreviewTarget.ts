import type { CanvasSession } from '@/features/editor/core/workspace/canvasSession';
import { mainCanvasSession } from '@/features/editor/core/workspace/currentMainCanvasSession';
import { sceneSelectionNodeIds } from '@/features/editor/core/selection/sceneSelection';

export interface AnimationPreviewTarget {
  readonly session: CanvasSession;
  readonly pageId: string;
  readonly frameId: string;
  readonly name: string;
}

/** Devtools live outside editor providers; borrow the focused view's published capability. */
function focusedSession(): CanvasSession | null {
  const owner = mainCanvasSession.read();
  if (!owner) return null;
  const viewId = owner.space.getFocusedViewId();
  const session =
    viewId === null
      ? owner.session
      : owner.space.getView(viewId)?.canvasSession?.();
  return session && session.binding.isCurrent() ? session : null;
}

export function readAnimationPreviewTarget(): AnimationPreviewTarget | null {
  const session = focusedSession();
  const graph = session?.binding.state.scene.getState().graph;
  if (!session || !graph) return null;
  const ids = [
    ...sceneSelectionNodeIds(
      session.binding.state.selection.getState().selection,
    ),
  ];
  if (ids.length !== 1) return null;
  const node = graph.getNode(ids[0]!);
  if (!node) return null;
  const frame = [node, ...graph.getAncestors(node.id)].find(
    (item) => item.type === 'frame',
  );
  return frame
    ? {
        session,
        pageId: session.binding.getPage().id,
        frameId: frame.id,
        name: frame.name,
      }
    : null;
}

export function animationPreviewTargetKey(): string {
  const target = readAnimationPreviewTarget();
  return target
    ? JSON.stringify([
        target.session.document.id,
        target.session.descriptor.viewId,
        target.pageId,
        target.frameId,
        target.name,
      ])
    : '';
}

/** Subscriptions exist only while the devtools tab or its one preview owns them. */
export function subscribeAnimationPreviewTarget(
  listener: () => void,
): () => void {
  let boundSession: CanvasSession | null = null;
  let releaseView = () => {};
  let releaseSpace = () => {};
  const bindView = () => {
    const session = focusedSession();
    if (session === boundSession) {
      listener();
      return;
    }
    releaseView();
    boundSession = session;
    if (!session) {
      releaseView = () => {};
      listener();
      return;
    }
    const scene = session.binding.state.scene;
    let offGraph = () => {};
    const bindGraph = () => {
      offGraph();
      offGraph = scene.getState().graph?.subscribeAll(listener) ?? (() => {});
    };
    const offSelection = session.binding.state.selection.subscribe(listener);
    // Keep the store subscription stable while it dispatches. Re-adding it
    // during a notification makes Zustand visit it again indefinitely.
    const offScene = scene.subscribe((next, previous) => {
      if (next.graph !== previous.graph) bindGraph();
      listener();
    });
    bindGraph();
    session.signal.addEventListener('abort', bindView, { once: true });
    releaseView = () => {
      offSelection();
      offScene();
      offGraph();
      session.signal.removeEventListener('abort', bindView);
      boundSession = null;
    };
    listener();
  };
  const bindOwner = () => {
    releaseSpace();
    releaseSpace =
      mainCanvasSession.read()?.space.subscribe(bindView) ?? (() => {});
    bindView();
  };
  const offOwner = mainCanvasSession.subscribe(bindOwner);
  bindOwner();
  return () => {
    offOwner();
    releaseSpace();
    releaseView();
  };
}
