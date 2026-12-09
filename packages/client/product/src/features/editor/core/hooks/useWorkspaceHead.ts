import { useMemo } from 'react';
import { workspaceHeadRegistry } from '../workspace/workspaceHeadRegistry';

/** Document-scoped collaboration state behind the editor's domain-hook boundary. */
export function useWorkspaceHead(documentId: string) {
  return useMemo(
    () => workspaceHeadRegistry.storeFor(documentId),
    [documentId],
  );
}
