import {
  applyPatchToModel,
  baseNodeFromCrystalNode,
  childrenOf,
  diff,
  parentKey,
  parse,
  tagForNode,
  type CrystalDocument,
  type CrystalNode,
  type CrystalPatch,
  type CrystalPatchOp,
} from '@repo/crystal-format';
import type { CanvasAutocompleteRejectionDetail } from '@repo/api-contracts';
import { canAcceptChild, type BaseNode } from '@repo/engine/nodes';
import type {
  AutocompleteShape,
  CompletionVerdict,
  RejectedCompletion,
} from '../types';
import type { WindowView } from '../window/windowDocument';
import { boxOf, harmfulOverlap } from './collisions';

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
  /** Sibling boundary of the insert hole, from the same printed revision as `window`. */
  readonly afterId?: string;
  readonly beforeId?: string | null;
}

const ALLOWED_OPS: Record<
  AutocompleteShape,
  ReadonlySet<CrystalPatchOp['op']>
> = {
  insert: new Set<CrystalPatchOp['op']>(['add', 'set']),
  edit: new Set<CrystalPatchOp['op']>(['set', 'text']),
};

const reject = (
  reason: RejectedCompletion['reason'],
  detail?: string,
  diagnostic?: CanvasAutocompleteRejectionDetail,
): RejectedCompletion => ({ kind: 'rejected', reason, detail, diagnostic });

function isAutoLayout(parent: CrystalNode | undefined): boolean {
  return parent !== undefined && typeof parent.attrs.layout === 'string';
}

function engineNode(node: CrystalNode): BaseNode | null {
  const converted = baseNodeFromCrystalNode(node);
  return converted.diagnostics.length === 0 ? converted.node : null;
}

/** Infer only a clear three-item geometric rhythm; ambiguous layouts stay the model's choice. */
function repeatedStep(
  view: WindowView,
  pageId: string,
  parentId: string | null,
  afterId: string,
): { anchor: CrystalNode; x: number; y: number; w: number; h: number } | null {
  if (
    isAutoLayout(parentId === null ? undefined : view.doc.nodes.get(parentId))
  )
    return null;
  const siblings = childrenOf(view.doc, parentKey(pageId, parentId));
  const at = siblings.indexOf(afterId);
  if (at < 2) return null;
  const nodes = siblings
    .slice(at - 2, at + 1)
    .map((id) => view.doc.nodes.get(id));
  if (nodes.some((node) => !node)) return null;
  const [a, b, c] = nodes as [CrystalNode, CrystalNode, CrystalNode];
  if (a.type !== b.type || b.type !== c.type) return null;
  const coords = [a, b, c].map((node) => [
    node.attrs.x,
    node.attrs.y,
    node.attrs.w,
    node.attrs.h,
  ]);
  if (coords.some((box) => box.some((value) => typeof value !== 'number')))
    return null;
  const [[ax, ay, aw, ah], [bx, by, bw, bh], [cx, cy, cw, ch]] = coords as [
    number[],
    number[],
    number[],
  ];
  const near = (left: number, right: number): boolean =>
    Math.abs(left - right) <= 0.01;
  if (!near(aw!, bw!) || !near(bw!, cw!) || !near(ah!, bh!) || !near(bh!, ch!))
    return null;
  const dx = bx! - ax!;
  const dy = by! - ay!;
  if (Math.hypot(dx, dy) < 0.01 || !near(cx! - bx!, dx) || !near(cy! - by!, dy))
    return null;
  return { anchor: c, x: cx! + dx, y: cy! + dy, w: cw!, h: ch! };
}

/**
 * A completion may add top-level nodes only in the sibling gap opened by FIM. The parent anchor
 * prevents an early close from escaping to a containing list; the sibling anchors preserve the
 * exact canvas position even when later siblings remain in the suffix.
 */
