import type { ProgramDefinition } from '@repo/paint';
import { PersistentMap } from '@repo/shared';
import { documentPrograms, parentKey } from '../model/document';
import { programsById } from '../model/programs';
import type {
  CrystalDocument,
  CrystalNode,
  CrystalPage,
  CrystalTokenSet,
  ParentKey,
} from '../model/types';
import type { CrystalPatch } from './patch';
import { reorderedSiblings } from './reorder';

/** Mutable working copy; frozen back into a CrystalDocument once at the end. */
class Draft {
  readonly nodes: PersistentMap<string, CrystalNode>;
  /** The document's own lists until an op changes one: `siblings` makes a list the draft's. */
  readonly childOrder: Map<ParentKey, readonly string[]>;
  private readonly ownLists = new Map<ParentKey, string[]>();
  pages: CrystalPage[];
  tokenSets: CrystalTokenSet[];
  themeGroups: CrystalDocument['themeGroups'];
  readonly programs: Map<string, ProgramDefinition>;
  baseFontSize: number;

  constructor(doc: CrystalDocument) {
    this.nodes = new PersistentMap(doc.nodes);
    this.childOrder = new Map(doc.childOrder);
    this.pages = [...doc.pages];
    this.tokenSets = doc.tokenSets.map((set) => ({
      ...set,
      tokens: [...set.tokens],
    }));
    this.themeGroups = doc.themeGroups;
    this.programs = new Map(documentPrograms(doc));
    this.baseFontSize = doc.baseFontSize;
  }

  /** The list of `key`, to change in place. */
  siblings(key: ParentKey): string[] {
    const held = this.childOrder.get(key);
    let list = this.ownLists.get(key);
    if (!list || list !== held) {
      list = [...(held ?? [])];
      this.ownLists.set(key, list);
      this.childOrder.set(key, list);
    }
    return list;
  }

  insertAt(key: ParentKey, id: string, index: number): void {
    const list = this.siblings(key);
    const at = Math.max(0, Math.min(index, list.length));
    list.splice(at, 0, id);
  }

  detach(node: CrystalNode): void {
    const key = parentKey(node.pageId, node.parentId);
    const at = this.childOrder.get(key)?.indexOf(node.id) ?? -1;
    if (at !== -1) this.siblings(key).splice(at, 1);
  }

  removeSubtree(id: string): void {
    const node = this.nodes.get(id);
    if (!node) return;
    this.detach(node);
    const stack = [id];
    while (stack.length) {
      const current = stack.pop()!;
      for (const child of this.childOrder.get(`node:${current}`) ?? [])
        stack.push(child);
      this.childOrder.delete(`node:${current}`);
      this.nodes.delete(current);
    }
  }

  /** Re-stamps `pageId` on a subtree after a cross-page move. */
  restampPage(id: string, pageId: string): void {
    const stack = [id];
    while (stack.length) {
      const current = stack.pop()!;
      const node = this.nodes.get(current);
      if (node && node.pageId !== pageId)
        this.nodes.set(current, { ...node, pageId });
      for (const child of this.childOrder.get(`node:${current}`) ?? [])
        stack.push(child);
    }
  }

  freeze(): CrystalDocument {
    for (const [key, list] of this.childOrder)
      if (list.length === 0) this.childOrder.delete(key);
    return {
      version: 1,
      baseFontSize: this.baseFontSize,
      tokenSets: this.tokenSets,
      themeGroups: this.themeGroups,
      programs: programsById(this.programs.values()),
      pages: this.pages,
      nodes: this.nodes.snapshot(),
      childOrder: this.childOrder,
    };
  }
}

