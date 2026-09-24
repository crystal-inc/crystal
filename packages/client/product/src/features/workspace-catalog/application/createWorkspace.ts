import { generateId as defaultGenerateId } from '@repo/shared';
import { DEFAULT_WORKSPACE_NAME } from '@repo/workspace';
import type {
  Workspace,
  WorkspaceCatalog,
  WorkspaceId,
  WorkspaceLocation,
} from '@repo/workspace';
import { createImportedWorkspace } from '@repo/workspace/operations';

export interface CreateWorkspaceOptions {
  catalog: WorkspaceCatalog;
  /**
   * Required: every workspace belongs to a project. There is no unlocated
   * workspace to fall back to, so the caller names the project it is creating
   * in rather than letting one be chosen here.
   */
  location: WorkspaceLocation;
  generateId?: () => string;
  now?: () => number;
}

/**
 * Seeds the local document before registering it: a newly minted id cannot
 * exist on a server, so the editor must never wait for one to answer.
 */
export async function createWorkspace({
  catalog,
  location,
  generateId = defaultGenerateId,
  now = Date.now,
}: CreateWorkspaceOptions): Promise<Workspace> {
  const identity = await catalog.getLocalIdentity();
  const workspaceId = generateId() as WorkspaceId;
  let workspace: Workspace | undefined;

  await createImportedWorkspace(
    {
      workspaceId,
      workspaceName: DEFAULT_WORKSPACE_NAME,
      register: async () => {
        workspace = await catalog.createWorkspace({
          id: workspaceId,
          name: DEFAULT_WORKSPACE_NAME,
          location,
          actorId: identity.userId,
          at: now(),
        });
      },
    },
    async () => undefined,
  );
  return workspace!;
}
