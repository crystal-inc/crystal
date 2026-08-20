import type { SyncPropertyBag } from '../../src/properties';
import type {
  SyncDocumentCreated,
  SyncDocumentDrop,
  SyncDocumentNode,
  SyncDocumentOperation,
  SyncDocumentPage,
  SyncDocumentPort,
} from '../../src/session/documentPort';

export interface FakeDocument {
  readonly port: SyncDocumentPort;
  /** One entry per `applyOperations` call — the undo entries a real document grows. */
  readonly commits: { label: string; operations: readonly SyncDocumentOperation[] }[];
  node(id: string): SyncDocumentNode | undefined;
  nodes(): readonly SyncDocumentNode[];
  setPage(page: SyncDocumentPage | null): void;
  /** A person changing something in Crystal, with no client involved. */
  edit(id: string, properties: SyncPropertyBag): void;
  /** A person drawing something in Crystal, with no client involved. */
  add(node: SyncDocumentNode): void;
  /** A person deleting something in Crystal, with no client involved. */
  remove(id: string): void;
  /** A person dragging something into a different container in Crystal. */
  move(id: string, parentId: string | null): void;
  /**
   * This node is still on the page, but the reader can no longer describe it —
   * an angular gradient painted onto it, say. Pass `null` to make it readable
   * again.
   */
  refuseToRead(id: string, detail: string | null): void;
  readonly observerCount: number;
}

export function fakeDocument(
  seed: readonly SyncDocumentNode[],
  page: SyncDocumentPage | null = { id: 'doc-page', name: 'Page 1' },
): FakeDocument {
  const byId = new Map(seed.map((node) => [node.id, node]));
  /** Nodes the page still holds that this reader refuses, by id. */
  const unreadable = new Map<string, SyncDocumentDrop>();
  const commits: { label: string; operations: readonly SyncDocumentOperation[] }[] = [];
  const observers = new Set<() => void>();
  let activePage = page;
  let minted = 0;

  const announce = (): void => {
    // A copy, because an observer is free to unsubscribe while being told.
    for (const observer of [...observers]) observer();
  };

  /** Dense 0..n-1 per parent, so an insert or a removal leaves a real order. */
  const renumber = (): void => {
    const byParent = new Map<string, SyncDocumentNode[]>();
    for (const node of byId.values()) {
      const parent = node.parentId ?? '';
      const siblings = byParent.get(parent);
      if (siblings === undefined) byParent.set(parent, [node]);
      else siblings.push(node);
    }
    for (const siblings of byParent.values()) {
      [...siblings]
        .sort((left, right) => left.index - right.index)
        .forEach((node, index) => byId.set(node.id, { ...node, index }));
    }
  };

  const descendants = (id: string): string[] => {
    const going = [id];
    for (let cursor = 0; cursor < going.length; cursor += 1) {
      for (const node of byId.values()) {
        if (node.parentId === going[cursor] && !going.includes(node.id)) going.push(node.id);
      }
    }
    return going;
  };

  return {
    commits,
    node: (id) => byId.get(id),
    nodes: () => [...byId.values()],
    setPage(next) {
      activePage = next;
    },
    edit(id, properties) {
      const node = byId.get(id);
      if (node) byId.set(id, { ...node, properties: { ...node.properties, ...properties } });
      announce();
    },
    add(node) {
      byId.set(node.id, node);
      renumber();
      announce();
    },
    remove(id) {
      for (const going of descendants(id)) byId.delete(going);
      renumber();
      announce();
    },
    move(id, parentId) {
      const node = byId.get(id);
      // Last among its new siblings, which is where a drag drops something.
      if (node) byId.set(id, { ...node, parentId, index: Number.MAX_SAFE_INTEGER });
      renumber();
      announce();
    },
    refuseToRead(id, detail) {
      if (detail === null) unreadable.delete(id);
      else {
        const node = byId.get(id);
        unreadable.set(id, {
          nodeId: id,
          kind: node?.kind ?? 'rect',
          name: typeof node?.properties.name === 'string' ? node.properties.name : id,
          reason: 'UnreadableProperty',
          detail,
        });
      }
      announce();
    },
    get observerCount() {
      return observers.size;
    },
    port: {
      activePage: () => activePage,
      readPage: (pageId) =>
        pageId === activePage?.id
          ? { nodes: [...byId.values()].filter((node) => !unreadable.has(node.id)), dropped: [...unreadable.values()] }
          : { nodes: [], dropped: [] },
      applyOperations: async (_pageId, label, operations) => {
        commits.push({ label, operations });
        const created: SyncDocumentCreated[] = [];
        // A `ref` may name a node created earlier in this same batch, so the
        // resolution table is built as the batch is applied.
        const realOf = new Map<string, string>();
        const resolve = (key: string | null): string | null =>
          key === null ? null : (realOf.get(key) ?? key);

        /** An operation names a NEIGHBOUR; this page turns it into a position. */
        const indexAfter = (parentId: string | null, after: string | null): number => {
          if (after === null) return 0;
          const siblings = [...byId.values()]
            .filter((node) => node.parentId === parentId)
            .sort((left, right) => left.index - right.index);
          const at = siblings.findIndex((node) => node.id === after);
          return at < 0 ? 0 : at + 1;
        };

        for (const operation of operations) {
          switch (operation.kind) {
            case 'create': {
              const id = `doc-${++minted}`;
              realOf.set(operation.ref, id);
              created.push({ ref: operation.ref, nodeId: id });
              const parentId = resolve(operation.parentId);
              // Half a place, so a later sibling still sorts behind it.
              const at = indexAfter(parentId, resolve(operation.after));
              byId.set(id, {
                id,
                kind: operation.nodeKind,
                parentId,
                index: at - 0.5,
                properties: { ...operation.properties },
              });
              break;
            }
            case 'delete':
              for (const id of descendants(operation.nodeId)) byId.delete(id);
              break;
            case 'place': {
              const node = byId.get(operation.nodeId);
              if (node === undefined) break;
              const parentId = resolve(operation.parentId);
              byId.set(node.id, { ...node, parentId, index: indexAfter(parentId, resolve(operation.after)) - 0.5 });
              break;
            }
            case 'update': {
              const node = byId.get(operation.nodeId);
              if (node) byId.set(node.id, { ...node, properties: { ...node.properties, ...operation.properties } });
              break;
            }
          }
        }
        renumber();
        // A real document tells its observers about OUR writes too, and the
        // session depends on hearing them: they are what moves the baseline.
        announce();
        return created;
      },
      observe: (_pageId, onChanged) => {
        observers.add(onChanged);
        return () => observers.delete(onChanged);
      },
    },
  };
}

/** A document node with the boilerplate filled in. */
export function documentNode(
  id: string,
  options: {
    kind?: string;
    parentId?: string | null;
    index?: number;
    properties?: SyncPropertyBag;
  } = {},
): SyncDocumentNode {
  return {
    id,
    kind: options.kind ?? 'rect',
    parentId: options.parentId ?? null,
    index: options.index ?? 0,
    properties: { name: id, x: 0, y: 0, ...options.properties },
  };
}
