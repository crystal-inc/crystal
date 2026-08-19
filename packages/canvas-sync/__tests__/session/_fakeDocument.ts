import type {
  SyncDocumentMove,
  SyncDocumentNode,
  SyncDocumentPage,
  SyncDocumentPort,
} from '../../src/session/documentPort';

export interface FakeDocument {
  readonly port: SyncDocumentPort;
  /** One entry per `applyMoves` call — the undo entries a real document would grow. */
  readonly commits: { label: string; moves: readonly SyncDocumentMove[] }[];
  node(id: string): SyncDocumentNode | undefined;
  setPage(page: SyncDocumentPage | null): void;
}

export function fakeDocument(
  nodes: readonly SyncDocumentNode[],
  page: SyncDocumentPage | null = { id: 'doc-page', name: 'Page 1' },
): FakeDocument {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const commits: { label: string; moves: readonly SyncDocumentMove[] }[] = [];
  let activePage = page;

  return {
    commits,
    node: (id) => byId.get(id),
    setPage(next) {
      activePage = next;
    },
    port: {
      activePage: () => activePage,
      readPage: (pageId) => (pageId === activePage?.id ? [...byId.values()] : []),
      applyMoves: async (_pageId, label, moves) => {
        commits.push({ label, moves });
        for (const move of moves) {
          const node = byId.get(move.nodeId);
          if (node) byId.set(move.nodeId, { ...node, x: move.x, y: move.y });
        }
      },
    },
  };
}
