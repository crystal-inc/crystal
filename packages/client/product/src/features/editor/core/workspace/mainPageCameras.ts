import type { ViewportState } from '@repo/engine/geometry';
import type { WorkspaceDoc } from '@repo/workspace';
import type { CanvasViewStatePorts } from '../engine/canvasStateBinding';
import { getCanvasVisibleRect } from '../stores/canvasViewportSize';
import {
  showPageCamera,
  type PageFraming,
} from '../operations/viewport/frameOpeningView';

const cameraOf = ({ x, y, scale }: ViewportState): ViewportState => ({
  x,
  y,
  scale,
});

/**
 * Main's camera per page. Leaving a page keeps where it was; showing a page
 * goes back there, or opens framed on its content (`showPageCamera`). One rule
 * for every way a page is shown: its tab, the pages list, a navigation to a node on it.
 * `framingOf` gives the camera a page wants for itself; nothing else sets one here.
 */
export function followPageCameras(
  document: Pick<WorkspaceDoc, 'getPage' | 'getUserPages'>,
  ports: Pick<CanvasViewStatePorts, 'page' | 'viewport' | 'viewportSize'>,
  saved: Readonly<Record<string, ViewportState>> = {},
  framingOf?: (pageId: string) => PageFraming,
) {
  const cameras = new Map(
    Object.entries(saved).map(([pageId, camera]) => [pageId, cameraOf(camera)]),
  );
  let releaseFrame = () => {};
  /** Show `pageId` through its remembered camera, or its opening view. */
  const show = (pageId: string) => {
    releaseFrame();
    const page = document.getPage(pageId);
    releaseFrame = showPageCamera(
      ports,
      cameras.get(pageId),
      () => page?.sceneGraph ?? null,
      framingOf?.(pageId),
    );
  };
  const releasePage = ports.page.subscribe((next, previous) => {
    if (next.activePageId === previous.activePageId) return;
    // Before the canvas is measured no camera has been shown to keep.
    const visible = getCanvasVisibleRect(ports.viewportSize);
    if (previous.activePageId && visible.width > 0 && visible.height > 0)
      cameras.set(previous.activePageId, cameraOf(ports.viewport.getState()));
    if (next.activePageId) show(next.activePageId);
  });
  return {
    show,
    /** Every other page's last camera, for the pages the document still has. */
    capture(): Record<string, ViewportState> {
      const shown = ports.page.getState().activePageId;
      const pages = document.getUserPages().map((page) => page.id);
      return Object.fromEntries(
        pages.flatMap((pageId) => {
          const camera = cameras.get(pageId);
          return pageId !== shown && camera ? [[pageId, camera]] : [];
        }),
      );
    },
    release() {
      releaseFrame();
      releasePage();
    },
  };
}
