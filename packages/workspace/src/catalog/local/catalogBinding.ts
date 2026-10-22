import type { Workspace, WorkspaceId, UserId } from '../types';
import type { WorkspaceWriteStatus } from '../../persistence/types';
import type { WorkspaceCatalog } from '../WorkspaceCatalog';
import type { WorkspaceStorageNamespace } from '../../persistence/WorkspaceStorageNamespace';
import type { WorkspaceOrigin } from '../../doc/WorkspaceRef';
export interface LocalWorkspaceCatalogBinding {
  flush(): Promise<void>;
  getSnapshot(): WorkspaceWriteStatus;
  subscribe(listener: () => void): () => void;
  validateRecovery(
    update: Uint8Array,
    bootstrap: unknown,
  ): Promise<readonly WorkspaceId[]>;
  restoreRecovery(update: Uint8Array, bootstrap: unknown): Promise<void>;
  captureRecovery(): Promise<{ update: Uint8Array; bootstrap: unknown }>;
  readonly trash: {
    list(): Promise<readonly Workspace[]>;
    restore(id: WorkspaceId, actorId: UserId, at: number): Promise<void>;
  };
  readonly storage: WorkspaceStorageNamespace;
  readonly origin?: Extract<WorkspaceOrigin, { kind: 'local' }>;
}
const bindings = new WeakMap<WorkspaceCatalog, LocalWorkspaceCatalogBinding>();
/** The catalog facade owns this binding, independently of its actor/audit identity. */
export function registerLocalWorkspaceCatalogBinding(
  catalog: WorkspaceCatalog,
  binding: LocalWorkspaceCatalogBinding,
): void {
  bindings.set(catalog, binding);
}
export function getLocalWorkspaceCatalogBinding(
  catalog: WorkspaceCatalog,
): LocalWorkspaceCatalogBinding | undefined {
  return bindings.get(catalog);
}
