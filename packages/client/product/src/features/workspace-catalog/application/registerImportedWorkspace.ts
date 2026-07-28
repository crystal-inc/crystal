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
  location?: WorkspaceLocation;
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
  const [identity, team] = await Promise.all([
    catalog.getLocalIdentity(),
    catalog.getCurrentTeam(),
  ]);
  const resolvedLocation: WorkspaceLocation = location ?? {
    kind: 'draft',
    teamId: team.id,
    ownerId: identity.userId,
  };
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
          location: resolvedLocation,
          actorId: identity.userId,
          at,
        });
      },
    },
    populate,
  );
}
