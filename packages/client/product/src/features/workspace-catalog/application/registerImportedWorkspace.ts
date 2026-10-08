import { generateId as defaultGenerateId } from '@repo/shared';
import {
  installLocalMutationGuard,
  LocalMutationDeniedError,
} from '@repo/engine/scene';
import type {
  Workspace,
  WorkspaceCatalog,
  WorkspaceDoc,
  WorkspaceId,
  UserId,
  WorkspaceLocation,
} from '@repo/workspace';
import type { CreateImportedWorkspaceResult } from '@repo/workspace/operations';
import {
  createHostedCatalogApi,
  type HostedCatalogRuntime,
} from '../hostedCatalogApi';
import {
  createResourceOriginTransport,
  hostedWorkspaceCacheKey,
  type ResourceOrigin,
} from '../resourceLinkContext';
import {
  materializeWorkspace,
  type MaterializedWorkspace,
} from './materializeWorkspace';
export interface RegisterImportedWorkspaceOptions {
  catalog: WorkspaceCatalog;
  workspaceName: string;
  location: WorkspaceLocation;
  hosted?: { runtime: HostedCatalogRuntime; origin?: ResourceOrigin };
  populate: (doc: WorkspaceDoc) => Promise<void>;
  generateId?: () => string;
  now?: () => number;
}
export async function registerImportedWorkspace(
  options: RegisterImportedWorkspaceOptions,
): Promise<CreateImportedWorkspaceResult> {
  return (await materializeImportedWorkspace(options)).handoff;
}
export async function materializeImportedWorkspace(
  options: RegisterImportedWorkspaceOptions,
): Promise<MaterializedWorkspace> {
  let registeredWorkspace: Workspace | undefined;
  let cacheKey: string | undefined;
  let prepare: ((doc: WorkspaceDoc) => Promise<() => void>) | undefined;
  let populate = options.populate;
  if (options.hosted) {
    const { runtime, origin } = options.hosted;
    if (
      runtime.version !== 2 ||
      (options.location.kind === 'project' &&
        (origin?.resource.kind !== 'project' ||
          origin.resource.id !== options.location.projectId))
    )
      throw new Error('Creation requires its captured parent project.');
    runtime.scope.assertActive();
    if (origin)
      createResourceOriginTransport(runtime.scope, origin).assertActive();
    const api = createHostedCatalogApi(runtime.scope, origin);
    const id = (options.generateId ?? defaultGenerateId)();
    const created = await api.catalog.workspaces.create(
      {
        id,
        name: options.workspaceName,
        location:
          options.location.kind === 'draft'
            ? { kind: 'draft' }
            : { kind: 'project', projectId: options.location.projectId },
        idempotencyKey: id,
      },
      { signal: runtime.scope.signal },
    );
    runtime.scope.assertActive();
    const child: ResourceOrigin = Object.freeze({
      endpoint: runtime.scope.endpoint,
      accountId: runtime.scope.userId,
      sessionId: runtime.scope.sessionId,
      resource: Object.freeze({ kind: 'workspace', id: created.id }),
      ...(origin?.linkId ? { linkId: origin.linkId } : {}),
    });
    if (child.linkId)
      runtime.links.remember(
        new URL(
          `/workspace/${encodeURIComponent(created.id)}?${new URLSearchParams({ linkId: child.linkId })}`,
          runtime.scope.endpoint,
        ).href,
      );
    const childApi = createHostedCatalogApi(runtime.scope, child);
    const metadata = await childApi.catalog.workspaces.get(
      { workspaceId: created.id },
      { signal: runtime.scope.signal },
    );
    runtime.scope.assertActive();
    if (metadata.id !== created.id)
      throw new Error('Created workspace metadata unavailable');
    registeredWorkspace = {
      ...metadata,
      id: metadata.id as WorkspaceId,
      createdBy: metadata.createdBy as UserId,
      updatedBy: metadata.updatedBy as UserId,
      location: metadata.location as WorkspaceLocation,
    };
    cacheKey = hostedWorkspaceCacheKey(child);
    const assertCurrentEdit = async () => {
      const access = await childApi.catalog.workspaces.get(
        { workspaceId: child.resource.id },
        { signal: runtime.scope.signal },
      );
      runtime.scope.assertActive();
      if (!access.capabilities.canEdit)
        throw new LocalMutationDeniedError(
          'The created file is no longer editable.',
        );
    };
    prepare = async (doc) => {
      await assertCurrentEdit();
      let retired = false;
      installLocalMutationGuard(doc.ydoc, () => {
        runtime.scope.assertActive();
        if (retired) throw new LocalMutationDeniedError('Import ended.');
      });
      return () => {
        retired = true;
      };
    };
    populate = async (doc) => {
      runtime.scope.assertActive();
      await options.populate(doc);
      await assertCurrentEdit();
    };
  }
  const result = await materializeWorkspace({
    ...options,
    registeredWorkspace,
    cacheKey,
    prepare,
    populate,
  });
  try {
    options.hosted?.runtime.scope.assertActive();
    return result;
  } catch (error) {
    result.handoff.dispose();
    throw error;
  }
}
