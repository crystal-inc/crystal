import {
  CommittedWorkspaceError,
  registerImportedWorkspace,
  type CommittedWorkspace,
  type RegisterImportedWorkspaceOptions,
} from '@/features/workspace-catalog';

/**
 * Creates the file an import job fills. A file the server created whose setup
 * then failed (`CommittedWorkspaceError`) is answered like any other: the job
 * opens it itself and reports what still fails there.
 */
export async function registerFileForJob(
  options: RegisterImportedWorkspaceOptions,
): Promise<{
  readonly workspaceId: string;
  readonly dispose: () => void;
  readonly committed?: CommittedWorkspace;
}> {
  try {
    return await registerImportedWorkspace(options);
  } catch (error) {
    if (!(error instanceof CommittedWorkspaceError)) throw error;
    console.error('Import setup failed:', error);
    return {
      workspaceId: error.committed.origin.resource.id,
      dispose: () => {},
      committed: error.committed,
    };
  }
}
