import {
  EditIntentRejectedError,
  planEditIntents,
  type EditIntent,
  type PlannedEditIntent,
} from '@repo/engine/operations';
import {
  collectionItemIndexByIdentity,
  type CollectionItem,
  type CollectionKey,
  type SceneGraphLike,
} from '@repo/engine/scene';
import {
  textFragmentToPmJson,
  type NodeComponents,
  type PropertyTarget,
} from '@repo/engine/nodes';
import {
  clearValueSourceEntries,
  writeValueSourceEntries,
} from '@repo/engine/tokens';
import type { WorkspaceDoc } from '../design-document/WorkspaceDoc';
import type { ValueSourceWorkspace } from '../design-document/WorkspaceSceneView';
import type { WorkspaceMutationContext } from '../mutations';
import {
  componentSourceScopeRoots,
  componentSourceWritesOfPlans,
  settleComponentSourceScope,
} from './values/componentSourceScope';
import type { ValueSourcePropagationOptions } from './values/propagateValueSources';

export interface ApplyEditIntentsInput {
  readonly pageId: string;
  readonly intents: readonly EditIntent[];
  readonly readOnly?: boolean;
  /**
   * The intents re-resolve values the document already declares (a carried
   * binding settled), so a layer's lock does not refuse them.
   */
  readonly reevaluation?: boolean;
  /** How the bindings an edit's new slot source moves are settled. */
  readonly propagation?: ValueSourcePropagationOptions;
}

/**
 * Plan the complete batch before writing anything, then apply every accepted
 * plan through the page-scoped mutation capability. A rejection throws inside
 * the caller's Workspace action so the whole batch rolls back as one unit.
 * An edit that changes what a slot renders settles the layers drawn through
 * it in the same action.
 */
export function applyEditIntents(
  doc: ValueSourceWorkspace,
  mutation: WorkspaceMutationContext,
  input: ApplyEditIntentsInput,
): readonly PlannedEditIntent[] {
  const outer = pendingSourceRoots.get(mutation);
  const roots =
    outer ??
    new Map<string, { readonly pageId: string; readonly nodeId: string }>();
  if (!outer) pendingSourceRoots.set(mutation, roots);
  try {
    const graph = mutation.scene(input.pageId);
    const plans = planEditIntentsOrThrow(doc, graph, input);
    // Read before the write: whether a plan moves a source is a comparison.
    const sourceWrites = componentSourceWritesOfPlans(
      input.pageId,
      graph,
      plans,
    );
    applyPlannedEditIntents(graph, plans);
    for (const root of componentSourceScopeRoots(doc, sourceWrites))
      roots.set(`${root.pageId}\u0000${root.nodeId}`, root);
    // A nested call (a settle writing a binding) leaves its roots to the
    // outermost one, which settles them once with its own options.
    while (!outer && roots.size > 0) {
      const batch = [...roots.values()];
      roots.clear();
      settleComponentSourceScope(doc, mutation, batch, input.propagation);
    }
    return plans;
  } finally {
    if (!outer) pendingSourceRoots.delete(mutation);
  }
}

/** Source roots an `applyEditIntents` call has yet to settle, per open action. */
const pendingSourceRoots = new WeakMap<
  WorkspaceMutationContext,
  Map<string, { readonly pageId: string; readonly nodeId: string }>
>();

/** @internal Shared executor for already-authorized Workspace operation paths. */
export function applyEditIntentsToGraph(
  doc: Pick<WorkspaceDoc, 'componentIndex'>,
  graph: SceneGraphLike,
  input: ApplyEditIntentsInput,
): readonly PlannedEditIntent[] {
  const plans = planEditIntentsOrThrow(doc, graph, input);
  applyPlannedEditIntents(graph, plans);
  return plans;
}

function planEditIntentsOrThrow(
  doc: Pick<WorkspaceDoc, 'componentIndex'>,
  graph: SceneGraphLike,
  input: ApplyEditIntentsInput,
): readonly PlannedEditIntent[] {
  const result = planEditIntents(
    {
      pageId: input.pageId,
      graph,
      components: doc.componentIndex,
      ...(input.readOnly === undefined ? {} : { readOnly: input.readOnly }),
      ...(input.reevaluation === undefined
        ? {}
        : { reevaluation: input.reevaluation }),
    },
    input.intents,
  );
  if (!result.ok) {
    throw new EditIntentRejectedError(result.intent, result.decision);
  }
  return result.plans;
}

function applyPlannedEditIntents(
  graph: SceneGraphLike,
  plans: readonly PlannedEditIntent[],
): void {
  graph.batchUpdate(() => {
    for (const plan of plans) applyPlannedEditIntent(graph, plan);
  });
}

