import type { BaseNode } from '../../nodes/types';
import { nodeImageKeys } from '../../nodes/imageKeys';
import { canAcceptChild } from '../../nodes/typeConfig/accessors';
import { MAX_FLEX_MAGNITUDE } from '../../layout';
import type { SourceImportIR, SourceImportPage } from './types';

/**
 * A single structural, resource, or numeric defect found in a
 * {@link SourceImportIR}. Closed
 * discriminated union on `kind` — a new invariant adds a member here and every
 * exhaustive consumer fails to compile until it handles it.
 *
 * `via` on {@link MissingAssetProblem} names the reference site so a caller can
 * point the user at the right place (an image node vs. a paint).
 */
export type SourceIRProblem =
  | MalformedSourceIRProblem
  | DuplicateNodeIdProblem
  | UnknownParentProblem
  | ParentsOutOfOrderProblem
  | DanglingRootProblem
  | RootNotRootProblem
  | MissingAssetProblem
  | IllegalParentingProblem
  | InvalidNodeProblem
  | ResourceLimitProblem;

export interface MalformedSourceIRProblem {
  readonly kind: 'malformed-source-ir';
  readonly path: string;
  readonly reason: string;
}

export interface InvalidNodeProblem {
  readonly kind: 'invalid-node';
  readonly pageIndex: number;
  readonly nodeId: string;
  readonly reason: string;
}

export interface ResourceLimitProblem {
  readonly kind: 'resource-limit';
  readonly pageIndex: number;
  readonly resource: 'nodes';
  readonly actual: number;
  readonly limit: number;
}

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

export const SOURCE_IMPORT_LIMITS = {
  maxNodesPerPage: 100_000,
  maxGeometryMagnitude: MAX_FLEX_MAGNITUDE,
} as const;

/**
 * Result of {@link validateSourceIR}. A closed pass/fail union — `ok: true`
 * carries no problems; `ok: false` carries the full bounded list (validation
 * never stops at the first defect and never throws). An over-budget page still
 * reports every independent linear-pass defect, while relational graph walks
 * are deliberately skipped once their resource precondition has failed.
 */
export type SourceIRValidationResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly problems: readonly SourceIRProblem[] };

/**
 * Validate a {@link SourceImportIR} entirely OFF-document — no Y.Doc, no
 * `WorkspaceDoc`, engine-pure. Structural and bounded numeric checks, per page:
 *
 *   - node ids unique within the page,
 *   - the **parents-first** invariant (an in-page parent precedes its child),
 *   - every `parentId` resolves to an in-page node (or is a root),
 *   - `rootIds` reference real, actually-root nodes,
 *   - every image reference (fill/stroke `imageHash`, or an `imageNodeAssets`
 *     entry) resolves in the IR's content-addressed `assets` map,
 *   - every parent→child edge is `canAcceptChild`-legal.
 *   - layout/transform numbers are finite and bounded, and required geometry
 *     components are complete,
 *   - node counts stay within the import budget.
 *
 * Mirrors the token store's off-document preflight
 * (`preflightCompleteImportPlan`), but returns TYPED problems instead of
 * throwing — never-silent, and collects all defects rather than the first.
 */
export function validateSourceIR(ir: SourceImportIR): SourceIRValidationResult {
  const steps = validateSourceIRSteps(ir);
  for (;;) {
    const next = steps.next();
    if (next.done) return next.value;
  }
}

/** Nodes one validation step checks before it suspends. */
const VALIDATION_STEP_NODES = 64;

/**
 * {@link validateSourceIR} in steps: it suspends between nodes, so a caller
 * with a frame budget can spread a large IR over several turns. The IR must
 * not change while it is validated.
 */
