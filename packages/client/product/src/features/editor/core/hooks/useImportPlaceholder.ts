import { useSyncExternalStore } from 'react';
import { pendingImports } from '../operations/landing/pendingImports';

/** Whether `nodeId` is a frame holding the place of an import in flight. */
export function useImportPlaceholder(nodeId: string | null): boolean {
  return useSyncExternalStore(pendingImports.subscribe, () =>
    nodeId === null ? false : pendingImports.isPlaceholder(nodeId),
  );
}
