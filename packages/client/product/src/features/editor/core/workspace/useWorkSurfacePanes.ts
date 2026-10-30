import {
  canvasChromeInsets,
  mainPaneInsets,
  splitDropPreviewPanes,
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
  /** A view dragged over an unsplit work area: the side it would open on. */
  readonly splitDropPreview: SplitSide | null;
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
  if (state.splitDropPreview)
    return {
      side: 'split',
      panes: splitDropPreviewPanes(
        width,
        height,
        state.layout,
        inset,
        state.splitDropPreview,
      ),
    };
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
}

/**
 * The editor's pane layout, read from the editor space: how the side pane is
 * shown, and the one geometry every pane, tray, shadow, camera and chrome box
 * is placed by. `null` until the work area has been measured. `inset` is the
 * shell's pane margin, passed in so this core hook stays free of shell metrics.
 */
export function useWorkSurfaceLayout(inset: number): WorkSurfaceLayout | null {
  const editor = useEditorSpace();
  if (!editor) return null;
  const { workArea } = editor;
  if (workArea.width <= 0 || workArea.height <= 0) return null;
  const { side, panes } = editorWorkSurfacePanes(
    editor,
    workArea.width,
    workArea.height,
    inset,
  );
  return {
    workArea,
    panes,
    side,
    chrome: canvasChromeInsets(
      workArea.width,
      workArea.height,
      panes,
      !!editor.side?.adapter.canvasSession,
      editor.mainContent?.adapter.descriptor.resource.kind !== 'browser',
    ),
    main: mainPaneInsets(workArea.width, workArea.height, panes),
  };
}
