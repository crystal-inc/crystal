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
  /** A person moving something in Crystal, with no client involved. */
  edit(id: string, x: number, y: number): void;
  readonly observerCount: number;
}

export function fakeDocument(
  nodes: readonly SyncDocumentNode[],
  page: SyncDocumentPage | null = { id: 'doc-page', name: 'Page 1' },
): FakeDocument {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const commits: { label: string; moves: readonly SyncDocumentMove[] }[] = [];
  const observers = new Set<() => void>();
  let activePage = page;

  const announce = (): void => {
    // A copy, because an observer is free to unsubscribe while being told.
    for (const observer of [...observers]) observer();
  };

  return {
    commits,
    node: (id) => byId.get(id),
    setPage(next) {
      activePage = next;
    },
    edit(id, x, y) {
      const node = byId.get(id);
      if (node) byId.set(id, { ...node, x, y });
      announce();
    },
    get observerCount() {
      return observers.size;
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
        // A real document tells its observers about OUR writes too, and the
        // session depends on hearing them: they are what moves the baseline.
        announce();
      },
      observe: (_pageId, onChanged) => {
        observers.add(onChanged);
        return () => observers.delete(onChanged);
      },
    },
  };
}