function applyPlannedEditIntent(
  graph: SceneGraphLike,
  plan: PlannedEditIntent,
): void {
  const write = plan.write;
  if (write.kind === 'instance-source-switch') {
    if (
      write.rootComponentSetId !== undefined ||
      write.rootVariantId !== undefined
    ) {
      const current = graph.getNode(write.rootInstanceId)?.components.instance;
      if (current === undefined) return;
      graph.updateComponent(write.rootInstanceId, 'instance', {
        componentSetId: write.rootComponentSetId ?? current.componentSetId,
        variantId: write.rootVariantId ?? current.variantId,
      });
    }
    if (write.rootSize !== undefined) {
      graph.updateComponent(write.rootInstanceId, 'transform', write.rootSize);
    }
    graph.updateComponent(write.rootInstanceId, 'instanceOverrides', {
      properties: write.overrides,
    });
    return;
  }
  if (write.kind === 'instance-property-override') {
    graph.updateComponent(write.instanceId, 'instanceOverrides', {
      properties: write.properties,
    });
    return;
  }
  if (write.kind === 'node-binding') {
    if (isTextFillProperty(plan.property)) {
      applyPlannedTextFills(graph, write.nodeId, plan);
      return;
    }
    if (plan.intent.kind === 'clear-binding') {
      clearValueSourceEntries(graph, write.nodeId, [write.bindingKey]);
      return;
    }
    if (plan.intent.kind === 'set-binding-source') {
      const source = write.sources[write.bindingKey];
      if (source === undefined) return;
      writeValueSourceEntries(graph, write.nodeId, [
        { target: plan.intent.binding, ...source },
      ]);
      return;
    }
    throw new Error('Node binding plan requires a binding edit intent');
  }
  applyNodeProperty(graph, write.nodeId, plan);
}

function applyNodeProperty(
  graph: SceneGraphLike,
  nodeId: string,
  plan: PlannedEditIntent,
): void {
  const property = plan.property;
  switch (property.kind) {
    case 'node-field':
      graph.updateNode(nodeId, { name: plan.effectiveNode.name });
      return;
    case 'component-field':
      applyComponentField(graph, nodeId, property, plan);
      return;
    case 'collection-item-field':
      applyCollectionItemField(graph, nodeId, property, plan);
      return;
    case 'text-field': {
      const text = plan.effectiveNode.components.text;
      if (text !== undefined) {
        if (property.field === 'fills') {
          applyPlannedTextFills(graph, nodeId, plan);
        } else {
          // Preserve character identities, range bindings and active editor anchors.
          graph.editTextBody(nodeId, (body) =>
            body.replaceContent(textFragmentToPmJson(text.doc)),
          );
        }
      }
      return;
    }
  }
}

function isTextFillProperty(property: PropertyTarget): boolean {
  return (
    (property.kind === 'text-field' && property.field === 'fills') ||
    (property.kind === 'collection-item-field' &&
      property.component === 'fills' &&
      property.range !== undefined)
  );
}

/** Diff into the live CRDT body so ranges and active editors retain their anchors. */
function applyPlannedTextFills(
  graph: SceneGraphLike,
  nodeId: string,
  plan: PlannedEditIntent,
): void {
  const text = plan.effectiveNode.components.text;
  if (text === undefined) return;
  if (
    !graph.editTextBody(nodeId, (body) =>
      body.replaceContent(textFragmentToPmJson(text.doc)),
    )
  )
    return;
  if (
    plan.property.kind === 'text-field' &&
    plan.property.field === 'fills' &&
    plan.property.range === undefined
  ) {
    graph.replaceCollectionItems(
      nodeId,
      'fills',
      plan.effectiveNode.components.fills?.fills ?? [],
    );
  }
  const sources = plan.effectiveNode.components.valueSources?.sources;
  if (sources === undefined) graph.removeComponent(nodeId, 'valueSources');
  else graph.updateComponent(nodeId, 'valueSources', { sources });
}

function applyComponentField(
  graph: SceneGraphLike,
  nodeId: string,
  property: Extract<PropertyTarget, { readonly kind: 'component-field' }>,
  plan: PlannedEditIntent,
): void {
  if (
    (property.component === 'fills' && property.path[0] === 'fills') ||
    (property.component === 'strokes' && property.path[0] === 'strokes') ||
    (property.component === 'effects' && property.path[0] === 'effects')
  ) {
    applyPlannedCollection(graph, nodeId, property.component, plan);
    return;
  }
  const component = plan.effectiveNode.components[property.component];
  if (component === undefined) return;
  if (graph.getNode(nodeId)?.components[property.component] === undefined) {
    graph.updateComponent(nodeId, property.component, component as never);
    return;
  }
  const [field, nestedField] = property.path as readonly [string, string?];
  if (nestedField === undefined) {
    const serialized =
      plan.write.kind === 'node-property' ? plan.write.value : undefined;
    const value =
      plan.write.kind === 'node-structure'
        ? Reflect.get(component, field)
        : serialized?.kind === 'value'
          ? serialized.value
          : property.component === 'children' && field === 'clipContent'
            ? false
            : undefined;
    graph.updateComponent(nodeId, property.component, {
      [field]: value,
    } as never);
    return;
  }
  graph.updateComponent(nodeId, property.component, {
    [field]: Reflect.get(component, field),
  } as never);
}

