import { useSyncExternalStore } from 'react';
import type { WorkspaceEditAuthority } from './workspaceEditAuthority';
export function useWorkspacePermissionStatus(
  authority: WorkspaceEditAuthority,
) {
  return useSyncExternalStore(
    authority.subscribe,
    authority.getSnapshot,
    authority.getSnapshot,
  );
}
