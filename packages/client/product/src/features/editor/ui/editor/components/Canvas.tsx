import { EditorCanvasRoot } from './CanvasRoot';
import { EditorDropOverlay } from '../canvas/EditorDropOverlay';
import { EditorImagePlacer } from '../canvas/EditorImagePlacer';
import { CanvasContextMenu } from '../canvas/canvas-context-menu';
import { TextEditorOverlay } from '@/features/text-editor/TextEditorOverlay';
import { AiFlowCursorOverlay } from '@/features/editor/ai-chat/AiFlowCursorOverlay';

/** Full canvas experience — root + drop overlay + image placer + canvas context menu. */
export function EditorCanvas() {
  return (
    <CanvasContextMenu.Root>
      <CanvasContextMenu.Trigger>
        <EditorCanvasRoot>
          <EditorDropOverlay />
          <EditorImagePlacer />
          <TextEditorOverlay />
          <AiFlowCursorOverlay />
        </EditorCanvasRoot>
      </CanvasContextMenu.Trigger>
      <CanvasContextMenu.Content>
        <CanvasContextMenu.WrapInFrameItem />
        <CanvasContextMenu.WrapInGroupItem />
        <CanvasContextMenu.ConvertToSectionItem />
        <CanvasContextMenu.ConvertToFrameItem />
        <CanvasContextMenu.UngroupItem />
        <CanvasContextMenu.AutoLayoutItem />
        <CanvasContextMenu.ExportItem />
        <CanvasContextMenu.SelectSameSeparator />
        <CanvasContextMenu.SelectAllWithSameFillItem />
        <CanvasContextMenu.SelectAllWithSameStrokeItem />
        <CanvasContextMenu.SelectAllWithSameTypeItem />
      </CanvasContextMenu.Content>
    </CanvasContextMenu.Root>
  );
}
