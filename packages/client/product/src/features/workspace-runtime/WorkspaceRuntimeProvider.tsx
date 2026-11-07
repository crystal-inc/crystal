import { createContext, use, type ReactNode } from 'react';
import type { WorkspaceDocumentService } from './types';
import { workspaceRefKey } from '@repo/workspace';
import { WorkspaceDocumentBindingProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { LocalWorkspaceRuntime } from './LocalWorkspaceRuntime';
import {
  HostedWorkspaceRuntime,
  type HostedWorkspaceRuntimeProps,
} from './HostedWorkspaceRuntime';
export function WorkspaceRuntimeProvider({
  showLocalLibraryRecovery,
  ...props
}: HostedWorkspaceRuntimeProps & { showLocalLibraryRecovery?: boolean }) {
  const { reference } = props;
  return (
    <WorkspaceDocumentBindingProvider value={{ ref: reference }}>
      {reference.origin.kind === 'local' ? (
        <LocalWorkspaceRuntime
          key={workspaceRefKey(reference)}
          {...props}
          showLocalLibraryRecovery={showLocalLibraryRecovery}
        />
      ) : (
        <HostedWorkspaceRuntime key={workspaceRefKey(reference)} {...props} />
      )}
    </WorkspaceDocumentBindingProvider>
  );
}

const WorkspaceDocumentsContext =
  createContext<WorkspaceDocumentService | null>(null);
export function WorkspaceDocumentsProvider({
  service,
  children,
}: {
  service: WorkspaceDocumentService;
  children: ReactNode;
}) {
  return (
    <WorkspaceDocumentsContext value={service}>
      {children}
    </WorkspaceDocumentsContext>
  );
}
export function useOptionalWorkspaceDocumentService() {
  return use(WorkspaceDocumentsContext);
}
export function useWorkspaceDocumentService() {
  const service = use(WorkspaceDocumentsContext);
  if (!service) throw new Error('Workspace document service is missing');
  return service;
}
