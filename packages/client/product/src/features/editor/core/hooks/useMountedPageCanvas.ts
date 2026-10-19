import { useState } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { useEditorSpace } from '../workspace/EditorSpaceContext';
import type { createPageCanvasSession } from '../workspace/createPageCanvasSession';

/** Keep state/content registration and renderer release in the Page view's domain lifetime. */
export function useMountedPageCanvas(
  owned: ReturnType<typeof createPageCanvasSession>,
) {
  const editor = useEditorSpace();
  const [attached, setAttached] = useState(false);
  useMountEffect(() => {
    const releaseState = owned.attach();
    const releaseContent = editor!.space.register(owned.session.content);
    setAttached(true);
    return () => {
      releaseContent();
      releaseState();
    };
  });
  return attached;
}
