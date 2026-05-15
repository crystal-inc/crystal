import { EditorCanvasRoot } from './CanvasRoot';
import { EditorDropOverlay } from '../canvas/EditorDropOverlay';
import { EditorImagePlacer } from '../canvas/EditorImagePlacer';
import { EditorCanvasContextMenu } from '../canvas/EditorCanvasContextMenu';

/** Full canvas experience — root + drop overlay + image placer + canvas context menu. */
export function EditorCanvas() {
  return (
    <EditorCanvasContextMenu>
      <EditorCanvasRoot>
        <EditorDropOverlay />
        <EditorImagePlacer />
      </EditorCanvasRoot>
    </EditorCanvasContextMenu>
  );
}
