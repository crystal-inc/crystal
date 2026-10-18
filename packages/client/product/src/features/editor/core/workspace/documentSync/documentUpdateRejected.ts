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
