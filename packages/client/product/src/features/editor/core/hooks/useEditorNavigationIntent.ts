import { use, useCallback } from 'react';
import { useOptionalNavigation } from '@/navigation/RouterProvider';
import { useOptionalEditorTabsOwner } from './useEditorTabs';
import { useCanvasPorts } from './useCanvasState';
import { useOptionalCanvasSession } from '../workspace/CanvasSessionContext';
import { WorkspaceSurfaceContext } from '../workspace/workspaceSurfaceContext';

/** A deferred UI activation belongs to the exact navigation intent that started it. */
export function useEditorNavigationIntent() {
  const owner = useOptionalEditorTabsOwner();
  const navigation = useOptionalNavigation();
  const ports = useCanvasPorts();
  const session = useOptionalCanvasSession();
  const surface = use(WorkspaceSurfaceContext);
  return useCallback(() => {
    const tabsCurrent = owner?.controller.captureIntent();
    const route = navigation?.captureNavigation();
    const pageIntent = ports.page.getState();
    return () =>
      (tabsCurrent?.() ?? true) &&
      (route?.isCurrent() ?? true) &&
      !surface?.signal.aborted &&
      (session?.binding.isCurrent() ?? true) &&
      ports.page.getState() === pageIntent;
  }, [owner, navigation, ports, session, surface]);
}
