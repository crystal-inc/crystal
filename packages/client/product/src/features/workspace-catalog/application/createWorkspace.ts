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
   * The caller chooses the personal Drafts location or the destination project.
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