export function* validateSourceIRSteps(
  ir: SourceImportIR,
): Generator<void, SourceIRValidationResult, void> {
  const problems: SourceIRProblem[] = [];
  const candidate = ir as unknown;
  if (typeof candidate !== 'object' || candidate === null) {
    return malformedSourceIR('ir', 'must be an object');
  }
  const fields = candidate as Record<string, unknown>;
  if (!Array.isArray(fields.pages)) {
    return malformedSourceIR('pages', 'must be an array');
  }
  if (!(fields.assets instanceof Map)) {
    return malformedSourceIR('assets', 'must be a Map');
  }
  if (!Array.isArray(fields.warnings)) {
    return malformedSourceIR('warnings', 'must be an array');
  }

  if (fields.fonts !== undefined) {
    if (!Array.isArray(fields.fonts) || fields.fonts.length > 256)
      return malformedSourceIR(
        'fonts',
        'must be an array with at most 256 exact font resources',
      );
    let fontBytes = 0;
    const fontIds = new Set<string>();
    for (const [index, font] of fields.fonts.entries()) {
      const path = `fonts[${index}]`;
      if (!font || typeof font !== 'object')
        return malformedSourceIR(path, 'must be an exact font resource');
      const resource = font as Record<string, unknown>;
      if (
        typeof resource.id !== 'string' ||
        !resource.id ||
        resource.id.length > 512 ||
        fontIds.has(resource.id)
      )
        return malformedSourceIR(
          `${path}.id`,
          'must be a bounded, unique resource id',
        );
      fontIds.add(resource.id);
      if (
        typeof resource.family !== 'string' ||
        !resource.family.trim() ||
        resource.family.length > 256
      )
        return malformedSourceIR(
          `${path}.family`,
          'must be a bounded, non-empty family',
        );
      if (
        typeof resource.weight !== 'number' ||
        !Number.isInteger(resource.weight) ||
        resource.weight < 1 ||
        resource.weight > 1000
      )
        return malformedSourceIR(
          `${path}.weight`,
          'must be an integer font weight from 1 to 1000',
        );
      if (typeof resource.italic !== 'boolean')
        return malformedSourceIR(`${path}.italic`, 'must be a boolean');
      if (
        !(resource.bytes instanceof Uint8Array) ||
        resource.bytes.byteLength === 0 ||
        resource.bytes.byteLength > 5_000_000
      )
        return malformedSourceIR(
          `${path}.bytes`,
          'must contain at most 5000000 non-empty font bytes',
        );
      fontBytes += resource.bytes.byteLength;
      if (fontBytes > 50_000_000)
        return malformedSourceIR(
          'fonts',
          'combined font bytes exceed 50000000',
        );
    }
  }

  for (const [pageIndex, page] of (fields.pages as unknown[]).entries()) {
    const path = `pages[${pageIndex}]`;
    if (typeof page !== 'object' || page === null) {
      problems.push({
        kind: 'malformed-source-ir',
        path,
        reason: 'must be an object',
      });
      continue;
    }
    const pageFields = page as Record<string, unknown>;
    if (!Array.isArray(pageFields.nodes)) {
      problems.push({
        kind: 'malformed-source-ir',
        path: `${path}.nodes`,
        reason: 'must be an array',
      });
      continue;
    }
    if (!Array.isArray(pageFields.rootIds)) {
      problems.push({
        kind: 'malformed-source-ir',
        path: `${path}.rootIds`,
        reason: 'must be an array',
      });
      continue;
    }
    if (!(pageFields.imageNodeAssets instanceof Map)) {
      problems.push({
        kind: 'malformed-source-ir',
        path: `${path}.imageNodeAssets`,
        reason: 'must be a Map',
      });
      continue;
    }
    try {
      yield* validatePage(
        page as unknown as SourceImportPage,
        pageIndex,
        fields.assets as ReadonlyMap<string, Uint8Array>,
        problems,
      );
    } catch (error) {
      problems.push({
        kind: 'malformed-source-ir',
        path,
        reason: error instanceof Error ? error.message : 'invalid page shape',
      });
    }
  }
  return problems.length === 0 ? { ok: true } : { ok: false, problems };
}

function malformedSourceIR(
  path: string,
  reason: string,
): SourceIRValidationResult {
  return {
    ok: false,
    problems: [{ kind: 'malformed-source-ir', path, reason }],
  };
}

