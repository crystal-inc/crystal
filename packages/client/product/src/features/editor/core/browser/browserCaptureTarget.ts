import type { WorkspacePage } from '@repo/workspace';
import { findScenePage } from '@/features/editor/core/engine/scenePage';
import { isPanelSpacePane } from '@/features/editor/core/editor-space/panelSpacePanes';
import {
  isAnchoredAt,
  type useEditorSpace,
} from '@/features/editor/core/workspace/EditorSpaceContext';
import type { CanvasSession } from '@/features/editor/core/workspace/canvasSession';
import {
  getWorkspaceEditAuthority,
  isWorkspaceEditable,
} from '@/features/editor/core/workspace/workspaceEditAuthority';

type Editor = ReturnType<typeof useEditorSpace>;

export type BrowserCaptureDestination = {
  readonly canvas: CanvasSession;
  readonly page: WorkspacePage;
};

function visibleCanvases(
  editor: Editor,
  browserViewId: string,
): CanvasSession[] {
  if (!editor || editor.getAnchor() !== editor.anchor) return [];
  const maximized = editor.layoutOwner.getSnapshot().maximizedPaneId;
  const visible = editor
    .getPanes()
    .filter(
      (pane) =>
        !pane.hidden &&
        (maximized === null || pane.id === maximized) &&
        isAnchoredAt(
          pane,
          pane.id === 'main' ? editor.mainAnchor : editor.anchor,
        ),
    );
  const getCanvas = (viewId: string | null | undefined) =>
    viewId ? editor.space.getView(viewId)?.canvasSession?.() : undefined;
  if (editor.panelSpace) {
    const panes = visible.filter((pane) => isPanelSpacePane(pane.id));
    if (!panes.some((pane) => pane.activeViewId === browserViewId)) return [];
    return panes.flatMap((pane) => getCanvas(pane.activeViewId) ?? []);
  }

  // In the original split, prefer its side canvas when both are mounted.
  const side = getCanvas(
    visible.find((pane) => pane.id === 'side')?.activeViewId,
  );
  const main =
    maximized === 'side' || visible.some((pane) => pane.id === 'main')
      ? undefined
      : getCanvas('main-canvas');
  return [side, main].filter((canvas) => canvas !== undefined);
}

export function browserCaptureDestinations(
  editor: Editor,
  browserViewId: string,
): BrowserCaptureDestination[] {
  return visibleCanvases(editor, browserViewId).flatMap((canvas) => {
    if (!canvas.binding.isCurrent() || !isWorkspaceEditable(canvas.document))
      return [];
    const graph = canvas.binding.state.scene.getState().graph;
    const page = graph && findScenePage(canvas.document, graph);
    return page ? [{ canvas, page }] : [];
  });
}

/** Canvas registration, scene attachment and edit access can change after a pane is shown. */
export function subscribeBrowserCaptureDestinations(
  editor: Editor,
  browserViewId: string,
  changed: () => void,
): () => void {
  if (!editor) return () => {};
  let releases: (() => void)[] = [];
  const releaseCanvases = () => {
    for (const release of releases) release();
  };
  const refreshCanvases = () => {
    releaseCanvases();
    releases = visibleCanvases(editor, browserViewId).flatMap((canvas) => {
      const releaseScene = canvas.binding.state.scene.subscribe(
        (next, previous) => {
          if (next.graph !== previous.graph) changed();
        },
      );
      const authority = getWorkspaceEditAuthority(canvas.document);
      return authority
        ? [releaseScene, authority.subscribe(changed)]
        : [releaseScene];
    });
    changed();
  };
  const releaseSpace = editor.space.subscribe(refreshCanvases);
  refreshCanvases();
  return () => {
    releaseSpace();
    releaseCanvases();
  };
}
