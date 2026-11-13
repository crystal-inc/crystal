import { AgentCanvasOverlay } from '@/features/agent/ui/AgentCanvasOverlay';
import { EditorCanvasRoot } from './CanvasRoot';
import { EditorDropOverlay } from '../canvas/EditorDropOverlay';
import { EditorImagePlacer } from '../canvas/EditorImagePlacer';
import { CanvasContextMenu } from '../canvas/canvas-context-menu';
import { TextEditorOverlay } from '@/features/text-editor/TextEditorOverlay';
import type { ReactNode } from 'react';
import { FocusOverlay } from '@/features/focus-mode/ui/FocusOverlay';
import { useCodeModeCanvasEditable } from '@/features/editor/core/code-mode/CodeModeContext';

/** Full canvas experience — root + drop overlay + image placer + canvas context menu. */
export function EditorCanvas({ children }: { children?: ReactNode }) {
  const editable = useCodeModeCanvasEditable();
  return (
    <CanvasContextMenu.Root>
      <CanvasContextMenu.Trigger>
        <EditorCanvasRoot>
          {editable ? (
            <>
              <EditorDropOverlay />
              <EditorImagePlacer />
              <TextEditorOverlay />
              <FocusOverlay />
            </>
          ) : null}
          <AgentCanvasOverlay />
          {children}
        </EditorCanvasRoot>
      </CanvasContextMenu.Trigger>
      <CanvasContextMenu.Content>
        <CanvasContextMenu.WrapInFrameItem />
        <CanvasContextMenu.WrapInGroupItem />
        <CanvasContextMenu.ConvertToSectionItem />
        <CanvasContextMenu.ConvertToFrameItem />
        <CanvasContextMenu.UngroupItem />
        <CanvasContextMenu.AutoLayoutItem />
        <CanvasContextMenu.LayerOrderItems />
        <CanvasContextMenu.OpenInFocusItem />
        <CanvasContextMenu.OpenInBrowserItem />
        <CanvasContextMenu.ExportItem />
        <CanvasContextMenu.SelectSameSeparator />
        <CanvasContextMenu.SelectAllWithSameFillItem />
        <CanvasContextMenu.SelectAllWithSameStrokeItem />
        <CanvasContextMenu.SelectAllWithSameTypeItem />
      </CanvasContextMenu.Content>
    </CanvasContextMenu.Root>
  );
}
