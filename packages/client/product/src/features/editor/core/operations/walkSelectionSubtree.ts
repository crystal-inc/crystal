import type { BaseNode } from '@repo/engine/nodes';
import {
  resolveInstanceTree,
  sceneTargetKey,
  type ComponentIndexReader,
  type ResolvedSceneTarget,
  type SceneGraphLike,
  type SceneTarget,
} from '@repo/engine/scene';

/** Walk in authored order, keeping a cursor into each list of siblings. */
export function* walkSelectionSubtree(
  graph: SceneGraphLike,
  roots: readonly string[],
  enter: (node: BaseNode) => 'branch' | 'leaf' | 'skip',
): Generator<BaseNode | undefined> {
  const ancestors = [roots[Symbol.iterator]()];
  while (ancestors.length > 0) {
    const child = ancestors[ancestors.length - 1]!.next();
    if (child.done) {
      ancestors.pop();
      continue;
    }
    const node = graph.getNode(child.value);
    const scope = node ? enter(node) : 'skip';
    // Even an invisible/missing layer consumes budget.
    yield scope === 'skip' ? undefined : node;
    if (scope === 'branch')
      ancestors.push(graph.getChildIds(child.value)[Symbol.iterator]());
  }
}

export interface SelectionScope {
  readonly pageId: string;
  readonly graph: SceneGraphLike;
  readonly components: ComponentIndexReader;
  readonly targets: readonly SceneTarget[];
}

export interface SelectionScopeNode {
  readonly target: SceneTarget;
  readonly node: BaseNode;
  readonly instance?: ResolvedSceneTarget;
}

/**
 * Exact selected subtrees, including logical instance descendants, once each,
 * visible layers only. Yields `undefined` for every unit of work without a node.
 */
export function* walkSelectionScope(
  input: SelectionScope,
): Generator<SelectionScopeNode | undefined> {
  const seenNodes = new Set<string>();
  const seenLayers = new Set<string>();
  const trees = new Map<string, ReturnType<typeof resolveInstanceTree>>();
  const treeFor = (instanceId: string) => {
    if (!trees.has(instanceId))
      trees.set(instanceId, resolveInstanceTree({ ...input, instanceId }));
    return trees.get(instanceId);
  };
  const add = (target: SelectionScopeNode) => {
    if (!target.node.components.appearance.visible) return;
    const address = target.target;
    const seen = address.kind === 'node' ? seenNodes : seenLayers;
    const key =
      address.kind === 'node' ? address.nodeId : sceneTargetKey(address);
    if (seen.has(key)) return;
    seen.add(key);
    return target;
  };
  for (const target of input.targets) {
    if (target.kind === 'instance-layer') {
      if (seenLayers.has(sceneTargetKey(target))) continue;
      yield;
      const tree = treeFor(target.instanceId);
      for (const layer of tree?.layers ?? []) {
        if (
          layer.layerPath.length >= target.layerPath.length &&
          target.layerPath.every((segment, i) => layer.layerPath[i] === segment)
        )
          yield add({
            target: layer.target,
            node: layer.node,
            instance: layer,
          });
        else yield;
      }
      continue;
    }
    const physical = walkSelectionSubtree(
      input.graph,
      [target.nodeId],
      (node) => {
        if (!node.components.appearance.visible || seenNodes.has(node.id))
          return 'skip';
        return node.components.instance ? 'leaf' : 'branch';
      },
    );
    for (const node of physical) {
      if (!node) {
        yield;
      } else if (node.components.instance) {
        yield;
        const tree = treeFor(node.id);
        if (tree) {
          yield add({
            target: tree.root.target,
            node: tree.root.node,
            instance: tree.root,
          });
          for (const layer of tree.layers)
            yield add({
              target: layer.target,
              node: layer.node,
              instance: layer,
            });
        }
      } else {
        // Paint inspection needs the canonical node and its address. Resolving
        // world geometry for each physical descendant needlessly walks ancestors.
        yield add({ target: { kind: 'node', nodeId: node.id }, node });
      }
    }
  }
}

/** Synchronous domain callers and tests consume the same work as the inspector. */
export function finishSelectionWork<T>(work: Iterator<void, T>): T {
  for (let step = work.next(); ; step = work.next()) {
    if (step.done) return step.value;
  }
}
