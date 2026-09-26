import type {
  WorkspaceCatalog,
  WorkspaceDoc,
  WorkspaceLocation,
} from '@repo/workspace';
import type { CreateImportedWorkspaceResult } from '@repo/workspace/operations';
import { materializeWorkspace } from './materializeWorkspace';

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

export async function registerImportedWorkspace(
  options: RegisterImportedWorkspaceOptions,
): Promise<CreateImportedWorkspaceResult> {
  const { handoff } = await materializeWorkspace(options);
  return handoff;
}
