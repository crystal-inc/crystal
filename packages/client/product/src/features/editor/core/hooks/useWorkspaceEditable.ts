import { useSyncExternalStore } from 'react';
import type { WorkspaceDoc } from '@repo/workspace';
import {
  getWorkspaceEditAuthority,
  isWorkspaceEditable,
} from '../workspace/workspaceEditAuthority';

const noSubscription = () => () => {};

/** Whether `doc` accepts edits now; a hosted file is read only until the server grants edit. */
export function useWorkspaceEditable(doc: WorkspaceDoc | null): boolean {
  const authority = doc ? getWorkspaceEditAuthority(doc) : undefined;
  return useSyncExternalStore(authority?.subscribe ?? noSubscription, () =>
    isWorkspaceEditable(doc),
  );
}
