import {
  applyPatchToModel,
  baseNodeFromCrystalNode,
  childrenOf,
  diff,
  parentKey,
  parse,
  type CrystalDocument,
  type CrystalNode,
  type CrystalPatch,
  type CrystalPatchOp,
} from '@repo/crystal-format';
import { canAcceptChild, type BaseNode } from '@repo/engine/nodes';
import type { AutocompleteShape, CompletionVerdict, RejectedCompletion } from '../types';
import type { WindowView } from '../window/windowDocument';
import { boxOf, boxesOverlap } from './collisions';

export const MAX_ADDED_NODES = 64;
export const MAX_SET_OPS = 8;

export interface ValidationInput {
  readonly shape: AutocompleteShape;
  readonly window: WindowView;
  readonly candidateText: string;
  /** `nodeId:attr` pairs the user authored this session — a model may not overwrite them. */
  readonly authored: ReadonlySet<string>;
  /**
   * The insert hole's parent (`InsertRequest.parentId`); ignored for edit. When given, every
   * top-level add must land in exactly this parent — the one case the text alone cannot decide.
   */
  readonly parentId?: string | null;
}

const ALLOWED_OPS: Record<AutocompleteShape, ReadonlySet<CrystalPatchOp['op']>> = {
  insert: new Set<CrystalPatchOp['op']>(['add', 'set']),
  edit: new Set<CrystalPatchOp['op']>(['set']),
};

const reject = (reason: RejectedCompletion['reason'], detail?: string): RejectedCompletion => ({ kind: 'rejected', reason, detail });

function isAutoLayout(parent: CrystalNode | undefined): boolean {
  return parent !== undefined && typeof parent.attrs.layout === 'string';
}

function engineNode(node: CrystalNode): BaseNode | null {
  const converted = baseNodeFromCrystalNode(node);
  return converted.diagnostics.length === 0 ? converted.node : null;
}

/**
 * An insert hole opens right after the LAST child of one sibling list, so everything a completion
 * adds at top level lands in that one list, after every sibling the window already had. A
 * completion that closes its parent early ("`</Frame>` then new siblings") lands its nodes in an
 * enclosing list in front of that list's remaining window siblings — or in a second list — and is
 * out of the window it was given. When the focus parent is itself the last child of its own parent,
 * a completion that closes it and continues is text-identical to an insertion at the enclosing
 * list's end; only the request's anchor (`anchorParentId`) tells the two apart.
 */
function escapesHole(
  view: WindowView,
  candidateDoc: CrystalDocument,
  topAdds: readonly CrystalNode[],
  anchorParentId: string | null | undefined,
): string | null {
  if (anchorParentId !== undefined) {
    const stray = topAdds.find((node) => node.parentId !== anchorParentId);
    if (stray) return stray.id;
  }
  const keys = new Set(topAdds.map((node) => parentKey(node.pageId, node.parentId)));
  if (keys.size > 1) return topAdds[0]!.id;
  const [key] = keys;
  if (key === undefined) return null;
  let seenAdd = false;
  for (const id of childrenOf(candidateDoc, key)) {
    const isWindowNode = view.doc.nodes.has(id);
    if (seenAdd && isWindowNode) return id;
    if (!isWindowNode) seenAdd = true;
  }
  return null;
}

