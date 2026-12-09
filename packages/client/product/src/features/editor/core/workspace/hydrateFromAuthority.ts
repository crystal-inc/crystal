import {
  WorkspaceAuthoritativeStateEmptyError,
  type WorkspaceDoc,
} from '@repo/workspace';
import type { WorkspaceHeadStore } from './workspaceHead';

const SERVER_LOAD_FAILURE = 'Could not load this workspace from the server.';

/** Terminal for this build: retrying the same client cannot succeed. */
export class WorkspaceProtocolRetiredError extends Error {
  readonly code = 'protocol-retired';
  constructor() {
    super(
      'Update required: this version of Crystal can no longer sync with the server. Reload or update the app.',
    );
    this.name = 'WorkspaceProtocolRetiredError';
  }
}

/**
 * The server refused this document's local changes themselves. The account may
 * well own the file: this is an out-of-sync document, never an access denial,
 * and reopening resends the same refused changes.
 */
export class WorkspaceUpdateRejectedError extends Error {
  constructor() {
    super(
      "The server rejected them. They're kept on this device, but this file can't sync until they're resolved.",
    );
    this.name = 'WorkspaceUpdateRejectedError';
  }
}

/** The server refused this session or account the document before its first head. */
export class WorkspaceAccessDeniedError extends Error {
  readonly code = 'access-denied';
  constructor() {
    super("You don't have access to this workspace.");
    this.name = 'WorkspaceAccessDeniedError';
  }
}

export class WorkspaceServerLoadError extends Error {
  readonly code = 'server-load';
  constructor(cause?: unknown) {
    super(SERVER_LOAD_FAILURE, { cause });
    this.name = 'WorkspaceServerLoadError';
  }
}
const serverLoadFailure = (cause?: unknown) =>
  new WorkspaceServerLoadError(cause);

/**
 * Completes a document that is awaiting authority once the realtime client
 * has applied the first authoritative head. Returns a detach function.
 */
export function hydrateFromAuthority(
  document: WorkspaceDoc,
  head: WorkspaceHeadStore,
  onFailure: (error: unknown) => void,
): () => void {
  let stopped = !document.isAwaitingAuthority();
  let unsubscribe = (): void => undefined;
  const stop = () => {
    stopped = true;
    unsubscribe();
  };
  const check = () => {
    if (stopped) return;
    if (!document.isAwaitingAuthority()) return stop();
    const snapshot = head.getSnapshot();
    if (snapshot.connectivity === 'failed') {
      stop();
      onFailure(
        snapshot.syncFailure === 'protocol-retired'
          ? new WorkspaceProtocolRetiredError()
          : snapshot.syncFailure === 'update-rejected'
            ? new WorkspaceUpdateRejectedError()
            : serverLoadFailure(),
      );
      return;
    }
    // An ended session is driven to sign-in; keep waiting rather than deny.
    if (
      snapshot.connectivity === 'revoked' &&
      snapshot.syncFailure !== 'session-ended'
    ) {
      stop();
      onFailure(new WorkspaceAccessDeniedError());
      return;
    }
    if (snapshot.serverSequence === null) return;
    stop();
    document
      .completeFreshHydration('authoritative')
      .catch((error: unknown) =>
        onFailure(
          error instanceof WorkspaceAuthoritativeStateEmptyError
            ? serverLoadFailure(error)
            : error,
        ),
      );
  };
  if (stopped) return stop;
  unsubscribe = head.subscribe(check);
  check();
  return stop;
}
