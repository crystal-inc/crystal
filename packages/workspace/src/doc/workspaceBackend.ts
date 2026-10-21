/**
 * Which store backs a `WorkspaceDoc`:
 *
 * - `'yjs'` — the production default: one Y.Doc holds the whole document.
 * - `'compact'` — the compact, server-ordered property store
 *   (`@repo/engine/compact`, plan stage S4): pages, page groups, nodes and
 *   tokens are compact entities; text bodies are per-node Y.Docs; resources
 *   (images, fonts, plugin data, ledgers) stay in a small resource Y.Doc.
 *   Behind a flag until the batch protocol (v4) ships.
 *
 * A document's backend is chosen when it is opened: `WorkspaceDocOptions.backend`
 * when given, else the process default set here. The product composition sets
 * the default from its runtime configuration; nothing changes it implicitly.
 */
export type WorkspaceBackend = 'yjs' | 'compact';

let defaultBackend: WorkspaceBackend = 'yjs';

/** Set the backend documents open with when their options do not say. */
export function configureWorkspaceBackend(backend: WorkspaceBackend): void {
  defaultBackend = backend;
}

export function defaultWorkspaceBackend(): WorkspaceBackend {
  return defaultBackend;
}
