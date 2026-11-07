import { useSyncExternalStore } from 'react';
import {
  panelSpaceContentRect,
  panelSpaceRects,
} from '../editor-space/panelSpacePanes';
import {
  canvasChromeInsets,
  mainPaneInsets,
  workSurfacePanes,
  type PaneInsets,
  type SidePanePresentation,
  type WorkSurfacePanes,
} from '../editor-space/workSurfacePanes';
import { useEditorSpace, type WorkArea } from './EditorSpaceContext';
import type { EditorPaneLayout } from '../editor-space/editorPaneLayout';
import type { SplitSide } from '../editor-tabs/editorTabs';

/** What the panes are placed by: the editor space's split state. */
export interface EditorPaneState {
  readonly layout: EditorPaneLayout;
  readonly sidePaneShown: boolean;
  readonly mainSide: SplitSide;
}

/**
 * The panes the editor space shows in a `width × height` work area, and how
 * its side pane is presented. The one reading of the split state that every
 * pane, tray and chrome box is placed by.
 */
export function editorWorkSurfacePanes(
  state: EditorPaneState,
  width: number,
  height: number,
  inset: number,
): { side: SidePanePresentation; panes: WorkSurfacePanes } {
  const side: SidePanePresentation = !state.sidePaneShown
    ? 'none'
    : state.layout.maximizedPaneId === 'side'
      ? 'maximized'
      : 'split';
  return {
    side,
    panes: workSurfacePanes(
      width,
      height,
      state.layout,
      side,
      inset,
      state.mainSide,
    ),
  };
}

export interface WorkSurfaceLayout {
  /** The measured work area, in window coordinates. */
  readonly workArea: WorkArea;
  readonly panes: WorkSurfacePanes;
  /** The box canvas chrome floats in, as insets from the work area. */
  readonly chrome: PaneInsets;
  /** Main pane's own box, as insets from the work area. */
  readonly main: PaneInsets;
  readonly side: SidePanePresentation;
  readonly panelCanvas: boolean;
}

const noSubscription = () => () => {};
const noFocus = () => null;

type EditorSpace = ReturnType<typeof useEditorSpace>;

function mountedCanvas(editor: EditorSpace, viewId: string | null) {
  const session = viewId
    ? editor?.space.getView(viewId)?.canvasSession?.()
    : undefined;
  return session?.binding.isCurrent() ? session : null;
}

function panelCanvasViewId(editor: EditorSpace): string | null {
  if (!editor?.panelSpace) return null;
  const active = editor.panelSpace.map(
    (pane) =>
      pane.tabs.find(
        (tab) => tab.adapter.descriptor.viewId === pane.activeViewId,
      )?.adapter.descriptor,
  );
  const focusedId = editor.space.getFocusedViewId();
  const focused = active.find((view) => view?.viewId === focusedId);
  if (focused?.resource.kind === 'browser') return null;
  const canvas = focused?.resource.kind === 'canvas' ? focused : undefined;
  if (canvas && mountedCanvas(editor, canvas.viewId)) return canvas.viewId;
  // A picker and a Canvas waiting for its document do not take over the
  // visible chrome while another Canvas is already mounted in this Space.
  return (
    active.find(
      (view) =>
        view?.resource.kind === 'canvas' && mountedCanvas(editor, view.viewId),
    )?.viewId ??
    canvas?.viewId ??
    active.find((view) => view?.resource.kind === 'canvas')?.viewId ??
    null
  );
}

export function panelCanvasChromeSession(editor: EditorSpace) {
  return mountedCanvas(editor, panelCanvasViewId(editor));
}

/**
 * The editor's pane layout, read from the editor space: how the side pane is
 * shown, and the one geometry every pane, tray, shadow, camera and chrome box
 * is placed by. `null` until the work area has been measured. `inset` is the
 * shell's pane margin, passed in so this core hook stays free of shell metrics.
 */
export function useWorkSurfaceLayout(inset: number): WorkSurfaceLayout | null {
  const editor = useEditorSpace();
  const panelViewId = useSyncExternalStore(
    editor?.space.subscribe ?? noSubscription,
    editor ? () => panelCanvasViewId(editor) : noFocus,
  );
  if (!editor) return null;
  const { workArea } = editor;
  if (workArea.width <= 0 || workArea.height <= 0) return null;
  const { side, panes } = editorWorkSurfacePanes(
    editor,
    workArea.width,
    workArea.height,
    inset,
  );
  const panels = editor.panelSpace ?? [];
  const panelIndex = panels.findIndex(
    (pane) => panelViewId !== null && pane.activeViewId === panelViewId,
  );
  const panelCanvas = panelIndex !== -1;
  const rect = panelCanvas
    ? panelSpaceContentRect(
        panelSpaceRects(
          Math.max(0, workArea.width - inset * 2),
          Math.max(0, workArea.height - inset * 2),
          panels.length,
          inset,
          editor.panelSpaceSplit,
        )[panelIndex]!,
        inset,
      )
    : null;
  return {
    workArea,
    panes,
    side,
    panelCanvas,
    chrome: rect
      ? {
          top: rect.top,
          left: rect.left,
          right: Math.max(0, workArea.width - rect.left - rect.width),
          bottom: Math.max(0, workArea.height - rect.top - rect.height),
        }
      : canvasChromeInsets(
          workArea.width,
          workArea.height,
          panes,
          !!editor.side?.adapter.canvasSession,
          editor.mainContent?.adapter.descriptor.resource.kind !== 'browser',
        ),
    main: mainPaneInsets(workArea.width, workArea.height, panes),
  };
}
