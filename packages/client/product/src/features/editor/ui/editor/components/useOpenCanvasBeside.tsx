import type { WorkspaceRef } from '@repo/workspace';
import { useOpenPageCanvasBeside } from '@/features/editor/core/hooks/useOpenPageCanvasBeside';
import { useOpenWorkspaceCanvasBeside } from '@/features/editor/core/hooks/useOpenWorkspaceCanvasBeside';
import { WorkspaceCanvas } from './WorkspaceCanvas';
/** UI rendering adapters belong to this composition seam, outside canvas implementation modules. */
export function useOpenPageBeside() {
  return useOpenPageCanvasBeside((request) => (
    <WorkspaceCanvas key={request.descriptor.viewId} request={request} />
  ));
}
export function useOpenWorkspaceBeside() {
  const open = useOpenWorkspaceCanvasBeside((request) => (
    <WorkspaceCanvas key={request.descriptor.viewId} request={request} />
  ));
  return (workspaceId: WorkspaceRef | string, title?: string) =>
    open(workspaceId, undefined, title);
}
