import { pageSeatAfter, splitPageOperations } from '../../src/reconcile/state';
import type { SyncPropertyBag } from '../../src/properties';
import type {
  SyncDocumentCreated,
  SyncDocumentCreatedPage,
  SyncDocumentDrop,
  SyncDocumentFile,
  SyncDocumentNode,
  SyncDocumentOperation,
  SyncDocumentPage,
  SyncDocumentPageOperation,
  SyncDocumentPort,
} from '../../src/session/documentPort';
import type { SyncWritePhase } from '../../src/protocol';

/** The page every one-page case sits on, so a test only names pages when it is about them. */
export const DOC_PAGE = 'doc-page';

export interface FakeDocument {
  readonly port: SyncDocumentPort;
  /** One entry per `applyOperations` call — the undo entries a real document grows. */
  readonly commits: {
    label: string;
    pageOperations: readonly SyncDocumentPageOperation[];
    operations: readonly SyncDocumentOperation[];
    phase: SyncWritePhase;
  }[];
  node(id: string): SyncDocumentNode | undefined;
  nodes(): readonly SyncDocumentNode[];
  pages(): readonly SyncDocumentPage[];
  setFile(file: SyncDocumentFile | null): void;
  /** A person changing something in Crystal, with no client involved. */
  edit(id: string, properties: SyncPropertyBag): void;
  /** A person drawing something in Crystal, with no client involved. */
  add(node: SyncDocumentNode): void;
  /** A person deleting something in Crystal, with no client involved. */
  remove(id: string): void;
  /** A person dragging something into a different container in Crystal. */
  move(id: string, parentId: string | null): void;
  /** A person making a page in Crystal, with no client involved. */
  addPage(id: string, name: string): void;
  /** A person removing a page in Crystal — its content goes with it. */
  removePage(id: string): void;
  /** A person renaming a page in Crystal. */
  renamePage(id: string, name: string): void;
  /**
   * This node is still on its page, but the reader can no longer describe it —
   * an angular gradient painted onto it, say. Pass `null` to make it readable
   * again.
   */
  refuseToRead(id: string, detail: string | null): void;
  /** A person moving something in Crystal with the pointer still down. */
  drag(id: string, properties: SyncPropertyBag): void;
  /** That pointer coming up — the gesture ends and what it left stands. */
  endDrag(): void;
  /** That pointer coming up on a gesture that was CANCELLED — nothing stands. */
  cancelDrag(): void;
  readonly observerCount: number;
  /** How many times the session abandoned a gesture on this document. */
  readonly abandoned: number;
}

