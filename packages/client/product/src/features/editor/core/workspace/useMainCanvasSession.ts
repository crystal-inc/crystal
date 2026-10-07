import { useState } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { useWorkspaceDoc } from './WorkspaceDocContext';
import { useWorkspaceSurface } from './useWorkspaceSurface';
import {
  createMainCanvasSession,
  registerMainCanvasSession,
} from './canvasSession';
import { createEditorSpace } from '../editor-space/editorSpace';

/** The ready main editor owns one content registration, without dormant split resources. */
export function useMainCanvasSession() {
  const doc = useWorkspaceDoc();
  const surface = useWorkspaceSurface();
  const [space] = useState(createEditorSpace);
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
