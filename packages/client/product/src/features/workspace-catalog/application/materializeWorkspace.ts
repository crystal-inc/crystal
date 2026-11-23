import { getLocalWorkspaceCatalogBinding } from '@repo/workspace';
import { generateId as defaultGenerateId } from '@repo/shared';
import { acquireLocalImportedDocument } from '@/features/local-library/openLocalWorkspaceDocument';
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
  workspaceId?: string;
  attemptId?: string;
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
  /** Marks each setup step for the development trace. */
  trace?: (step: string) => void;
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
  workspaceId: requestedWorkspaceId,
  attemptId,
  cacheKey,
  prepare,
  location,
  populate,
  assertCurrent,
  generateId = defaultGenerateId,
  now = Date.now,
  trace,
}: MaterializeWorkspaceOptions): Promise<MaterializedWorkspace> {
  assertCurrent?.();
  const identity = await catalog.getLocalIdentity();
  trace?.('identity-read');
  assertCurrent?.();
  const workspaceId =
    registeredWorkspace?.id ??
    (requestedWorkspaceId as WorkspaceId | undefined) ??
    (generateId() as WorkspaceId);
  const local = getLocalWorkspaceCatalogBinding(catalog);
  const namespace = local?.storage;
  if (namespace && registeredWorkspace)
    throw new Error('A hosted receipt cannot target a local library');
  const at = now();
  let workspace: Workspace | undefined =
    registeredWorkspace ??
    (namespace
      ? ((await catalog.getWorkspace(workspaceId)) ?? undefined)
      : undefined);

  const handoff = await createImportedWorkspace(
    {
      workspaceId,
      workspaceName,
      cacheKey,
      namespace,
      acquireDocument: local
        ? (document) => acquireLocalImportedDocument(local, document)
        : undefined,
      attemptId: namespace ? (attemptId ?? `import:${workspaceId}`) : undefined,
      isRegistered: namespace
        ? async () => {
            const found = await catalog.getWorkspace(workspaceId);
            if (found) workspace = found;
            return found !== null;
          }
        : undefined,
      prepare: async (doc) => {
        trace?.('document-opened');
        assertCurrent?.();
        let retire: (() => void) | undefined;
        const cleanup = () => {
          retire?.();
        };
        try {
          retire = await prepare?.(doc);
          return cleanup;
        } catch (error) {
          cleanup();
          throw error;
        }
      },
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
        trace?.('registered');
      },
    },
    assertCurrent
      ? async (doc) => {
          // The neutral owner has retained prepare's cleanup before this check.
          assertCurrent();
          await populate(doc);
          trace?.('populated');
          assertCurrent();
        }
      : async (doc) => {
          await populate(doc);
          trace?.('populated');
        },
  );
  if (!workspace) {
    handoff.dispose();
    throw new Error(`Workspace ${workspaceId} was not registered.`);
  }
  return { workspace, handoff };
}
