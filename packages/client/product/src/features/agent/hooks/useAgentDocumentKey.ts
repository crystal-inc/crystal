import { workspaceRefKey } from '@repo/workspace';
import { useOptionalWorkspaceDocumentBinding } from '@/features/editor/core/workspace/WorkspaceDocContext';

/** UI/cache identity follows the proven document origin; native IO keeps the raw ID. */
export function useAgentDocumentKey(documentId?: string): string {
  const binding = useOptionalWorkspaceDocumentBinding();
  return binding && (!documentId || binding.ref.workspaceId === documentId)
    ? workspaceRefKey(binding.ref)
    : (documentId ?? '');
}
