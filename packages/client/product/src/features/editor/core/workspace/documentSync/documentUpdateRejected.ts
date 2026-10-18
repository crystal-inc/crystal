/**
 * The server, or this client's own pre-send check, refused the CONTENT of a
 * local update. It is not an access decision: the account may own the file.
 * Resending the same bytes is refused the same way, so sync for this document
 * stops until its rejected local changes are discarded and the server copy is
 * reloaded.
 */
export class DocumentUpdateRejectedError extends Error {
  readonly code = 'DOCUMENT_UPDATE_REJECTED';
  readonly status = 422;
  /** Who refused it: the server's raw-update check, or the same check run locally. */
  readonly source: 'server' | 'local';
  /** The refusing check's reason code, when it named one. */
  readonly reason: string | null;
  constructor(
    source: DocumentUpdateRejectedError['source'],
    reason: string | null,
    options?: ErrorOptions,
  ) {
    super(
      "These changes couldn't be saved: the server rejected them.",
      options,
    );
    this.name = 'DocumentUpdateRejectedError';
    this.source = source;
    this.reason = reason;
  }
}

/**
 * Error codes with which the document endpoints refuse an update's content
 * (HTTP 422). A 403 is an authority answer and never one of these.
 */
const SERVER_UPDATE_REJECTION_CODES: ReadonlySet<string> = new Set([
  'UPDATE_REJECTED',
  'PROTECTED_WORKSPACE_ROOT_VIOLATION',
]);

/** A document-endpoint HTTP failure that refused the update itself. */
export function isServerUpdateRejection(
  error: unknown,
): error is { readonly status: 422; readonly code: string } {
  return (
    error !== null &&
    typeof error === 'object' &&
    'status' in error &&
    error.status === 422 &&
    'code' in error &&
    typeof error.code === 'string' &&
    SERVER_UPDATE_REJECTION_CODES.has(error.code)
  );
}

/**
 * Reasons that can mean the server lacks local history the refused update
 * builds on (an update that names a parent the server never received is
 * refused as invalid content), rather than that the content itself is
 * forbidden. Such a refusal may be repaired by first sending what the server
 * is missing. A protected, unknown or incompatible root, an oversized update,
 * or the client's own pre-send check cannot be repaired that way.
 */
const MISSING_HISTORY_REASONS: ReadonlySet<string> = new Set([
  'UPDATE_REJECTED',
  'INVALID_WORKSPACE_UPDATE',
  'malformed',
]);

/** Whether sending the server what it is missing may make the refused update apply. */
export function mayLackServerHistory(
  error: DocumentUpdateRejectedError,
): boolean {
  return (
    error.source === 'server' &&
    error.reason !== null &&
    MISSING_HISTORY_REASONS.has(error.reason)
  );
}
