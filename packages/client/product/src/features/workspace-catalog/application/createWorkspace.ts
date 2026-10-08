import type { Workspace } from '@repo/workspace';
import { DEFAULT_WORKSPACE_NAME } from '@repo/workspace';
import {
  materializeImportedWorkspace,
  type RegisterImportedWorkspaceOptions,
} from './registerImportedWorkspace';
export type CreateWorkspaceOptions = Omit<
  RegisterImportedWorkspaceOptions,
  'workspaceName' | 'populate'
>;
export async function createWorkspace(
  options: CreateWorkspaceOptions,
): Promise<Workspace> {
  return (
    await materializeImportedWorkspace({
      ...options,
      workspaceName: DEFAULT_WORKSPACE_NAME,
      populate: async () => undefined,
    })
  ).workspace;
}
