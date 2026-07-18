import type { BaseNode } from '../../nodes/types';
import { canAcceptChild } from '../../nodes/typeConfig/accessors';
import type { SourceImportIR, SourceImportPage } from './types';

/**
 * A single structural defect found in a {@link SourceImportIR}. Closed
 * discriminated union on `kind` — a new invariant adds a member here and every
 * exhaustive consumer fails to compile until it handles it.
 *
 * `via` on {@link MissingAssetProblem} names the reference site so a caller can
 * point the user at the right place (an image node vs. a paint).
 */
export type SourceIRProblem =
  | DuplicateNodeIdProblem
  | UnknownParentProblem
  | ParentsOutOfOrderProblem
  | DanglingRootProblem
  | RootNotRootProblem
  | MissingAssetProblem
  | IllegalParentingProblem;

export interface DuplicateNodeIdProblem {
  readonly kind: 'duplicate-node-id';
  readonly pageIndex: number;
  readonly nodeId: string;
}

export interface UnknownParentProblem {
  readonly kind: 'unknown-parent';
  readonly pageIndex: number;
  readonly nodeId: string;
  readonly parentId: string;
}

export interface ParentsOutOfOrderProblem {
  readonly kind: 'parents-out-of-order';
  readonly pageIndex: number;
  readonly nodeId: string;
  readonly parentId: string;
}

export interface DanglingRootProblem {
  readonly kind: 'dangling-root';
  readonly pageIndex: number;
  readonly nodeId: string;
}

export interface RootNotRootProblem {
  readonly kind: 'root-not-root';
  readonly pageIndex: number;
  readonly nodeId: string;
  readonly parentId: string;
}

export interface MissingAssetProblem {
  readonly kind: 'missing-asset';
  readonly pageIndex: number;
  readonly nodeId: string;
  readonly hash: string;
  readonly via: 'image-node' | 'fill' | 'stroke';
}

export interface IllegalParentingProblem {
  readonly kind: 'illegal-parenting';
  readonly pageIndex: number;
  readonly parentId: string;
  readonly childId: string;
}

/**
 * Result of {@link validateSourceIR}. A closed pass/fail union — `ok: true`
 * carries no problems; `ok: false` carries the FULL list (validation never
 * stops at the first defect and never throws, so a caller sees every issue in
 * one pass).
 */
export type SourceIRValidationResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly problems: readonly SourceIRProblem[] };

/**
 * Validate a {@link SourceImportIR} entirely OFF-document — no Y.Doc, no
 * `WorkspaceDoc`, engine-pure. Structural checks, per page:
 *
 *   - node ids unique within the page,
 *   - the **parents-first** invariant (an in-page parent precedes its child),
 *   - every `parentId` resolves to an in-page node (or is a root),
 *   - `rootIds` reference real, actually-root nodes,
 *   - every image reference (fill/stroke `imageHash`, or an `imageNodeAssets`
 *     entry) resolves in the IR's content-addressed `assets` map,
 *   - every parent→child edge is `canAcceptChild`-legal.
 *
 * Mirrors the variable store's off-document preflight
 * (`preflightCompleteImportPlan`), but returns TYPED problems instead of
 * throwing — never-silent, and collects all defects rather than the first.
 */
export function validateSourceIR(ir: SourceImportIR): SourceIRValidationResult {
  const problems: SourceIRProblem[] = [];
  ir.pages.forEach((page, pageIndex) => {
    validatePage(page, pageIndex, ir.assets, problems);
  });
  return problems.length === 0 ? { ok: true } : { ok: false, problems };
}

