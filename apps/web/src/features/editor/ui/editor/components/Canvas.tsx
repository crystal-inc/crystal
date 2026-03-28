import { EditorCanvasRoot } from './CanvasRoot';
import { EditorDropOverlay } from '../canvas/EditorDropOverlay';
import { EditorImagePlacer } from '../canvas/EditorImagePlacer';

/** Full canvas experience — root + drop overlay + image placer. */
export function EditorCanvas() {
  return (
    <EditorCanvasRoot>
      <EditorDropOverlay />
      <EditorImagePlacer />
    </EditorCanvasRoot>
  );
}
