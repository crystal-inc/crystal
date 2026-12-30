import {
  devTrace,
  devTraceId,
  generateId as defaultGenerateId,
} from '@repo/shared';
import { LocalMutationDeniedError } from '@repo/engine/scene';
import type { DocumentCreationOrigin } from '@repo/api-contracts';
import { bindDocumentCreation } from '@/features/product-analytics/core/observeDocumentCreation';
import type {
  Workspace,
  WorkspaceCatalog,
  WorkspaceDoc,
  WorkspaceId,
  UserId,
  WorkspaceLocation,
} from '@repo/workspace';
import { workspaceDbName } from '@repo/workspace';
import type { CreateImportedWorkspaceResult } from '@repo/workspace/operations';
import { recordDocumentCacheOwner } from '../documentCaches/documentCacheRegistry';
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
/** A receipt exists only after the server positively returns the actual child. */
export interface CommittedWorkspace {
  readonly runtime: HostedCatalogRuntime;
  readonly origin: ResourceOrigin;
  readonly phase: 'metadata' | 'materialization' | 'population' | 'completion';
}
export class CommittedWorkspaceError extends Error {
  readonly name = 'CommittedWorkspaceError';
  readonly #committed: CommittedWorkspace;
  constructor(committed: CommittedWorkspace, cause: unknown) {
    super('File created, but setup did not finish.', { cause });
    this.#committed = committed;
  }
  get committed(): CommittedWorkspace {
    return this.#committed;
  }
  // The authenticated runtime and presented link remain in memory only.
  toJSON() {
    return {
      name: this.name,
      message: this.message,
      workspaceId: this.committed.origin.resource.id,
      phase: this.committed.phase,
    };
  }
}
export interface RegisterImportedWorkspaceOptions {
  catalog: WorkspaceCatalog;
  workspaceName: string;
  /** Product analytics classification; absent for infrastructure/test creation. */
  creationOrigin?: DocumentCreationOrigin;
  workspaceId?: string;
  attemptId?: string;
  location: WorkspaceLocation;
  hosted?: { runtime: HostedCatalogRuntime; origin?: ResourceOrigin };
  populate: (doc: WorkspaceDoc) => Promise<void>;
  /** Original gesture ownership, checked separately from resource authority. */
  assertCurrent?: () => void;
  generateId?: () => string;
  now?: () => number;
}
export async function registerImportedWorkspace(
  options: RegisterImportedWorkspaceOptions,
): Promise<CreateImportedWorkspaceResult & { committed?: CommittedWorkspace }> {
  const result = await materializeImportedWorkspace(options);
  return { ...result.handoff, committed: result.committed };
}
export async function materializeImportedWorkspace(
  options: RegisterImportedWorkspaceOptions,
): Promise<MaterializedWorkspace & { committed?: CommittedWorkspace }> {
  let committed: CommittedWorkspace | undefined;
  const recordCreated = bindDocumentCreation(options.creationOrigin);
  const attempt = devTraceId('create');
  const trace = (step: string) =>
    devTrace(`workspace.create.${step}`, () => ({
      attempt,
      hosted: options.hosted !== undefined,
    }));
  trace('begin');
  try {
    options.assertCurrent?.();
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
      options.assertCurrent?.();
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
      trace('server-created');
      const child: ResourceOrigin = Object.freeze({
        endpoint: runtime.scope.endpoint,
        accountId: runtime.scope.userId,
        sessionId: runtime.scope.sessionId,
        resource: Object.freeze({ kind: 'workspace', id: created.id }),
        ...(origin?.linkId ? { linkId: origin.linkId } : {}),
      });
      committed = { runtime, origin: child, phase: 'metadata' };
      runtime.scope.assertActive();
      options.assertCurrent?.();
      recordCreated();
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
      trace('metadata-read');
      runtime.scope.assertActive();
      options.assertCurrent?.();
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
      recordDocumentCacheOwner(
        workspaceDbName(child.resource.id, cacheKey),
        child.resource.id,
        child,
      );
      const assertCurrentEdit = async () => {
        options.assertCurrent?.();
        const access = await childApi.catalog.workspaces.get(
          { workspaceId: child.resource.id },
          { signal: runtime.scope.signal },
        );
        trace('access-checked');
        runtime.scope.assertActive();
        options.assertCurrent?.();
        if (!access.capabilities.canEdit)
          throw new LocalMutationDeniedError(
            'The created file is no longer editable.',
          );
      };
      prepare = async (doc) => {
        await assertCurrentEdit();
        let retired = false;
        doc.installLocalMutationGuard(() => {
          runtime.scope.assertActive();
          if (retired) throw new LocalMutationDeniedError('Import ended.');
        });
        return () => {
          retired = true;
        };
      };
      populate = async (doc) => {
        runtime.scope.assertActive();
        options.assertCurrent?.();
        committed = { runtime, origin: child, phase: 'population' };
        await options.populate(doc);
        committed = { runtime, origin: child, phase: 'completion' };
        await assertCurrentEdit();
      };
    }
    if (committed) committed = { ...committed, phase: 'materialization' };
    const result = await materializeWorkspace({
      ...options,
      trace,
      registeredWorkspace,
      cacheKey,
      prepare,
      populate,
    });
    try {
      options.hosted?.runtime.scope.assertActive();
      options.assertCurrent?.();
      trace('done');
      // Local creation has persisted and registered the file. Hosted creation
      // already reported its authoritative receipt.
      recordCreated();
      return { ...result, committed };
    } catch (error) {
      result.handoff.dispose();
      throw error;
    }
  } catch (error) {
    trace('failed');
    if (committed) throw new CommittedWorkspaceError(committed, error);
    throw error;
  }
}
