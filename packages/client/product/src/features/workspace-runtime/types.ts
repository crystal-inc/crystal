import { isCorruptLibraryError } from '@/features/local-library/localLibraryOpenError';
import type { StoredWorkspaceRef } from './storedWorkspaceRef';
import type {
  WorkspaceDoc,
  WorkspaceRef,
  WorkspaceOrigin,
} from '@repo/workspace';
import type { WorkspaceStorageBinding } from '@repo/workspace/persistence';
import type { LocalAgentHost } from '@/platform';
import type { WorkspaceEditAuthority } from '@/features/editor/core/workspace/workspaceEditAuthority';
import type {
  DocumentLifecycle,
  WorkspaceRealtimeConfiguration,
} from '@/features/editor/core/workspace/WorkspaceRealtimeProvider';
export interface OpenedWorkspace {
  readonly doc: WorkspaceDoc;
  readonly ref: WorkspaceRef;
  readonly durability: 'browser' | 'disk';
  readonly authority: WorkspaceEditAuthority;
  readonly storage?: WorkspaceStorageBinding;
  close(): Promise<void>;
}
export type HostedWorkspaceConfiguration = WorkspaceRealtimeConfiguration & {
  assertCanExport?: () => Promise<void>;
  executeAgentDocument?: ReturnType<
    typeof import('@/features/editor/core/workspace/createEditorResourceOrigin').createEditorResourceOrigin
  >['executeAgentDocument'];
};
export interface WorkspaceDocumentService {
  reference(workspaceId: string, origin?: WorkspaceOrigin): WorkspaceRef;
  restore(reference: StoredWorkspaceRef | string): WorkspaceRef;
  /** Size of the local journal without constructing an editor document. */
  storedDocumentBytes?(reference: WorkspaceRef): Promise<number | undefined>;
  assertCanExport(reference: WorkspaceRef): Promise<void>;
  open(ref: WorkspaceRef, signal: AbortSignal): Promise<OpenedWorkspace>;
  flush(): Promise<void>;
  readonly hostedLifecycle: DocumentLifecycle;
  /** Ends with the account the service was made for. */
  readonly lifetime?: AbortSignal;
  /**
   * The on-device agent host the documents it opens are offered to, when the shell runs one.
   * A document made outside this service that the agent must reach registers on this same
   * host: the host has one editor-request handler, so a second host would take it over.
   */
  readonly localAgent?: LocalAgentHost;
  captureHosted(ref: WorkspaceRef): HostedWorkspaceConfiguration;
}

export class LocalWorkspaceOpenError extends Error {
  readonly code = 'LOCAL_LIBRARY_OPEN_FAILED';
  readonly ref: WorkspaceRef;
  readonly scope: 'file' | 'library';
  constructor(
    ref: WorkspaceRef,
    cause: unknown,
    scope: LocalWorkspaceOpenError['scope'] = 'file',
  ) {
    super('Could not open this file from the local library.', { cause });
    this.name = 'LocalWorkspaceOpenError';
    this.ref = ref;
    this.scope = isCorruptLibraryError(cause) ? 'library' : scope;
  }
}
