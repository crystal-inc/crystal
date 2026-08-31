import { generateId as defaultGenerateId } from '@repo/shared';
import type {
  WorkspaceCatalog,
  WorkspaceDoc,
  WorkspaceId,
  WorkspaceLocation,
} from '@repo/workspace';
import {
  createImportedWorkspace,
  type CreateImportedWorkspaceResult,
} from '@repo/workspace/operations';

export interface RegisterImportedWorkspaceOptions {
  catalog: WorkspaceCatalog;
  workspaceName: string;
  /**
   * Required for the same reason creation requires it: an imported workspace
   * lands in a project like any other, so the import entry point names one.
   */
  location: WorkspaceLocation;
  populate: (doc: WorkspaceDoc) => Promise<void>;
  generateId?: () => string;
  now?: () => number;
}

export async function registerImportedWorkspace({
  catalog,
  workspaceName,
  location,
  populate,
  generateId = defaultGenerateId,
  now = Date.now,
}: RegisterImportedWorkspaceOptions): Promise<CreateImportedWorkspaceResult> {
  const identity = await catalog.getLocalIdentity();
  const workspaceId = generateId() as WorkspaceId;
  const at = now();

  return createImportedWorkspace(
    {
      workspaceId,
      workspaceName,
      register: async () => {
        await catalog.createWorkspace({
          id: workspaceId,
          name: workspaceName,
          location,
          actorId: identity.userId,
          at,
        });
      },
    },
    populate,
  );
}