export function validateCompletion(input: ValidationInput): CompletionVerdict {
  const parsed = parse(input.candidateText, { mode: 'lenient' });
  if (parsed.diagnostics.some((d) => d.code === 'syntax' || d.code === 'structure')) return reject('unparseable', parsed.diagnostics[0]?.message);
  // Lenient parsing DROPS an invalid value, and against the window a dropped attribute diffs as an
  // `unset` — it would silently reset what the user had. A malformed value is the model's error.
  const invalid = parsed.diagnostics.find((d) => d.code === 'invalid-attr');
  if (invalid) return reject('invalid-attrs', invalid.nodeId ?? invalid.message);
  const candidateDoc: CrystalDocument = parsed.doc;
  const windowDoc = input.window.doc;
  const patch = diff(windowDoc, candidateDoc);

  const added = new Set<string>();
  for (const op of patch) if (op.op === 'add') added.add(op.node.id);
  const known = (id: string): boolean => input.window.includedIds.has(id) || added.has(id);

  const allowed = ALLOWED_OPS[input.shape];
  for (const op of patch) {
    if (!allowed.has(op.op)) return reject('forbidden-op', op.op);
    if (op.op === 'set' && !known(op.id)) return reject('out-of-window', op.id);
    if (op.op === 'add') {
      const parentId = op.node.parentId;
      if (parentId !== null && !known(parentId)) return reject('out-of-window', parentId);
      if (!windowDoc.pages.some((p) => p.id === op.node.pageId)) return reject('out-of-window', op.node.pageId);
    }
  }
  const topAdds = patch.flatMap((op) => (op.op === 'add' && (op.node.parentId === null || !added.has(op.node.parentId)) ? [op.node] : []));
  const escaped = escapesHole(input.window, candidateDoc, topAdds, input.shape === 'insert' ? input.parentId : undefined);
  if (escaped !== null) return reject('out-of-window', escaped);
  if (added.size > MAX_ADDED_NODES) return reject('budget', `${added.size} added nodes`);

  // Placement: every add is checked against its parent the same way the graph writers will —
  // `applyPatch` runs `canAcceptChildInGraph`, whose relational validators (an instance may not
  // enter its own set's tree) need ancestors and descendants. `candidateDoc` holds the whole chain.
  const engineCache = new Map<string, BaseNode | null>();
  const engineOf = (node: CrystalNode): BaseNode | null => {
    if (!engineCache.has(node.id)) engineCache.set(node.id, engineNode(node));
    return engineCache.get(node.id)!;
  };
  const engineNodes = (nodes: readonly CrystalNode[]): BaseNode[] =>
    nodes.map(engineOf).filter((n): n is BaseNode => n !== null);
  const ancestorsOf = (id: string): BaseNode[] => {
    const chain: CrystalNode[] = [];
    let current = candidateDoc.nodes.get(id);
    while (current && current.parentId !== null) {
      current = candidateDoc.nodes.get(current.parentId);
      if (current) chain.push(current);
    }
    return engineNodes(chain);
  };
  const descendantsOf = (id: string): BaseNode[] => {
    const found: CrystalNode[] = [];
    const start = candidateDoc.nodes.get(id);
    const stack = start ? [...childrenOf(candidateDoc, parentKey(start.pageId, id))] : [];
    while (stack.length > 0) {
      const next = candidateDoc.nodes.get(stack.pop()!);
      if (!next) continue;
      found.push(next);
      stack.push(...childrenOf(candidateDoc, parentKey(next.pageId, next.id)));
    }
    return engineNodes(found);
  };
  const placedByParent = new Map<string, CrystalNode[]>();
  for (const op of patch) {
    if (op.op !== 'add') continue;
    const child = engineOf(op.node);
    if (!child) return reject('invalid-attrs', op.node.id);
    const parentNode = op.node.parentId === null ? undefined : candidateDoc.nodes.get(op.node.parentId);
    if (op.node.parentId !== null) {
      const parent = parentNode ? engineOf(parentNode) : null;
      if (!parent) return reject('invalid-attrs', op.node.id);
      if (!canAcceptChild(parent, child, () => ancestorsOf(parent.id), descendantsOf)) return reject('cannot-accept-child', op.node.id);
    }
    if (!isAutoLayout(parentNode)) {
      const key = parentKey(op.node.pageId, op.node.parentId);
      const box = boxOf(op.node);
      const existing = childrenOf(windowDoc, key).map((id) => windowDoc.nodes.get(id)).filter((n): n is CrystalNode => n !== undefined);
      const siblings = [...existing, ...(placedByParent.get(key) ?? [])];
      if (siblings.some((sibling) => sibling.id !== op.node.id && boxesOverlap(boxOf(sibling), box))) return reject('collision', op.node.id);
      placedByParent.set(key, [...(placedByParent.get(key) ?? []), op.node]);
    }
  }

  // Authored protection: cut, never reject.
  const kept: CrystalPatchOp[] = [];
  for (const op of patch) {
    if (op.op !== 'set') {
      kept.push(op);
      continue;
    }
    const attrs = Object.fromEntries(Object.entries(op.attrs).filter(([attr]) => !input.authored.has(`${op.id}:${attr}`)));
    const unset = op.unset.filter((attr) => !input.authored.has(`${op.id}:${attr}`));
    if (Object.keys(attrs).length === 0 && unset.length === 0) continue;
    kept.push({ ...op, attrs, unset });
  }
  if (kept.length === 0) return reject('nothing-left');
  // Counted after the cut: a set the user's own edits already removed is not the model's spend.
  if (kept.filter((op) => op.op === 'set').length > MAX_SET_OPS) return reject('budget', 'set ops');

  const changedIds = kept.filter((op): op is Extract<CrystalPatchOp, { op: 'set' }> => op.op === 'set' && !added.has(op.id)).map((op) => op.id);
  const finalPatch: CrystalPatch = kept;
  // The ghost and its caption render from this document, so it is what Tab will write — the
  // window with the KEPT patch — never the model's raw text, which still has the cut attributes.
  return { kind: 'patch', patch: finalPatch, candidateDoc: applyPatchToModel(windowDoc, finalPatch), addedIds: [...added], changedIds };
}
