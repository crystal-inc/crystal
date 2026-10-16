import {
  isDecodedEmptyStrokes,
  type BaseNode,
  type TransformComponent,
} from '@repo/engine/nodes';
import type { FlexGeometry, FlexLayout } from '@repo/engine/layout';
import {
  hasCanonicalPreparedFixedRootFlexEnvironment,
  readFixedRootFlexLayoutFacts,
  type PreparedFixedRootFlexCommit,
} from '@repo/engine/operations';
import { SceneGraph, type SceneGraphLike } from '@repo/engine/scene';
import {
  createCacheScope,
  type CacheSlot,
  type CacheScope,
} from '@repo/shared';
import { geometryValueEqual } from './readPlan';

interface Receipt {
  readonly rootId: string;
  readonly version: number;
}
interface Owner {
  readonly scope: CacheScope;
  readonly receipt: CacheSlot<Receipt | null>;
}

// One scalar receipt per weak graph owner; no node, transform, array or map
// escapes, and no prepared/public projection result remains retained.
const receipts = new WeakMap<object, Owner>();
const weakGet = WeakMap.prototype.get;
const weakDelete = WeakMap.prototype.delete;
const nativeGetNode = SceneGraph.prototype.getNode;
const nativeGetChildIds = SceneGraph.prototype.getChildIds;
const nativeMutationRevision = SceneGraph.readNativeMutationRevision;
const nativeRevision = SceneGraph.readNativeRevision;
const apply = Reflect.apply;

export function revokeSettledFixedRoot(graph: SceneGraphLike): void {
  const owner: Owner | undefined = apply(weakGet, receipts, [graph]);
  owner?.scope.dispose();
  apply(weakDelete, receipts, [graph]);
}

export function readSettledFixedRoot(
  graph: SceneGraphLike,
): string | undefined {
  const owner: Owner | undefined = apply(weakGet, receipts, [graph]);
  const receipt = owner?.receipt.current;
  if (!receipt) return undefined;
  const current =
    hasCanonicalPreparedFixedRootFlexEnvironment() &&
    Object.getOwnPropertyDescriptor(SceneGraph, 'readNativeMutationRevision')
      ?.value === nativeMutationRevision &&
    Object.getOwnPropertyDescriptor(SceneGraph, 'readNativeRevision')?.value ===
      nativeRevision
      ? nativeMutationRevision(graph)
      : null;
  if (current?.complete !== true || current.version !== receipt.version) {
    revokeSettledFixedRoot(graph);
    return undefined;
  }
  return receipt.rootId;
}

/** Called only after the native graph/revision check, before any foreign parent read. */
export function isSettledFixedRootNode(
  graph: SceneGraphLike,
  id: string,
  node: BaseNode,
  rootId: string,
): boolean {
  const current = apply(nativeGetNode, graph, [id]);
  return current === node && (node.id === rootId || node.parentId === rootId);
}

export function settledFixedRootMember(
  graph: SceneGraphLike,
  id: string,
  rootId: string,
): boolean {
  const node: BaseNode | undefined = apply(nativeGetNode, graph, [id]);
  return node !== undefined && (id === rootId || node.parentId === rootId);
}

export interface FixedRootCompletion {
  commit(): void;
  release(): void;
}

/** Child facts are private, call-local solver inputs/outputs. Both the public
 * projection wrapper and materializer release them; the published receipt
 * keeps only its scalar root/version, never the N-member proof. */