function validatePage(
  page: SourceImportPage,
  pageIndex: number,
  assets: ReadonlyMap<string, Uint8Array>,
  problems: SourceIRProblem[],
): void {
  // First occurrence of each id wins; duplicates are reported and ignored for
  // the remaining structural checks so a dup can't cascade into noise.
  const firstIndexById = new Map<string, number>();
  const nodeById = new Map<string, BaseNode>();
  page.nodes.forEach((node, index) => {
    if (firstIndexById.has(node.id)) {
      problems.push({ kind: 'duplicate-node-id', pageIndex, nodeId: node.id });
      return;
    }
    firstIndexById.set(node.id, index);
    nodeById.set(node.id, node);
  });

  const childrenById = buildChildrenIndex(nodeById);
  const ancestorsOf = (id: string): BaseNode[] => collectAncestors(id, nodeById);
  const descendantsOf = (id: string): BaseNode[] => collectDescendants(id, childrenById);

  page.nodes.forEach((node, index) => {
    if (node.parentId === null) return;
    const parent = nodeById.get(node.parentId);
    if (parent === undefined) {
      problems.push({
        kind: 'unknown-parent',
        pageIndex,
        nodeId: node.id,
        parentId: node.parentId,
      });
      return;
    }
    // Parents-first: the parent's first occurrence must come strictly before.
    const parentIndex = firstIndexById.get(node.parentId)!;
    if (parentIndex >= index) {
      problems.push({
        kind: 'parents-out-of-order',
        pageIndex,
        nodeId: node.id,
        parentId: node.parentId,
      });
    }
    if (!canAcceptChild(parent, node, () => ancestorsOf(parent.id), descendantsOf)) {
      problems.push({
        kind: 'illegal-parenting',
        pageIndex,
        parentId: parent.id,
        childId: node.id,
      });
    }
  });

  for (const rootId of page.rootIds) {
    const rootNode = nodeById.get(rootId);
    if (rootNode === undefined) {
      problems.push({ kind: 'dangling-root', pageIndex, nodeId: rootId });
    } else if (rootNode.parentId !== null) {
      problems.push({ kind: 'root-not-root', pageIndex, nodeId: rootId, parentId: rootNode.parentId });
    }
  }

  validateAssets(page, pageIndex, assets, problems);
}

function validateAssets(
  page: SourceImportPage,
  pageIndex: number,
  assets: ReadonlyMap<string, Uint8Array>,
  problems: SourceIRProblem[],
): void {
  for (const [nodeId, hash] of page.imageNodeAssets) {
    if (!assets.has(hash)) {
      problems.push({ kind: 'missing-asset', pageIndex, nodeId, hash, via: 'image-node' });
    }
  }
  for (const node of page.nodes) {
    for (const fill of node.components.fills?.fills ?? []) {
      if (fill.paint.type === 'image' && !assets.has(fill.paint.imageHash)) {
        problems.push({
          kind: 'missing-asset',
          pageIndex,
          nodeId: node.id,
          hash: fill.paint.imageHash,
          via: 'fill',
        });
      }
    }
    for (const stroke of node.components.strokes?.strokes ?? []) {
      if (stroke.paint.type === 'image' && !assets.has(stroke.paint.imageHash)) {
        problems.push({
          kind: 'missing-asset',
          pageIndex,
          nodeId: node.id,
          hash: stroke.paint.imageHash,
          via: 'stroke',
        });
      }
    }
  }
}

function buildChildrenIndex(nodeById: ReadonlyMap<string, BaseNode>): Map<string, BaseNode[]> {
  const children = new Map<string, BaseNode[]>();
  for (const node of nodeById.values()) {
    if (node.parentId === null) continue;
    const bucket = children.get(node.parentId);
    if (bucket) bucket.push(node);
    else children.set(node.parentId, [node]);
  }
  return children;
}

function collectAncestors(id: string, nodeById: ReadonlyMap<string, BaseNode>): BaseNode[] {
  const ancestors: BaseNode[] = [];
  const seen = new Set<string>([id]);
  let current = nodeById.get(id)?.parentId ?? null;
  while (current !== null && !seen.has(current)) {
    const node = nodeById.get(current);
    if (node === undefined) break;
    ancestors.push(node);
    seen.add(current);
    current = node.parentId;
  }
  return ancestors;
}

function collectDescendants(
  id: string,
  childrenById: ReadonlyMap<string, BaseNode[]>,
): BaseNode[] {
  const descendants: BaseNode[] = [];
  const stack = [...(childrenById.get(id) ?? [])];
  const seen = new Set<string>();
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (seen.has(node.id)) continue;
    seen.add(node.id);
    descendants.push(node);
    stack.push(...(childrenById.get(node.id) ?? []));
  }
  return descendants;
}
