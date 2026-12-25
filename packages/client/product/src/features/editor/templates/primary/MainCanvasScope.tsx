import type { ReactNode } from 'react';
import { useSharedInspectorSession } from '@/features/editor/core/hooks/useSharedInspectorSession';
import { CanvasSessionProvider } from '@/features/editor/core/workspace/CanvasSessionContext';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';

/**
 * Binds chrome mounted outside the canvas (the page header, the inspector) to
 * the session and document Main shows, starting over when Main's view changes.
 */
export function MainCanvasScope({ children }: { children: ReactNode }) {
  const session = useSharedInspectorSession();
  if (!session) return children;
  return (
    <WorkspaceDocProvider value={session.document}>
      <CanvasSessionProvider key={session.descriptor.viewId} value={session}>
        {children}
      </CanvasSessionProvider>
    </WorkspaceDocProvider>
  );
}
