import { useLayoutEffect, type RefObject } from 'react';
import { useCanvasPorts } from '@/features/editor/core/hooks/useCanvasState';
import { useOptionalCanvasSession } from '@/features/editor/core/workspace/CanvasSessionContext';
import { useEditorSpace } from '@/features/editor/core/workspace/EditorSpaceContext';
import { useOptionalWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import type { AiPromptEditorHandle } from './AiPromptEditor';
import { connectCanvasChatReferences } from './canvasChatReferences';

export function useCanvasChatReferences(
  composer: RefObject<AiPromptEditorHandle | null>,
) {
  const main = useCanvasPorts();
  const mainSession = useOptionalCanvasSession();
  const document = useOptionalWorkspaceDoc();
  const space = useEditorSpace()?.space;
  useLayoutEffect(
    () =>
      connectCanvasChatReferences(
        () => composer.current,
        main,
        space,
        mainSession,
        document,
      ),
    [composer, main, space, mainSession, document],
  );
}
