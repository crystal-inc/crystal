import type { WorkspaceRef } from '@repo/workspace';
import { getWorkspaceDocumentRef } from '@/features/workspace-runtime/workspaceDocumentReferences';
import {
  persistWorkspaceRef,
  storedWorkspaceRefKey,
} from '@/features/workspace-runtime/storedWorkspaceRef';
import {
  useWorkspaceDoc,
  useOptionalWorkspaceDocumentBinding,
} from './WorkspaceDocContext';
export function workspaceViewIdentity(
  workspaceId: string,
  reference?: WorkspaceRef,
): { key: string; legacyKey?: string } {
  if (!reference) return { key: workspaceId };
  if (reference.workspaceId !== workspaceId)
    throw new Error('Workspace preference reference mismatch');
  return {
    key: storedWorkspaceRefKey(persistWorkspaceRef(reference)),
    ...(reference.origin.kind === 'hosted' ? { legacyKey: workspaceId } : {}),
  };
}
export function useWorkspaceViewIdentity() {
  const doc = useWorkspaceDoc();
  const binding = useOptionalWorkspaceDocumentBinding();
  return workspaceViewIdentity(
    doc.id,
    binding?.ref ?? getWorkspaceDocumentRef(doc),
  );
}
