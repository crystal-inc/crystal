import { useState } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { useWorkspaceDoc } from './WorkspaceDocContext';
import { useWorkspaceSurface } from './useWorkspaceSurface';
import {
  createMainCanvasSession,
  registerMainCanvasSession,
} from './canvasSession';
import { createEditorSpace } from '../editor-space/editorSpace';
import { useEditorSpace } from './EditorSpaceContext';

/** The ready main editor owns one content registration, without dormant split resources. */
export function useMainCanvasSession() {
  const doc = useWorkspaceDoc();
  const surface = useWorkspaceSurface();
  const editor = useEditorSpace();
  const [ownedSpace] = useState(createEditorSpace);
  const space = editor?.space ?? ownedSpace;
  const [session] = useState(() =>
    createMainCanvasSession(
      doc,
      surface.signal,
      () => space.getFocusedViewId() === 'main-canvas',
    ),
  );
  useMountEffect(() => registerMainCanvasSession(space, session));
  return { session, space, history: space.history };
}
