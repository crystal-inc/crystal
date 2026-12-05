import { AgentCanvasOverlay } from '@/features/agent/ui/AgentCanvasOverlay';
import { EditorCanvasRoot } from './CanvasRoot';
import { ImportSkeletonOverlay } from './ImportSkeletonOverlay';
import { EditorImagePlacer } from '../canvas/EditorImagePlacer';
import { CanvasContextMenu } from '../canvas/canvas-context-menu';
import { TextEditorOverlay } from '@/features/text-editor/TextEditorOverlay';
import type { ReactNode } from 'react';
import { useCodeModeCanvasEditable } from '@/features/editor/core/code-mode/CodeModeContext';
import { CommentLayer } from '@/features/comments/ui/CommentLayer';
import { CanvasReadyForDev } from './CanvasReadyForDev';

/** Full canvas experience — root + image placer + canvas context menu. */
export function EditorCanvas({
  children,
  codeCanvas,
}: {
  children?: ReactNode;
  codeCanvas?: ReactNode;
}) {
  const editable = useCodeModeCanvasEditable();
  return (
    <CanvasContextMenu.Root>
      <CanvasContextMenu.Trigger>
        <EditorCanvasRoot>
          {editable ? (
            <>
              <EditorImagePlacer />
              <TextEditorOverlay />
            </>
          ) : null}
          <AgentCanvasOverlay />
          <ImportSkeletonOverlay />
          <CommentLayer />
          {codeCanvas ?? (editable ? <CanvasReadyForDev /> : null)}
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