export function completeSettledFixedRoot(
  take: (() => PreparedFixedRootFlexCommit | undefined) | undefined,
  layout: FlexLayout,
  expected: TransformComponent,
  children: readonly BaseNode[],
  positions: ReadonlyMap<string, Readonly<FlexGeometry>>,
): FixedRootCompletion {
  const expectedLayout = readFixedRootFlexLayoutFacts(layout);
  let proof:
    | {
        readonly children: readonly BaseNode[];
        readonly positions: ReadonlyMap<string, Readonly<FlexGeometry>>;
      }
    | undefined = { children, positions };
  const release = () => {
    proof = undefined;
    take = undefined;
  };
  const complete = () => {
    try {
      const childProof = proof;
      if (!childProof || !expectedLayout) return;
      if (!hasCanonicalPreparedFixedRootFlexEnvironment()) return;
      const commit = take?.();
      if (!commit) return;
      const root: BaseNode | undefined = apply(nativeGetNode, commit.graph, [
        commit.rootId,
      ]);
      if (!root) return;
      const c = root.components;
      const t = c.transform;
      if (!isDecodedEmptyStrokes(c.strokes)) return;
      const committedLayout = readFixedRootFlexLayoutFacts(
        c.children?.flexLayout,
      );
      if (!committedLayout) return;
      if (
        root.type !== 'frame' ||
        root.parentId !== null ||
        !Object.isFrozen(root) ||
        !Object.isFrozen(c) ||
        !Object.isFrozen(t) ||
        c.appearance.visible !== true ||
        c.text !== undefined ||
        c.instance !== undefined ||
        c.componentSet !== undefined ||
        c.layoutChild !== undefined ||
        c.instanceOverrides !== undefined ||
        c.componentLayer !== undefined ||
        c.componentVariant !== undefined ||
        c.componentPropertyDefs !== undefined ||
        c.componentProperties !== undefined ||
        c.componentPropertyRefs !== undefined ||
        !geometryValueEqual(committedLayout, expectedLayout) ||
        t.x !== expected.x ||
        t.y !== expected.y ||
        t.width !== expected.width ||
        t.height !== expected.height ||
        t.rotation !== expected.rotation ||
        (t.skew ?? 0) !== (expected.skew ?? 0) ||
        (t.flipHorizontal ?? false) !== (expected.flipHorizontal ?? false)
      )
        return;
      const childIds: readonly string[] = apply(
        nativeGetChildIds,
        commit.graph,
        [commit.rootId],
      );
      if (childIds.length !== childProof.children.length) return;
      for (let index = 0; index < childProof.children.length; index++) {
        const expectedChild = childProof.children[index]!;
        if (childIds[index] !== expectedChild.id) return;
        const child = commit.graph.getNode(expectedChild.id);
        const position = childProof.positions.get(expectedChild.id);
        if (
          !child ||
          !position ||
          child.type !== expectedChild.type ||
          child.parentId !== commit.rootId
        )
          return;
        const components = child.components;
        const transform = components.transform;
        const basis = expectedChild.components.transform;
        if (
          components.appearance.visible !== true ||
          components.children !== undefined ||
          components.text !== undefined ||
          components.instance !== undefined ||
          components.componentSet !== undefined ||
          components.layoutChild !== undefined ||
          components.constraints !== undefined ||
          components.instanceOverrides !== undefined ||
          components.componentLayer !== undefined ||
          components.componentVariant !== undefined ||
          components.componentPropertyDefs !== undefined ||
          components.componentProperties !== undefined ||
          components.componentPropertyRefs !== undefined ||
          transform.x !== position.x ||
          transform.y !== position.y ||
          transform.width !== position.width ||
          transform.height !== position.height ||
          transform.rotation !== basis.rotation ||
          (transform.skew ?? 0) !== (basis.skew ?? 0) ||
          (transform.flipHorizontal ?? false) !==
            (basis.flipHorizontal ?? false)
        )
          return;
      }
      let owner = receipts.get(commit.graph);
      if (!owner) {
        const scope = createCacheScope();
        owner = { scope, receipt: scope.slot<Receipt | null>(null) };
        receipts.set(commit.graph, owner);
      }
      owner.receipt.current = {
        rootId: commit.rootId,
        version: commit.version,
      };
    } finally {
      release();
    }
  };
  return { commit: complete, release };
}
