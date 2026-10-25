import {
  canvasChromeInsets,
  mainPaneInsets,
  workSurfacePanes,
  type PaneInsets,
  type SidePanePresentation,
  type WorkSurfacePanes,
} from '../editor-space/workSurfacePanes';
import { useEditorSpace, type WorkArea } from './EditorSpaceContext';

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
  const { workArea, layout } = editor;
  if (workArea.width <= 0 || workArea.height <= 0) return null;
  const side: SidePanePresentation = !editor.sidePaneShown
    ? 'none'
    : layout.maximizedPaneId === 'side'
      ? 'maximized'
      : 'split';
  const panes = workSurfacePanes(
    workArea.width,
    workArea.height,
    layout,
    side,
    inset,
    editor.mainSide,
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
