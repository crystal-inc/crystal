import { DEFAULT_WORKSPACE_NAME } from '@repo/workspace';
import type {
  Workspace,
  WorkspaceCatalog,
  WorkspaceLocation,
} from '@repo/workspace';
import { materializeWorkspace } from './materializeWorkspace';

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
export async function createWorkspace(
  options: CreateWorkspaceOptions,
): Promise<Workspace> {
  const { workspace } = await materializeWorkspace({
    ...options,
    workspaceName: DEFAULT_WORKSPACE_NAME,
    populate: async () => undefined,
  });
  return workspace;
}
