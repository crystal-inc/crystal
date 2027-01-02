import type { BaseNode } from '@repo/engine/nodes';
import type { SceneGraphLike } from '@repo/engine/scene';
import type {
  PropertySourceResult,
  TokenResolutionSnapshot,
} from '@repo/engine/tokens';
import type { ValueSourceWorkspace } from '../../design-document/WorkspaceSceneView';
import type {
  ConsumerAddress,
  ValueSourceConsumer,
} from '../../indexes/ValueSourceIndex';
import { paintContent, paintItems, rewritesOnlyPaint } from './paintContent';

/**
 * Settles the paint bindings of one propagation. A token colours many layers
 * alike, so a binding is planned (`settle`) once for each content its layer can
 * have, and the layers of equal content get the paint it came to. A binding
 * that was diagnosed, or whose settling did more than repaint, is settled for
 * itself.
 */
export function createAlikePaintSettler(doc: ValueSourceWorkspace) {
  const settled = new Map<
    TokenResolutionSnapshot,
    Map<string, PropertySourceResult | null>
  >();
  return (
    graph: SceneGraphLike,
    node: BaseNode,
    consumer: ValueSourceConsumer,
    snapshot: TokenResolutionSnapshot,
    settle: () => PropertySourceResult | null,
  ): PropertySourceResult | null => {
    const { address } = consumer;
    const paint = ownPaint(node, consumer);
    if (!paint || doc.propertySourceDiagnostics.get(address)) return settle();
    let results = settled.get(snapshot);
    if (!results) settled.set(snapshot, (results = new Map()));
    const key = `${paintContent(node)}\n${paint.binding}`;
    const alike = results.get(key);
    if (alike === undefined) {
      const result = settle();
      const after = graph.getNode(node.id);
      results.set(
        key,
        result && after && onlyRepainted(result, node, after, paint.collection)
          ? result
          : null,
      );
      return result;
    }
    if (alike === null) return settle();
    if (!alike.ok) return alike;
    const value = readdressed(alike.value, address, paint.itemId);
    for (const intent of value.intents)
      if (intent.kind === 'update-collection-item')
        graph.updateCollectionItem(
          node.id,
          paint.collection,
          paint.itemId,
          intent.changes,
        );
    return { ok: true, value };
  };
}

/**
 * The stored paint of `node` itself that `consumer` drives as a whole, if it
 * does. A stop of a gradient is a part of one.
 */
function ownPaint(node: BaseNode, consumer: ValueSourceConsumer) {
  const { bindingTarget } = consumer.address;
  if (node.components.instance || !rewritesOnlyPaint(consumer))
    return undefined;
  if (
    (bindingTarget.kind !== 'fill' && bindingTarget.kind !== 'stroke') ||
    bindingTarget.stopId !== undefined
  )
    return undefined;
  const { collection, itemId } =
    bindingTarget.kind === 'fill'
      ? { collection: 'fills' as const, itemId: bindingTarget.fillKey }
      : { collection: 'strokes' as const, itemId: bindingTarget.strokeKey };
  const position =
    paintItems(node, collection)?.findIndex(
      ({ referenceId }) => referenceId === itemId,
    ) ?? -1;
  if (position < 0) return undefined;
  return {
    collection,
    itemId,
    /** The binding with its paint named by position. */
    binding: JSON.stringify([
      collection,
      position,
      bindingTarget.field,
      consumer.source,
    ]),
  };
}

/** Whether settling left all of the layer but the paints it writes as it was. */
function onlyRepainted(
  result: PropertySourceResult,
  before: BaseNode,
  after: BaseNode,
  collection: 'fills' | 'strokes',
): boolean {
  if (!result.ok) return result.error.code === 'no-op';
  return (
    result.value.intents.every(
      (intent) =>
        intent.kind === 'set-binding-source' ||
        (intent.kind === 'update-collection-item' &&
          Object.values(intent.changes).every((value) => value !== undefined)),
    ) &&
    [...Object.keys(before.components), ...Object.keys(after.components)].every(
      (key) =>
        key === collection ||
        Reflect.get(before.components, key) ===
          Reflect.get(after.components, key),
    )
  );
}

type SettledPaint = Extract<PropertySourceResult, { readonly ok: true }>;

/** What settled one binding, as if it had settled the one at `address`. */
function readdressed(
  value: SettledPaint['value'],
  { sceneTarget, bindingTarget }: ConsumerAddress,
  itemId: string,
): SettledPaint['value'] {
  return {
    ...value,
    bindingTarget: bindingTarget as SettledPaint['value']['bindingTarget'],
    intents: value.intents.map((intent) =>
      intent.kind === 'update-collection-item'
        ? { ...intent, target: sceneTarget, itemId }
        : intent.kind === 'set-binding-source'
          ? { ...intent, target: sceneTarget, binding: bindingTarget }
          : intent,
    ),
  };
}