function applyPlannedCollection(
  graph: SceneGraphLike,
  nodeId: string,
  collection: CollectionKey,
  plan: PlannedEditIntent,
): void {
  const intent = plan.intent;
  if (
    intent.kind === 'update-collection-item' ||
    intent.kind === 'insert-collection-item' ||
    intent.kind === 'remove-collection-item'
  ) {
    if (intent.collection !== collection) return;
    if (intent.kind === 'insert-collection-item') {
      graph.insertCollectionItem(
        nodeId,
        collection,
        { ...intent.item, referenceId: intent.itemId } as never,
        intent.index,
      );
      return;
    }
    const itemId = resolveCollectionItemId(
      graph,
      nodeId,
      collection,
      intent.itemId,
      intent.itemIndex,
    );
    if (itemId === undefined) return;
    if (intent.kind === 'update-collection-item') {
      for (const [field, value] of Object.entries(intent.changes)) {
        if (field === 'referenceId') continue;
        if (value === undefined) {
          graph.clearCollectionItemField(
            nodeId,
            collection,
            itemId,
            field as never,
          );
        } else {
          graph.updateCollectionItem(nodeId, collection, itemId, {
            [field]: value,
          } as never);
        }
      }
      return;
    }
    graph.removeCollectionItem(nodeId, collection, itemId);
    return;
  }

  switch (collection) {
    case 'fills':
      graph.replaceCollectionItems(
        nodeId,
        collection,
        collectionItems(plan.effectiveNode.components.fills, collection),
      );
      return;
    case 'strokes':
      graph.replaceCollectionItems(
        nodeId,
        collection,
        collectionItems(plan.effectiveNode.components.strokes, collection),
      );
      return;
    case 'effects':
      graph.replaceCollectionItems(
        nodeId,
        collection,
        collectionItems(plan.effectiveNode.components.effects, collection),
      );
  }
}

/**
 * The stored id of the item an intent addresses. The item's own id when one
 * carries it (read live, so earlier writes in this transaction count); else the
 * legacy fallback — the intent's id was fabricated for a row stored without
 * one, located by `collectionItemIndexByIdentity` on the view — and that row is
 * stamped with the intent's id now, as part of the write it precedes.
 * `undefined` when the intent names no item, or names a row that turned out to
 * carry a different identity.
 */
function resolveCollectionItemId(
  graph: SceneGraphLike,
  nodeId: string,
  collection: CollectionKey,
  itemId: string,
  itemIndex: number | undefined,
): string | undefined {
  if (graph.getCollectionItem(nodeId, collection, itemId)) return itemId;
  const node = graph.getNode(nodeId);
  const component = node?.components[collection] as
    | Record<string, readonly { readonly referenceId?: string }[]>
    | undefined;
  const items = component?.[collection] ?? [];
  const index = collectionItemIndexByIdentity(items, itemId, itemIndex);
  if (index < 0 || items[index]!.referenceId !== undefined) return undefined;
  const stamped = graph.ensureCollectionItemId(
    nodeId,
    collection,
    index,
    itemId,
  );
  return stamped === itemId ? itemId : undefined;
}

function applyCollectionItemField(
  graph: SceneGraphLike,
  nodeId: string,
  property: Extract<PropertyTarget, { readonly kind: 'collection-item-field' }>,
  plan: PlannedEditIntent,
): void {
  if (isTextFillProperty(property)) {
    applyPlannedTextFills(graph, nodeId, plan);
    return;
  }
  const collection = property.component;
  const itemId = resolveCollectionItemId(
    graph,
    nodeId,
    collection,
    property.itemId,
    undefined,
  );
  if (itemId === undefined) return;
  const serialized =
    plan.write.kind === 'node-property' ? plan.write.value : undefined;
  if (serialized?.kind === 'absent') {
    graph.clearCollectionItemField(
      nodeId,
      collection,
      itemId,
      property.field as never,
    );
    return;
  }

  const effectiveItems = collectionItems(
    plan.effectiveNode.components[collection],
    collection,
  );
  const effective = effectiveItems.find(
    (item) => item.referenceId === property.itemId,
  );
  if (effective === undefined) return;
  const value = Reflect.get(effective, property.field);
  graph.updateCollectionItem(nodeId, collection, itemId, {
    [property.field]: value,
  } as never);
}

function collectionItems<Key extends CollectionKey>(
  component: NodeComponents[Key],
  key: Key,
): readonly CollectionItem<Key>[] {
  const value = (component as Record<string, unknown> | undefined)?.[key];
  return Array.isArray(value) ? (value as readonly CollectionItem<Key>[]) : [];
}