export function applyPatchToModel(
  doc: CrystalDocument,
  patch: CrystalPatch,
): CrystalDocument {
  const draft = new Draft(doc);
  for (const op of patch) {
    switch (op.op) {
      case 'baseFontSize':
        draft.baseFontSize = op.value;
        break;
      case 'page':
        if (op.action === 'add') {
          if (!draft.pages.some((p) => p.id === op.id))
            draft.pages.splice(
              Math.max(0, Math.min(op.index, draft.pages.length)),
              0,
              {
                id: op.id,
                name: op.name,
                ...(op.role ? { role: op.role } : {}),
              },
            );
        } else if (op.action === 'remove') {
          draft.pages = draft.pages.filter((p) => p.id !== op.id);
          for (const root of [...(draft.childOrder.get(`page:${op.id}`) ?? [])])
            draft.removeSubtree(root);
        } else {
          draft.pages = draft.pages.map((p) =>
            p.id === op.id ? { ...p, name: op.name } : p,
          );
        }
        break;
      case 'add': {
        if (draft.nodes.has(op.node.id)) break;
        const parentExists =
          op.node.parentId === null
            ? draft.pages.some((p) => p.id === op.node.pageId)
            : draft.nodes.has(op.node.parentId);
        if (!parentExists) break;
        draft.nodes.set(op.node.id, op.node);
        draft.insertAt(
          parentKey(op.node.pageId, op.node.parentId),
          op.node.id,
          op.index,
        );
        break;
      }
      case 'remove':
        draft.removeSubtree(op.id);
        break;
      case 'set': {
        const node = draft.nodes.get(op.id);
        if (!node) break;
        const attrs: Record<string, unknown> = { ...node.attrs, ...op.attrs };
        for (const key of op.unset) delete attrs[key];
        draft.nodes.set(op.id, {
          ...node,
          attrs: attrs as CrystalNode['attrs'],
        });
        break;
      }
      case 'text': {
        const node = draft.nodes.get(op.id);
        if (node && node.type === 'text')
          draft.nodes.set(op.id, { ...node, text: op.doc });
        break;
      }
      case 'move': {
        const node = draft.nodes.get(op.id);
        if (!node) break;
        // refuse a move into the node's own subtree
        let cursor = op.parentId;
        let cyclic = false;
        while (cursor !== null) {
          if (cursor === op.id) {
            cyclic = true;
            break;
          }
          cursor = draft.nodes.get(cursor)?.parentId ?? null;
        }
        if (cyclic) break;
        const parentExists =
          op.parentId === null
            ? draft.pages.some((p) => p.id === op.pageId)
            : draft.nodes.has(op.parentId);
        if (!parentExists) break;
        draft.detach(node);
        draft.nodes.set(op.id, {
          ...node,
          pageId: op.pageId,
          parentId: op.parentId,
        });
        draft.insertAt(parentKey(op.pageId, op.parentId), op.id, op.index);
        if (node.pageId !== op.pageId) draft.restampPage(op.id, op.pageId);
        break;
      }
      case 'reorder': {
        const key = parentKey(op.pageId, op.parentId);
        draft.childOrder.set(
          key,
          reorderedSiblings(draft.siblings(key), op.order),
        );
        break;
      }
      case 'tokenSet':
        if (op.action === 'add') {
          if (!draft.tokenSets.some((s) => s.id === op.set.id))
            draft.tokenSets.splice(
              Math.max(0, Math.min(op.index, draft.tokenSets.length)),
              0,
              { ...op.set, tokens: [...op.set.tokens] },
            );
        } else if (op.action === 'remove') {
          draft.tokenSets = draft.tokenSets.filter((s) => s.id !== op.id);
        } else if (op.action === 'update') {
          draft.tokenSets = draft.tokenSets.map((s) =>
            s.id === op.id
              ? { ...s, name: op.name ?? s.name, status: op.status ?? s.status }
              : s,
          );
        } else {
          // Unknown ids in `order` are ignored; a set missing from `order` is appended, keeping
          // its position relative to the other appended sets.
          const ordered = op.order
            .map((id) => draft.tokenSets.find((s) => s.id === id))
            .filter((s): s is CrystalTokenSet => s !== undefined);
          const orderedIds = new Set(ordered.map((s) => s.id));
          const missing = draft.tokenSets.filter((s) => !orderedIds.has(s.id));
          draft.tokenSets = [...ordered, ...missing];
        }
        break;
      case 'token': {
        const set = draft.tokenSets.find((s) => s.id === op.setId);
        if (!set) break;
        const rest = set.tokens.filter(
          (t) => t.path !== (op.action === 'set' ? op.token.path : op.path),
        );
        const tokens =
          op.action === 'set'
            ? [...rest, op.token].sort((a, b) =>
                a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
              )
            : rest;
        draft.tokenSets = draft.tokenSets.map((s) =>
          s.id === op.setId ? { ...s, tokens } : s,
        );
        break;
      }
      case 'themes':
        draft.themeGroups = op.groups;
        break;
      case 'program':
        if (op.action === 'remove') draft.programs.delete(op.id);
        else draft.programs.set(op.id, op.definition);
        break;
    }
  }
  return draft.freeze();
}
