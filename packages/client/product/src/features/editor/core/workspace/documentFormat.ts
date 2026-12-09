/**
 * Which format the server holds a document in, as this device last learned
 * it. The SERVER is authoritative: a v3 hello on a compact document is closed
 * `4426 'document format compact'`, a v4 hello on a Yjs one `4427`, and the
 * editor reopens the document on the other store and remembers the answer
 * here so the next open goes straight to the right protocol.
 *
 * Owner: the editor's document open path (`WorkspaceRealtimeProvider`).
 * Memory first, then `localStorage` (per document id, survives a reload);
 * an unknown document falls back to the process default
 * (`defaultWorkspaceBackend`, set from `VITE_DOCUMENT_STORE`), which is only
 * a first guess the server corrects.
 */
import {
  defaultWorkspaceBackend,
  type WorkspaceBackend,
} from '@repo/workspace';

const STORAGE_PREFIX = 'crystal.documentFormat.';
const remembered = new Map<string, WorkspaceBackend>();

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** The format the server last reported for `documentId`, or `null`. */
export function rememberedDocumentFormat(
  documentId: string,
): WorkspaceBackend | null {
  const known = remembered.get(documentId);
  if (known) return known;
  try {
    const stored = storage()?.getItem(STORAGE_PREFIX + documentId);
    if (stored === 'yjs' || stored === 'compact') {
      remembered.set(documentId, stored);
      return stored;
    }
  } catch {
    // Storage blocked: the server corrects the guess on connect.
  }
  return null;
}

/** The format to open `documentId` with: the server's last answer, else the configured default. */
export function documentFormatFor(documentId: string): WorkspaceBackend {
  return rememberedDocumentFormat(documentId) ?? defaultWorkspaceBackend();
}

/** Record the server's answer. */
export function rememberDocumentFormat(
  documentId: string,
  format: WorkspaceBackend,
): void {
  remembered.set(documentId, format);
  try {
    storage()?.setItem(STORAGE_PREFIX + documentId, format);
  } catch {
    // Memory still holds it for this session.
  }
}

/** @internal Tests only. */
export function __forgetDocumentFormats(): void {
  for (const id of remembered.keys()) {
    try {
      storage()?.removeItem(STORAGE_PREFIX + id);
    } catch {
      // ignore
    }
  }
  remembered.clear();
}
