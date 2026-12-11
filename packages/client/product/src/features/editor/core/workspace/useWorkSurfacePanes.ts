import {
  mainPaneInsets,
  workSurfacePanes,
  type PaneInsets,
  type WorkSurfacePanes,
} from '../editor-space/workSurfacePanes';
import { useEditorSpace, type WorkArea } from './EditorSpaceContext';

export interface WorkSurfaceLayout {
  /** The measured work area, in window coordinates. */
  readonly workArea: WorkArea;
  readonly panes: WorkSurfacePanes;
  /** The box canvas chrome floats in — Main's pane — as insets from the work area. */
  readonly chrome: PaneInsets;
}

/**
 * The editor's pane layout: the one geometry the pane, tray, shadow, camera
 * and chrome box are placed by. `null` until the work area has been measured.
 * `inset` is the shell's pane margin, passed in so this core hook stays free
 * of shell metrics.
 */
export function useWorkSurfaceLayout(inset: number): WorkSurfaceLayout | null {
  const editor = useEditorSpace();
  if (!editor) return null;
  const { workArea } = editor;
  if (workArea.width <= 0 || workArea.height <= 0) return null;
  const panes = workSurfacePanes(workArea.width, workArea.height, inset);
  return {
    workArea,
    panes,
    chrome: mainPaneInsets(workArea.width, workArea.height, panes),
  };
}
