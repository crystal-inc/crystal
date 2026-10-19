import { generateId as defaultGenerateId } from '@repo/shared';
import type {
  Workspace,
  WorkspaceCatalog,
  WorkspaceDoc,
  WorkspaceId,
  WorkspaceLocation,
} from '@repo/workspace';
import {
  createImportedWorkspace,
  type CreateImportedWorkspaceResult,
} from '@repo/workspace/operations';

export interface MaterializeWorkspaceOptions {
  catalog: WorkspaceCatalog;
  workspaceName: string;
  /** Hosted creation has already committed; materialize only its returned ID. */
  registeredWorkspace?: Workspace;
  cacheKey?: string;
  prepare?: (doc: WorkspaceDoc) => Promise<() => void>;
  location: WorkspaceLocation;
  populate: (doc: WorkspaceDoc) => Promise<void>;
  /** Original initiating attempt, independent of resource edit authority. */
  assertCurrent?: () => void;
  generateId?: () => string;
  now?: () => number;
}

export interface MaterializedWorkspace {
  workspace: Workspace;
  /** The warm document held for the editor; `dispose` releases it unopened. */
  handoff: CreateImportedWorkspaceResult;
}

/**
 * Creates the local document, populates it, and only then registers it in the
 * catalog, so every new workspace opens from a persisted document. An explicitly
 * pre-registered hosted workspace skips registration and uses its returned ID.
 */
export async function materializeWorkspace({
  catalog,
  workspaceName,
  registeredWorkspace,
  cacheKey,
  prepare,
  location,
  populate,
  assertCurrent,
  generateId = defaultGenerateId,
  now = Date.now,
}: MaterializeWorkspaceOptions): Promise<MaterializedWorkspace> {
  assertCurrent?.();
  const identity = await catalog.getLocalIdentity();
  assertCurrent?.();
  const workspaceId = registeredWorkspace?.id ?? (generateId() as WorkspaceId);
  const at = now();
  let workspace: Workspace | undefined;

  const handoff = await createImportedWorkspace(
    {
      workspaceId,
      workspaceName,
      cacheKey,
      prepare: assertCurrent
        ? async (doc) => {
            assertCurrent();
            return (await prepare?.(doc)) ?? (() => {});
          }
        : prepare,
      register: async () => {
        // This is the local write admission boundary, after all setup awaits.
        assertCurrent?.();
        workspace =
          registeredWorkspace ??
          (await catalog.createWorkspace({
            id: workspaceId,
            name: workspaceName,
            location,
            actorId: identity.userId,
            at,
          }));
      },
    },
    assertCurrent
      ? async (doc) => {
          // The neutral owner has retained prepare's cleanup before this check.
          assertCurrent();
          await populate(doc);
          assertCurrent();
        }
      : populate,
  );
  if (!workspace) {
    handoff.dispose();
    throw new Error(`Workspace ${workspaceId} was not registered.`);
  }
  return { workspace, handoff };
}
