import { useEditorSpace } from './EditorSpaceContext';

/** Container work area is distinct from a canvas's camera/visible opening. */
export function useCanvasSplitGeometry() {
  return useEditorSpace()?.workArea ?? { x: 0, y: 0, width: 0, height: 0 };
}