function* validatePage(
  page: SourceImportPage,
  pageIndex: number,
  assets: ReadonlyMap<string, Uint8Array>,
  problems: SourceIRProblem[],
): Generator<void, void, void> {
  if (page.nodes.length > SOURCE_IMPORT_LIMITS.maxNodesPerPage) {
    problems.push({
      kind: 'resource-limit',
      pageIndex,
      resource: 'nodes',
      actual: page.nodes.length,
      limit: SOURCE_IMPORT_LIMITS.maxNodesPerPage,
    });
  }

  // First occurrence of each id wins; duplicates are reported and ignored for
  // the remaining structural checks so a dup can't cascade into noise.
  const firstIndexById = new Map<string, number>();
  const nodeById = new Map<string, BaseNode>();
  const invalidNodeIds = new Set<string>();
  for (const [index, node] of page.nodes.entries()) {
    if (index > 0 && index % VALIDATION_STEP_NODES === 0) yield;
    const reason = invalidNodeReason(node);
    if (reason) {
      problems.push({
        kind: 'invalid-node',
        pageIndex,
        nodeId: node.id,
        reason,
      });
      invalidNodeIds.add(node.id);
    }
    if (firstIndexById.has(node.id)) {
      problems.push({ kind: 'duplicate-node-id', pageIndex, nodeId: node.id });
      continue;
    }
    firstIndexById.set(node.id, index);
    nodeById.set(node.id, node);
  }

  // Relational validation can require graph walks. Once the page has already
  // failed its node budget, keep the remaining pass linear: numeric, duplicate,
  // root, and asset defects are still collected, but no over-budget graph walk
  // is allowed to turn validation itself into an unbounded workload.
  if (page.nodes.length <= SOURCE_IMPORT_LIMITS.maxNodesPerPage) {
    const childrenById = buildChildrenIndex(nodeById);
    const ancestorsOf = (id: string): BaseNode[] =>
      collectAncestors(id, nodeById);
    const descendantsOf = (id: string): BaseNode[] =>
      collectDescendants(id, childrenById);

    for (const [index, node] of page.nodes.entries()) {
      if (index > 0 && index % VALIDATION_STEP_NODES === 0) yield;
      if (invalidNodeIds.has(node.id)) continue;
      if (node.parentId === null) continue;
      if (invalidNodeIds.has(node.parentId)) continue;
      const parent = nodeById.get(node.parentId);
      if (parent === undefined) {
        problems.push({
          kind: 'unknown-parent',
          pageIndex,
          nodeId: node.id,
          parentId: node.parentId,
        });
        continue;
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
      if (
        !canAcceptChild(
          parent,
          node,
          () => ancestorsOf(parent.id),
          descendantsOf,
        )
      ) {
        problems.push({
          kind: 'illegal-parenting',
          pageIndex,
          parentId: parent.id,
          childId: node.id,
        });
      }
    }
  }

  for (const rootId of page.rootIds) {
    const rootNode = nodeById.get(rootId);
    if (rootNode === undefined) {
      problems.push({ kind: 'dangling-root', pageIndex, nodeId: rootId });
    } else if (rootNode.parentId !== null) {
      problems.push({
        kind: 'root-not-root',
        pageIndex,
        nodeId: rootId,
        parentId: rootNode.parentId,
      });
    }
  }

  yield* validateAssets(page, pageIndex, assets, problems, invalidNodeIds);
}

function invalidNumberReason(
  value: unknown,
  path: string,
  nonNegative = false,
): string | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return `${path} must be finite`;
  }
  if (Math.abs(value) > SOURCE_IMPORT_LIMITS.maxGeometryMagnitude) {
    return `${path} exceeds the import magnitude limit`;
  }
  if (nonNegative && value < 0) return `${path} must be non-negative`;
  return null;
}

