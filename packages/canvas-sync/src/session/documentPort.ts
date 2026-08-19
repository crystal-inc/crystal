/**
 * What the session needs from Crystal's document, and nothing more.
 *
 * The session is the trust boundary's inner half: it turns validated protocol
 * messages into a bounded set of document intents. Keeping that contract this
 * small is what lets the whole chain be driven by a fake client in a test while
 * the real adapter speaks to a live `WorkspaceDoc`.
 */

export interface SyncDocumentPage {
  readonly id: string;
  readonly name: string;
}

/** One element of a Crystal page, in the same vocabulary a client reports. */
export interface SyncDocumentNode {
  readonly id: string;
  readonly kind: string;
  readonly name: string;
  readonly x: number;
  readonly y: number;
}

export interface SyncDocumentMove {
  readonly nodeId: string;
  readonly x: number;
  readonly y: number;
}

export interface SyncDocumentPort {
  /** The page a pairing binds to, or `null` when no document is open. */
  activePage(): SyncDocumentPage | null;
  /** The page's elements right now. */
  readPage(pageId: string): readonly SyncDocumentNode[];
  /**
   * Apply every move as EXACTLY ONE labeled undo entry.
   *
   * One incoming frame is one user action on the other side, so it has to be one
   * step back on this one. An implementation that loops and writes per node is
   * wrong even though it produces the same positions.
   */
  applyMoves(pageId: string, label: string, moves: readonly SyncDocumentMove[]): Promise<void>;
}