export function fakeDocument(
  seed: readonly SyncDocumentNode[],
  file: SyncDocumentFile | null = { id: 'doc-file', name: 'Crystal document' },
  seedPages: readonly SyncDocumentPage[] = [{ id: DOC_PAGE, name: 'Page 1', index: 0 }],
): FakeDocument {
  const byId = new Map(seed.map((node) => [node.id, node]));
  let pageList: SyncDocumentPage[] = seedPages.map((page) => ({ ...page }));
  /** Nodes a page still holds that this reader refuses, by id. */
  const unreadable = new Map<string, SyncDocumentDrop>();
  const commits: FakeDocument['commits'] = [];
  const observers = new Set<(phase: SyncWritePhase) => void>();
  /** How many times a gesture was abandoned, so a test can say it happened. */
  let abandoned = 0;
  let openFile = file;
  let minted = 0;
  let mintedPages = 0;

  const announce = (phase: SyncWritePhase = 'settle'): void => {
    // A copy, because an observer is free to unsubscribe while being told.
    for (const observer of [...observers]) observer(phase);
  };

  /**
   * Renumber in ARRAY order, which is the order.
   *
   * Deliberately not a sort by the stored `index`: a page just spliced into
   * position still carries the index it had where it came from, so sorting would
   * put it straight back and a reorder would silently do nothing.
   */
  const renumberPages = (): void => {
    pageList = pageList.map((page, index) => (page.index === index ? page : { ...page, index }));
  };

  /**
   * Dense 0..n-1 per parent, so an insert or a removal leaves a real order.
   *
   * Grouped by `parentId ?? pageId`, because a node with no parent is a direct
   * child of its PAGE — grouping every parentless node together would rank the
   * top level of every page as though it were one page's.
   */
  const renumber = (): void => {
    const byParent = new Map<string, SyncDocumentNode[]>();
    for (const node of byId.values()) {
      const parent = node.parentId ?? node.pageId;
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

  const dropPage = (pageId: string): void => {
    const at = pageList.findIndex((page) => page.id === pageId);
    if (at < 0) return;
    pageList.splice(at, 1);
    // A page takes its content with it, exactly as both real hosts do.
    for (const node of [...byId.values()]) {
      if (node.pageId === pageId) byId.delete(node.id);
    }
    renumberPages();
  };

  const insertPageAfter = (page: SyncDocumentPage, after: string | null): void => {
    // The shipped seat rule, not a restatement of it — the same function every
    // real applier uses, so this fake cannot agree with a port that is wrong.
    const at = pageSeatAfter(pageList.map((candidate) => candidate.id), page.id, after);
    pageList.splice(at, 0, page);
    renumberPages();
  };

  return {
    commits,
    node: (id) => byId.get(id),
    nodes: () => [...byId.values()],
    pages: () => pageList.map((page) => ({ ...page })),
    setFile(next) {
      openFile = next;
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
    addPage(id, name) {
      insertPageAfter({ id, name, index: pageList.length }, pageList[pageList.length - 1]?.id ?? null);
      announce();
    },
    removePage(id) {
      dropPage(id);
      announce();
    },
    renamePage(id, name) {
      const at = pageList.findIndex((candidate) => candidate.id === id);
      if (at >= 0) pageList[at] = { ...pageList[at]!, name };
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
    drag(id, properties) {
      const node = byId.get(id);
      if (node) byId.set(id, { ...node, properties: { ...node.properties, ...properties } });
      // The document has moved AND the hand is still down. A real Crystal
      // gesture does not write at all until it settles — the preview lives
      // outside the document — but from the port's side the two are one fact:
      // what `read()` reports has changed, and the phase says the hand has not
      // stopped.
      announce('live');
    },
    endDrag() {
      announce('settle');
    },
    cancelDrag() {
      announce('settle');
    },
    get observerCount() {
      return observers.size;
    },
    get abandoned() {
      return abandoned;
    },
    port: {
      file: () => openFile,
      read: () => ({
        pages: pageList.map((page) => ({ ...page })),
        nodes: [...byId.values()].filter((node) => !unreadable.has(node.id)),
        dropped: [...unreadable.values()],
      }),
      applyOperations: async (label, pageOperations, operations, phase) => {
        commits.push({ label, pageOperations, operations, phase });
        const created: SyncDocumentCreated[] = [];
        const createdPages: SyncDocumentCreatedPage[] = [];
        // A `ref` may name a node — or a page — created earlier in this same
        // batch, so the resolution tables are built as the batch is applied.
        const realOf = new Map<string, string>();
        const realPageOf = new Map<string, string>();
        const resolve = (key: string | null): string | null =>
          key === null ? null : (realOf.get(key) ?? key);
        const resolvePage = (key: string): string => realPageOf.get(key) ?? key;

        /** An operation names a NEIGHBOUR; this document turns it into a position. */
        const indexAfter = (pageId: string, parentId: string | null, after: string | null): number => {
          if (after === null) return 0;
          const siblings = [...byId.values()]
            .filter((node) => node.pageId === pageId && node.parentId === parentId)
            .sort((left, right) => left.index - right.index);
          const at = siblings.findIndex((node) => node.id === after);
          return at < 0 ? 0 : at + 1;
        };

        const applyPages = (phase: readonly SyncDocumentPageOperation[]): void => {
          for (const operation of phase) {
            switch (operation.kind) {
              case 'create-page': {
                const id = `doc-page-${++mintedPages}`;
                realPageOf.set(operation.ref, id);
                createdPages.push({ ref: operation.ref, pageId: id });
                insertPageAfter(
                  { id, name: operation.name, index: 0 },
                  operation.after === null ? null : resolvePage(operation.after),
                );
                break;
              }
              case 'delete-page':
                dropPage(operation.pageId);
                break;
              case 'rename-page': {
                const at = pageList.findIndex((candidate) => candidate.id === operation.pageId);
                if (at >= 0) pageList[at] = { ...pageList[at]!, name: operation.name };
                break;
              }
              case 'move-page': {
                const at = pageList.findIndex((candidate) => candidate.id === operation.pageId);
                if (at < 0) break;
                const [page] = pageList.splice(at, 1);
                insertPageAfter(page!, operation.after === null ? null : resolvePage(operation.after));
                break;
              }
            }
          }
        };

        // The port's three phases, split by the one implementation of the rule.
        const phased = splitPageOperations(pageOperations);
        applyPages(phased.before);

        for (const operation of operations) {
          switch (operation.kind) {
            case 'create': {
              const pageId = resolvePage(operation.pageId);
              // A page this frame could not make: the content on it is already
              // cut and named upstream, so there is nothing to do here.
              if (!pageList.some((page) => page.id === pageId)) break;
              const id = `doc-${++minted}`;
              realOf.set(operation.ref, id);
              created.push({ ref: operation.ref, nodeId: id });
              const parentId = resolve(operation.parentId);
              // Half a place, so a later sibling still sorts behind it.
              const at = indexAfter(pageId, parentId, resolve(operation.after));
              byId.set(id, {
                id,
                pageId,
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
              const pageId = resolvePage(operation.pageId);
              const parentId = resolve(operation.parentId);
              byId.set(node.id, {
                ...node,
                pageId,
                parentId,
                index: indexAfter(pageId, parentId, resolve(operation.after)) - 0.5,
              });
              break;
            }
            case 'update': {
              const node = byId.get(operation.nodeId);
              if (node) byId.set(node.id, { ...node, properties: { ...node.properties, ...operation.properties } });
              break;
            }
          }
        }

        applyPages(phased.after);
        renumber();
        // A real document tells its observers about OUR writes too, and the
        // session depends on hearing them: they are what moves the baseline.
        announce();
        return { nodes: created, pages: createdPages };
      },
      abandonLive: () => {
        // A live application here is the same write as a settled one — this fake
        // has no undo stack to keep out of — so there is nothing to put back.
        // The COUNT is what a test asserts on: a session that forgot to abandon
        // a gesture would leave this at zero.
        abandoned += 1;
      },
      observe: (onChanged) => {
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
    pageId?: string;
    parentId?: string | null;
    index?: number;
    properties?: SyncPropertyBag;
  } = {},
): SyncDocumentNode {
  return {
    id,
    pageId: options.pageId ?? DOC_PAGE,
    kind: options.kind ?? 'rect',
    parentId: options.parentId ?? null,
    index: options.index ?? 0,
    properties: { name: id, x: 0, y: 0, ...options.properties },
  };
}