/** Validate the bounded numeric subset that can poison layout before any write. */
function invalidNodeReason(node: BaseNode): string | null {
  const components = node.components as unknown as Record<string, unknown>;
  if (!components || typeof components !== 'object') {
    return 'components are missing';
  }
  const transform = components.transform as Record<string, unknown> | undefined;
  const appearance = components.appearance as
    | Record<string, unknown>
    | undefined;
  if (!transform || typeof transform !== 'object')
    return 'transform is missing';
  if (!appearance || typeof appearance !== 'object')
    return 'appearance is missing';
  const opacityReason = invalidNumberReason(
    appearance.opacity,
    'appearance.opacity',
  );
  if (opacityReason) return opacityReason;
  for (const field of ['x', 'y', 'rotation'] as const) {
    const reason = invalidNumberReason(transform[field], `transform.${field}`);
    if (reason) return reason;
  }
  for (const field of ['width', 'height'] as const) {
    const reason = invalidNumberReason(
      transform[field],
      `transform.${field}`,
      true,
    );
    if (reason) return reason;
  }
  if (transform.skew !== undefined) {
    const reason = invalidNumberReason(transform.skew, 'transform.skew');
    if (reason) return reason;
  }

  const children = components.children as Record<string, unknown> | undefined;
  const flexLayout = children?.flexLayout as
    | Record<string, unknown>
    | null
    | undefined;
  if (flexLayout) {
    const distribution = flexLayout.distribution as
      | Record<string, unknown>
      | undefined;
    const padding = flexLayout.padding as Record<string, unknown> | undefined;
    const gapReason = invalidNumberReason(
      distribution?.gap,
      'flexLayout.distribution.gap',
    );
    if (gapReason) return gapReason;
    for (const field of ['top', 'right', 'bottom', 'left'] as const) {
      const reason = invalidNumberReason(
        padding?.[field],
        `flexLayout.padding.${field}`,
      );
      if (reason) return reason;
    }
  }
  const layoutChild = components.layoutChild as
    | Record<string, unknown>
    | undefined;
  if (layoutChild) {
    const bounds = layoutChild.bounds as Record<string, unknown> | undefined;
    for (const axis of ['horizontal', 'vertical'] as const) {
      const axisBounds = bounds?.[axis] as Record<string, unknown> | undefined;
      for (const field of ['min', 'max'] as const) {
        if (axisBounds?.[field] === undefined) continue;
        const reason = invalidNumberReason(
          axisBounds[field],
          `layoutChild.bounds.${axis}.${field}`,
          true,
        );
        if (reason) return reason;
      }
    }
  }
  for (const componentName of ['fills', 'strokes'] as const) {
    const component = components[componentName];
    if (component === undefined) continue;
    if (typeof component !== 'object' || component === null) {
      return `${componentName} must be an object`;
    }
    const entries = (component as Record<string, unknown>)[componentName];
    if (!Array.isArray(entries))
      return `${componentName}.${componentName} must be an array`;
    for (const [index, entry] of entries.entries()) {
      if (typeof entry !== 'object' || entry === null) {
        return `${componentName}.${componentName}[${index}] must be an object`;
      }
      const paint = (entry as Record<string, unknown>).paint;
      if (typeof paint !== 'object' || paint === null) {
        return `${componentName}.${componentName}[${index}].paint must be an object`;
      }
    }
  }
  return null;
}

function* validateAssets(
  page: SourceImportPage,
  pageIndex: number,
  assets: ReadonlyMap<string, Uint8Array>,
  problems: SourceIRProblem[],
  invalidNodeIds: ReadonlySet<string>,
): Generator<void, void, void> {
  for (const [nodeId, hash] of page.imageNodeAssets) {
    if (!assets.has(hash)) {
      problems.push({
        kind: 'missing-asset',
        pageIndex,
        nodeId,
        hash,
        via: 'image-node',
      });
    }
  }
  for (const [index, node] of page.nodes.entries()) {
    if (index > 0 && index % VALIDATION_STEP_NODES === 0) yield;
    if (invalidNodeIds.has(node.id)) continue;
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
    const collectionKeys = new Set([
      node.components.image?.src,
      ...(node.components.fills?.fills ?? []).flatMap((fill) =>
        fill.paint.type === 'image' ? [fill.paint.imageHash] : [],
      ),
      ...(node.components.strokes?.strokes ?? []).flatMap((stroke) =>
        stroke.paint.type === 'image' ? [stroke.paint.imageHash] : [],
      ),
    ]);
    for (const hash of nodeImageKeys(node)) {
      if (!collectionKeys.has(hash) && !assets.has(hash))
        problems.push({
          kind: 'missing-asset',
          pageIndex,
          nodeId: node.id,
          hash,
          via: 'fill',
        });
    }
    for (const stroke of node.components.strokes?.strokes ?? []) {
      if (
        stroke.paint.type === 'image' &&
        !assets.has(stroke.paint.imageHash)
      ) {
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

function buildChildrenIndex(
  nodeById: ReadonlyMap<string, BaseNode>,
): Map<string, BaseNode[]> {
  const children = new Map<string, BaseNode[]>();
  for (const node of nodeById.values()) {
    if (node.parentId === null) continue;
    const bucket = children.get(node.parentId);
    if (bucket) bucket.push(node);
    else children.set(node.parentId, [node]);
  }
  return children;
}

function collectAncestors(
  id: string,
  nodeById: ReadonlyMap<string, BaseNode>,
): BaseNode[] {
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
