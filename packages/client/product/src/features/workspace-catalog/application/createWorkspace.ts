import { generateId as defaultGenerateId } from '@repo/shared';
import {
  createHostedCatalogApi,
  type HostedCatalogRuntime,
} from '../hostedCatalogApi';
import type { ResourceOrigin } from '../resourceLinkContext';
import type { WorkspaceId } from '@repo/workspace';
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
  /** Explicit immutable parent origin captured by the initiating project route. */
  hosted?: { runtime: HostedCatalogRuntime; origin: ResourceOrigin };
  generateId?: () => string;
  now?: () => number;
}

/**
 * Local/capability1 creation seeds before registration. Hosted project creation
 * first commits through its captured parent, then seeds only the returned child.
 */
export async function createWorkspace(
  options: CreateWorkspaceOptions,
): Promise<Workspace> {
  let registeredWorkspace: Workspace | undefined;
  if (options.hosted) {
    const { runtime, origin } = options.hosted;
    if (
      runtime.version !== 2 ||
      options.location.kind !== 'project' ||
      origin.resource.kind !== 'project' ||
      origin.resource.id !== options.location.projectId
    )
      throw new Error(
        'Workspace creation requires its captured parent project.',
      );
    // The immutable parent is selected before the first await. Neither a newer
    // address nor a changed preference may retarget this authorized command.
    const api = createHostedCatalogApi(runtime.scope, origin);
    const id = (options.generateId ?? defaultGenerateId)();
    const created = await api.catalog.workspaces.create(
      {
        id,
        name: DEFAULT_WORKSPACE_NAME,
        location: { kind: 'project', projectId: options.location.projectId },
        idempotencyKey: id,
      },
      { signal: runtime.scope.signal },
    );
    runtime.scope.assertActive();
    if (origin.linkId)
      runtime.links.remember(
        new URL(
          `/workspace/${encodeURIComponent(created.id)}?${new URLSearchParams({ linkId: origin.linkId })}`,
          runtime.scope.endpoint,
        ).href,
      );
    const metadata = await options.catalog.getWorkspace(
      created.id as WorkspaceId,
    );
    if (!metadata || metadata.id !== created.id)
      throw new Error('Created workspace metadata is unavailable.');
    runtime.scope.assertActive();
    registeredWorkspace = metadata;
  }
  const { workspace } = await materializeWorkspace({
    ...options,
    workspaceName: DEFAULT_WORKSPACE_NAME,
    registeredWorkspace,
    populate: async () => undefined,
  });
  return workspace;
}
