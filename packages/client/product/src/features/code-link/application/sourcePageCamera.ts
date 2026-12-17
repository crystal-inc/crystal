import {
  boundsFromPoints,
  getIntersectionArea,
  getNodeRotatedVisualBounds,
  getNodeWorldCorners,
  MIN_ZOOM,
  screenToWorld,
  type Bounds,
  type ViewportState,
} from '@repo/engine/geometry';
import type { CanvasStateBinding } from '@/features/editor/core/engine/canvasStateBinding';
import { getCanvasVisibleRect } from '@/features/editor/core/stores/canvasViewportSize';
import {
  decodeLayerLocation,
  pageSourceProject,
  readLayerLocation,
} from './sourceLocations';
import { sourceScreenNodeId } from './sourceScreenNodeId';

function sourceScreenViewport(bounds: Bounds, visible: Bounds): ViewportState {
  // Read a web screen from its top. A long scrolling page still has the same readable width.
  const scale = Math.max(
    MIN_ZOOM,
    Math.min(1, (visible.width * 0.9) / bounds.width),
  );
  return {
    scale,
    x:
      visible.x + (visible.width - bounds.width * scale) / 2 - bounds.x * scale,
    y: visible.y + Math.min(32, visible.height * 0.05) - bounds.y * scale,
  };
}

function frameSourcePage(
  binding: CanvasStateBinding,
  pageId: string,
  onlyIfOutside: boolean,
  stillHere?: () => boolean,
): () => void {
  const { document: doc, signal, state } = binding;
  if (!binding.isCurrent()) return () => {};
  const project = pageSourceProject(doc, pageId);
  if (!project) return () => {};
  const { projectId, origin } = project;
  // Attaching a page's scene and measuring the visible canvas run independently of tab selection.
  let release: (() => void)[] = [];
  function stop() {
    for (const unsubscribe of release) unsubscribe();
    release = [];
    signal.removeEventListener('abort', stop);
  }
  function apply(): boolean {
    if (
      !binding.isCurrent() ||
      signal.aborted ||
      stillHere?.() === false ||
      state.page.getState().activePageId !== pageId
    ) {
      stop();
      return true;
    }
    const page = doc.getPage(pageId);
    if (!page) {
      stop();
      return true;
    }
    const graph = state.scene.getState().graph;
    const visible = getCanvasVisibleRect(state.viewportSize);
    if (
      !graph ||
      !page.isSceneGraphLoaded ||
      graph !== page.sceneGraph ||
      visible.width <= 0 ||
      visible.height <= 0
    )
      return false;

    stop();
    const roots = graph.getRootIds();
    let frameId = sourceScreenNodeId(pageId, 0);
    if (!roots.includes(frameId)) {
      // Older producers can identify the viewport by its link to the whole source file.
      const linked = roots.filter((id) => {
        if (graph.getNode(id)?.type !== 'frame') return false;
        const link = decodeLayerLocation(readLayerLocation(doc, id));
        return (
          link?.start === 0 &&
          link.projectId === projectId &&
          link.origin === origin
        );
      });
      if (linked.length !== 1) return true;
      frameId = linked[0]!;
    }
    const frame = graph.getNode(frameId);
    if (
      frame?.type !== 'frame' ||
      !frame.components.appearance.visible ||
      frame.components.appearance.opacity <= 0
    )
      return true;
    const corners = getNodeWorldCorners(graph, frameId);
    if (!corners) return true;
    const bounds = boundsFromPoints(corners);
    if (!(bounds.width > 0 && bounds.height > 0)) return true;
    const camera = state.viewport.getState();
    if (onlyIfOutside) {
      const visibleWorld = {
        ...screenToWorld(visible.x, visible.y, camera),
        width: visible.width / camera.scale,
        height: visible.height / camera.scale,
      };
      const onScreen = roots.some((id) => {
        const appearance = graph.getNode(id)?.components.appearance;
        if (!appearance?.visible || appearance.opacity <= 0) return false;
        const painted =
          id === frameId ? bounds : getNodeRotatedVisualBounds(graph, id);
        return getIntersectionArea(painted, visibleWorld) > 0;
      });
      if (onScreen) return true;
    }
    camera.setViewport(sourceScreenViewport(bounds, visible));
    return true;
  }
  if (!apply()) {
    release = [
      state.scene.subscribe(apply),
      state.viewportSize.subscribe(apply),
      state.page.subscribe(apply),
      // A user who moves the camera while a view is attaching owns that newer intent.
      state.viewport.subscribe(stop),
    ];
    signal.addEventListener('abort', stop, { once: true });
  }
  return stop;
}

/** Explicitly opening a source screen also reveals it, including when it is already the active tab. */
export function revealSourcePage(
  binding: CanvasStateBinding,
  pageId: string,
  stillHere?: () => boolean,
) {
  return frameSourcePage(binding, pageId, false, stillHere);
}

/** Repair an inherited or restored camera only on page entry. Panning an open page stays user-owned. */
export function observeSourcePageCamera(binding: CanvasStateBinding) {
  let cancel = () => {};
  function entered(pageId: string | null) {
    cancel();
    if (pageId) cancel = frameSourcePage(binding, pageId, true);
  }
  entered(binding.state.page.getState().activePageId);
  const unsubscribe = binding.state.page.subscribe((next, previous) => {
    if (next.activePageId !== previous.activePageId) entered(next.activePageId);
  });
  return () => {
    cancel();
    unsubscribe();
  };
}
