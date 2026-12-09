import { jsonEqual } from '@repo/engine/compact';
import type { BaseNode } from '@repo/engine/nodes';
import { planEditIntents } from '@repo/engine/operations';
import { resolveSceneTarget, type SceneTarget } from '@repo/engine/scene';
import {
  bindingTargetKey,
  type TokenResolutionSnapshot,
} from '@repo/engine/tokens';
import { compositeSourceKey } from './compositeSourceKey';
import type { WorkspaceDoc } from '../../design-document/WorkspaceDoc';
import {
  createNodeAwareResolutionReader,
  toPropertySourceTokenSnapshot,
} from './effectiveTokenSnapshot';
import { prepareResolvedWorkspacePropertySource } from './prepareWorkspacePropertySource';
import { propertySourceTargetForConsumer } from './propagateValueSources';

// One successful proof per live physical node and effective Token snapshot.
// A text body can change in place. Its revision covers edits and replacement.
// Virtual occurrences depend on their source layers and are checked each time.
interface MaterializedProof {
  baseFontSize: number;
  bodyRevision: number | undefined;
}
const certified = new WeakMap<
  TokenResolutionSnapshot,
  WeakMap<BaseNode, MaterializedProof>
>();

/** Would importing these nodes' authored sources leave their persisted properties intact? */
export function areValueSourcesMaterialized(
  doc: WorkspaceDoc,
  nodes: Iterable<{ node: BaseNode; pageId: string }>,
): boolean {
  // Raw sync writes can reach the scene before the binding index sees them.
  if (doc.hasUnpublishedChanges) return false;
  const snapshotFor = createNodeAwareResolutionReader(doc, {
    kind: 'canonical',
  });
  const baseFontSize = doc.tokenStore.getBaseFontSize();
  for (const { node, pageId } of nodes) {
    const graph = doc.getPage(pageId)?.sceneGraph;
    if (!graph) return false;
    const context = { pageId, graph, components: doc.componentIndex };
    const direct: SceneTarget = { kind: 'node', nodeId: node.id };
    const directSnapshot = snapshotFor(pageId, graph, direct);
    const physical =
      !node.components.instance && !node.components.instanceOverrides;
    const bodyRevision =
      physical && node.components.text
        ? graph.getTextBodyRevision(node.id)
        : undefined;
    const canReuse =
      physical && (!node.components.text || bodyRevision !== undefined);
    let proofs = certified.get(directSnapshot);
    const previous = canReuse ? proofs?.get(node) : undefined;
    if (
      previous?.baseFontSize === baseFontSize &&
      previous.bodyRevision === bodyRevision
    )
      continue;

    const addresses = doc.valueSourceIndex.getConsumersForNode(pageId, node.id);
    const sources = node.components.valueSources?.sources ?? {};
    // Index observers can be deferred during a transaction. Never certify a partial index.
    if (physical && addresses.length !== Object.keys(sources).length)
      return false;
    const composites = new Set<string>();
    let directResolved: ReturnType<typeof resolveSceneTarget>;
    for (const address of addresses) {
      const source = doc.valueSourceIndex.getSource(address);
      if (!source) return false;
      if (
        physical &&
        !jsonEqual(sources[bindingTargetKey(address.bindingTarget)], source)
      )
        return false;
      const onRoot = address.sceneTarget.kind === 'node';
      const sceneTarget = onRoot ? direct : address.sceneTarget;
      const snapshot = onRoot
        ? directSnapshot
        : snapshotFor(pageId, graph, sceneTarget);
      const bindingTarget = propertySourceTargetForConsumer(
        address,
        source,
        snapshot,
      );
      if (!bindingTarget) return false;
      // A composite plan compares every subfield, including its materialized values.
      // A modifier changes the preparation inputs and needs its own proof.
      if (bindingTarget.kind === 'composite' && source.modifier === undefined) {
        const key = compositeSourceKey(address, source.source, bindingTarget);
        if (composites.has(key)) continue;
        composites.add(key);
      }
      const resolved = onRoot
        ? (directResolved ??= resolveSceneTarget({
            ...context,
            target: direct,
          }))
        : resolveSceneTarget({ ...context, target: sceneTarget });
      if (!resolved) return false;
      const prepared = prepareResolvedWorkspacePropertySource(
        doc,
        graph,
        {
          pageId,
          sceneTarget,
          bindingTarget,
          authoredSource: source.source,
          preserveOverrides: bindingTarget.kind === 'composite',
          tokenSnapshot: toPropertySourceTokenSnapshot(snapshot),
          ...(source.modifier === undefined
            ? {}
            : { modifier: source.modifier }),
        },
        baseFontSize,
        resolved,
      );
      // Import retains a refused atomic source only if its binding can be written unchanged.
      if (!prepared.ok && bindingTarget.kind === 'composite') return false;
      const plan = planEditIntents(
        context,
        prepared.ok
          ? prepared.value.intents
          : [
              {
                kind: 'set-binding-source',
                target: sceneTarget,
                binding: address.bindingTarget,
                source,
              },
            ],
        resolved,
      );
      if (!plan.ok || plan.plans.length) return false;
    }
    if (canReuse) {
      if (!proofs) {
        proofs = new WeakMap();
        certified.set(directSnapshot, proofs);
      }
      proofs.set(node, { baseFontSize, bodyRevision });
    }
  }
  return true;
}