function escapesHole(
  view: WindowView,
  candidateDoc: CrystalDocument,
  topAdds: readonly CrystalNode[],
  anchorParentId: string | null | undefined,
  afterId: string | undefined,
  beforeId: string | null | undefined,
): string | null {
  if (anchorParentId !== undefined) {
    const stray = topAdds.find((node) => node.parentId !== anchorParentId);
    if (stray) return stray.id;
  }
  const keys = new Set(
    topAdds.map((node) => parentKey(node.pageId, node.parentId)),
  );
  if (keys.size > 1) return topAdds[0]!.id;
  const [key] = keys;
  if (key === undefined) return null;
  if (afterId !== undefined) {
    const baseline = childrenOf(view.doc, key);
    const baselineIndex = baseline.indexOf(afterId);
    if (
      baselineIndex < 0 ||
      baseline[baselineIndex + 1] !== (beforeId ?? undefined)
    )
      return topAdds[0]!.id;
    const actual = childrenOf(candidateDoc, key);
    const start = actual.indexOf(afterId);
    const end = beforeId == null ? actual.length : actual.indexOf(beforeId);
    const addedIds = new Set(topAdds.map((node) => node.id));
    if (start < 0 || end <= start || end - start - 1 !== addedIds.size)
      return topAdds[0]!.id;
    if (actual.slice(start + 1, end).some((id) => !addedIds.has(id)))
      return topAdds[0]!.id;
    return null;
  }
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
  if (
    parsed.diagnostics.some(
      (d) => d.code === 'syntax' || d.code === 'structure',
    )
  )
    return reject('unparseable', parsed.diagnostics[0]?.message);
  // Lenient parsing DROPS an invalid value, and against the window a dropped attribute diffs as an
  // `unset` — it would silently reset what the user had. A malformed value is the model's error.
  const invalid = parsed.diagnostics.find((d) => d.code === 'invalid-attr');
  if (invalid)
    return reject(
      'invalid-attrs',
      invalid.nodeId ?? invalid.message,
      'parse-invalid-attr',
    );
  const duplicate = parsed.diagnostics.find((d) => d.code === 'duplicate-id');
  // Insertions get their identity from the document, not from the model. The lenient parser
  // assigns a fresh id to every duplicate opening tag. The diff and hole checks below still
  // reject a completion that changes or renames any existing node in the suffix.
  if (duplicate && input.shape !== 'insert')
    return reject(
      'invalid-attrs',
      duplicate.nodeId ?? duplicate.message,
      'duplicate-id',
    );
  const candidateDoc: CrystalDocument = parsed.doc;
  const windowDoc = input.window.doc;
  const patch = diff(windowDoc, candidateDoc);

  const added = new Set<string>();
  for (const op of patch) if (op.op === 'add') added.add(op.node.id);
  const known = (id: string): boolean =>
    input.window.includedIds.has(id) || added.has(id);

  const allowed = ALLOWED_OPS[input.shape];
  for (const op of patch) {
    if (!allowed.has(op.op)) return reject('forbidden-op', op.op);
    if (
      op.op === 'text' &&
      (!known(op.id) || windowDoc.nodes.get(op.id)?.type !== 'text')
    )
      return reject('out-of-window', op.id);
    if (op.op === 'set') {
      if (!known(op.id)) return reject('out-of-window', op.id);
      // A style continuation may change the resolved value, but it must not silently detach
      // an existing node from its design-system source.
      if (
        windowDoc.nodes.get(op.id)?.attrs.bind !== undefined &&
        (op.unset.includes('bind') || Object.hasOwn(op.attrs, 'bind'))
      )
        return reject('forbidden-op', `${op.id}:bind`);
    }
    if (op.op === 'add') {
      const parentId = op.node.parentId;
      if (parentId !== null && !known(parentId))
        return reject('out-of-window', parentId);
      if (!windowDoc.pages.some((p) => p.id === op.node.pageId))
        return reject('out-of-window', op.node.pageId);
      if (tagForNode(op.node) === 'Instance') {
        const setId = op.node.attrs.ofSet;
        const variantId = op.node.attrs.of;
        const source = (id: string) =>
          candidateDoc.nodes.get(id) ?? input.window.source.nodes.get(id);
        const set = typeof setId === 'string' ? source(setId) : undefined;
        const variant =
          typeof variantId === 'string' ? source(variantId) : undefined;
        if (
          !set ||
          tagForNode(set) !== 'ComponentSet' ||
          !variant ||
          tagForNode(variant) !== 'Variant' ||
          variant.parentId !== set.id
        )
          return reject(
            'invalid-attrs',
            `${op.node.id}:of`,
            'missing-component-source',
          );
      }
    }
  }
  const topAdds = patch.flatMap((op) =>
    op.op === 'add' &&
    (op.node.parentId === null || !added.has(op.node.parentId))
      ? [op.node]
      : [],
  );
  const escaped = escapesHole(
    input.window,
    candidateDoc,
    topAdds,
    input.shape === 'insert' ? input.parentId : undefined,
    input.shape === 'insert' ? input.afterId : undefined,
    input.shape === 'insert' ? input.beforeId : undefined,
  );
  if (escaped !== null) return reject('out-of-window', escaped);
  // The editor would clip these additions after Tab. Accepting an invisible continuation gives
  // the user a changed layer tree with no corresponding visible design result.
  for (const node of topAdds) {
    const parent =
      node.parentId === null
        ? undefined
        : input.window.doc.nodes.get(node.parentId);
    if (
      !parent ||
      isAutoLayout(parent) ||
      engineNode(parent)?.components.children?.clipContent !== true
    )
      continue;
    const width = parent.attrs.w;
    const height = parent.attrs.h;
    if (typeof width !== 'number' || typeof height !== 'number') continue;
    const box = boxOf(node);
    if (
      box.x < -0.01 ||
      box.y < -0.01 ||
      box.x + box.w > width + 0.01 ||
      box.y + box.h > height + 0.01
    )
      return reject('out-of-window', `${node.id}:clipped-by-parent`);
  }
  if (
    input.shape === 'insert' &&
    input.afterId !== undefined &&
    topAdds.length > 0
  ) {
    const first = topAdds[0]!;
    const step = repeatedStep(
      input.window,
      first.pageId,
      first.parentId,
      input.afterId,
    );
    if (step) {
      const close = (value: unknown, target: number): boolean =>
        typeof value === 'number' && Math.abs(value - target) <= 0.01;
      const dx = step.x - Number(step.anchor.attrs.x);
      const dy = step.y - Number(step.anchor.attrs.y);
      const cardSized = (node: CrystalNode): boolean =>
        node.type === step.anchor.type &&
        Number(node.attrs.w) * Number(node.attrs.h) >= step.w * step.h * 0.5;
      const cards = topAdds.filter(cardSized);
      for (const [index, card] of cards.entries()) {
        if (
          card.pageId !== step.anchor.pageId ||
          card.parentId !== step.anchor.parentId ||
          !close(card.attrs.x, step.x + index * dx) ||
          !close(card.attrs.y, step.y + index * dy) ||
          !close(card.attrs.w, step.w) ||
          !close(card.attrs.h, step.h)
        )
          return reject('collision', `${card.id}:pattern-spacing`);
      }
      // Small adornments may live at a card edge; a tiny, distant object is unrelated to
      // continuing this row even if its patch is syntactically valid.
      const nearby = [step.anchor, ...cards].map(boxOf);
      for (const node of topAdds) {
        if (cardSized(node)) continue;
        const box = boxOf(node);
        const distance = Math.min(
          ...nearby.map((anchor) =>
            Math.hypot(
              box.x + box.w / 2 - (anchor.x + anchor.w / 2),
              box.y + box.h / 2 - (anchor.y + anchor.h / 2),
            ),
          ),
        );
        if (distance > 1.5 * Math.max(step.w, step.h))
          return reject('out-of-window', `${node.id}:unrelated-to-focus`);
      }
    }
  }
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
    const stack = start
      ? [...childrenOf(candidateDoc, parentKey(start.pageId, id))]
      : [];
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
    if (!child) return reject('invalid-attrs', op.node.id, 'node-conversion');
    const parentNode =
      op.node.parentId === null
        ? undefined
        : candidateDoc.nodes.get(op.node.parentId);
    if (op.node.parentId !== null) {
      const parent = parentNode ? engineOf(parentNode) : null;
      if (!parent)
        return reject('invalid-attrs', op.node.id, 'parent-conversion');
      if (
        !canAcceptChild(
          parent,
          child,
          () => ancestorsOf(parent.id),
          descendantsOf,
        )
      )
        return reject('cannot-accept-child', op.node.id);
    }
    if (!isAutoLayout(parentNode)) {
      const key = parentKey(op.node.pageId, op.node.parentId);
      const box = boxOf(op.node);
      const existing = childrenOf(windowDoc, key)
        .map((id) => windowDoc.nodes.get(id))
        .filter((n): n is CrystalNode => n !== undefined);
      const siblings = [...existing, ...(placedByParent.get(key) ?? [])];
      if (
        siblings.some(
          (sibling) =>
            sibling.id !== op.node.id && harmfulOverlap(boxOf(sibling), box),
        )
      )
        return reject('collision', op.node.id);
      placedByParent.set(key, [...(placedByParent.get(key) ?? []), op.node]);
    }
  }

  // Authored protection: cut, never reject.
  const kept: CrystalPatchOp[] = [];
  for (const op of patch) {
    if (op.op === 'text') {
      const existing = windowDoc.nodes.get(op.id);
      if (existing?.attrs.locked === true || existing?.attrs.visible === false)
        return reject('forbidden-op', `${op.id}:locked-or-hidden`);
      if (!input.authored.has(`${op.id}:text`)) kept.push(op);
      continue;
    }
    if (op.op !== 'set') {
      kept.push(op);
      continue;
    }
    const attrs = Object.fromEntries(
      Object.entries(op.attrs).filter(
        ([attr]) => !input.authored.has(`${op.id}:${attr}`),
      ),
    );
    const unset = op.unset.filter(
      (attr) => !input.authored.has(`${op.id}:${attr}`),
    );
    if (Object.keys(attrs).length === 0 && unset.length === 0) continue;
    const existing = windowDoc.nodes.get(op.id);
    if (existing?.attrs.locked === true || existing?.attrs.visible === false)
      return reject('forbidden-op', `${op.id}:locked-or-hidden`);
    kept.push({ ...op, attrs, unset });
  }
  if (kept.length === 0) return reject('nothing-left');
  const changedIds = kept
    .filter(
      (op): op is Extract<CrystalPatchOp, { op: 'set' | 'text' }> =>
        (op.op === 'set' || op.op === 'text') && !added.has(op.id),
    )
    .map((op) => op.id);
  const finalPatch: CrystalPatch = kept;
  const finalDoc = applyPatchToModel(windowDoc, finalPatch);
  for (const op of finalPatch) {
    if (
      op.op !== 'set' ||
      ![...Object.keys(op.attrs), ...op.unset].some(
        (attr) => attr === 'x' || attr === 'y' || attr === 'w' || attr === 'h',
      )
    )
      continue;
    const node = finalDoc.nodes.get(op.id);
    if (
      !node ||
      isAutoLayout(
        node.parentId === null ? undefined : finalDoc.nodes.get(node.parentId),
      )
    )
      continue;
    const siblings = childrenOf(
      finalDoc,
      parentKey(node.pageId, node.parentId),
    );
    if (
      siblings.some((id) => {
        if (id === node.id) return false;
        const sibling = finalDoc.nodes.get(id);
        return (
          sibling !== undefined && harmfulOverlap(boxOf(node), boxOf(sibling))
        );
      })
    )
      return reject('collision', op.id);
  }
  // The ghost and its caption render from this document, so it is what Tab will write — the
  // window with the KEPT patch — never the model's raw text, which still has the cut attributes.
  return {
    kind: 'patch',
    patch: finalPatch,
    candidateDoc: finalDoc,
    addedIds: [...added],
    changedIds,
  };
}
