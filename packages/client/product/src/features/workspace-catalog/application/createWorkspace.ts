import type { Workspace } from '@repo/workspace';
import { DEFAULT_WORKSPACE_NAME } from '@repo/workspace';
import {
  materializeImportedWorkspace,
  type RegisterImportedWorkspaceOptions,
} from './registerImportedWorkspace';
export type CreateWorkspaceOptions = Omit<
  RegisterImportedWorkspaceOptions,
  'workspaceName' | 'populate' | 'creationOrigin'
> & {
  /** The file's name; blank or absent takes the default name. */
  name?: string;
};
export async function createWorkspace({
  name,
  ...options
}: CreateWorkspaceOptions): Promise<Workspace> {
  return (
    await materializeImportedWorkspace({
      ...options,
      workspaceName: name?.trim() || DEFAULT_WORKSPACE_NAME,
      creationOrigin: 'blank',
      populate: async () => undefined,
    })
  ).workspace;
}
