import { EditorCanvasRoot } from './CanvasRoot';
import { EditorDropOverlay } from '../canvas/EditorDropOverlay';
import { EditorImagePlacer } from '../canvas/EditorImagePlacer';
import { AiFrameButton } from '../canvas/AiFrameButton';
import { CanvasContextMenu } from '../canvas/canvas-context-menu';
import { TextEditorOverlay } from '@/features/text-editor/TextEditorOverlay';
import { AiChatPanel } from '../ai-chat/AiChatPanel';

/** Full canvas experience — root + drop overlay + image placer + canvas context menu. */
export function EditorCanvas() {
  return (
    <CanvasContextMenu.Root>
      <CanvasContextMenu.Trigger>
        <EditorCanvasRoot>
          <EditorDropOverlay />
          <EditorImagePlacer />
          <TextEditorOverlay />
          <AiFrameButton />
          <AiChatPanel />
        </EditorCanvasRoot>
      </CanvasContextMenu.Trigger>
      <CanvasContextMenu.Content>
        <CanvasContextMenu.WrapInFrameItem />
        <CanvasContextMenu.ConvertToSectionItem />
        <CanvasContextMenu.ConvertToFrameItem />
        <CanvasContextMenu.UngroupItem />
        <CanvasContextMenu.SelectSameSeparator />
        <CanvasContextMenu.SelectAllWithSameFillItem />
        <CanvasContextMenu.SelectAllWithSameStrokeItem />
        <CanvasContextMenu.SelectAllWithSameTypeItem />
      </CanvasContextMenu.Content>
    </CanvasContextMenu.Root>
  );
}
