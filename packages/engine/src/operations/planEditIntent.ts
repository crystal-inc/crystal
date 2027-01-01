import type * as Y from 'yjs';
import {
  hasScopedTextFillSource,
  reconcileTextFillSources,
  setScopedTextFillSource,
} from '../tokens/binding/textFillSources';
import { resolveTextRange } from '../nodes/text/textRange';
import { canonicalJsonStringify, cloneCanonicalJson } from '@repo/shared';
import {
  isProgramEffect,
  type BuiltinEffect,
  type Fill,
  type Paint,
} from '@repo/paint';
import {
  getPropertyDefinition,
  cloneValueSource,
  materializePropertyOverrideOnNode,
  materializePropertyValueOnNode,
  propertyOverrideValuesEqual,
  propertyTargetKey,
  resolveEditDecision,
  resolveTargetEditDecision,
  serializePropertyOverrideValue,
} from '../nodes/propertySchema/accessors';
import { NODE_PROPERTY_SCHEMA } from '../nodes/propertySchema/schema';
import type {
  EditDecision,
  PropertyTarget,
} from '../nodes/propertySchema/types';
import type { BaseNode, NodeComponents, ValueSource } from '../nodes/types';
import { textFragmentToPmJson } from '../nodes/text/textDocFragment';
import {
  materializeTextFillScope,
  readTextFillRuns,
  readTextRangeFills,
} from '../nodes/text/textFills';
import type {
  InstancePropertyOverride,
  SerializedPropertyValue,
} from '../scene/componentIdentity';
import {
  getInstancePropertyOverride,
  setInstancePropertyOverride,
} from '../scene/instanceOverrideStorage';
import { resolveInstanceCollectionSource } from '../scene/instanceAppearance';
import { collectionItemIndexByIdentity } from '../scene/collectionItemIdentity';
import { isInstanceRootOverrideProperty } from '../scene/instanceOverrideGroups';
import {
  inheritedNodeOf,
  resolveSceneTarget,
  textRangeReferenceForTarget,
  type ResolvedSceneTarget,
  type ResolveSceneTargetInput,
} from '../scene/resolveSceneTarget';
import {
  COLLECTION_KEYS,
  type CollectionItem,
  type CollectionKey,
} from '../scene/SceneGraphLike';
import type {
  CollectionEditIntent,
  BindingEditIntent,
  EditIntent,
  SetPropertyIntent,
  SetStructureIntent,
} from './editIntents';
import {
  planInstanceSourceSwitch,
  planVariantSwitch,
  type PlannedInstanceSourceSwitchWrite,
} from './planVariantSwitch';
import { sceneTargetKey, type SceneTarget } from '../scene/targets';
import {
  bindingTargetKey,
  bindingTargetToPropertyTarget,
  parseBindingTargetKey,
  type BindingTarget,
} from '../tokens/binding/targets';
import { componentSourceWouldCreateCycle } from '../nodes/typeConfig/wouldCreateComponentCycle';
import { componentSetsAround } from './componentSetsAround';
import { permitsInstanceRootLayoutOverride } from './instanceLayoutAuthority';

export interface EditIntentPlanningContext extends Omit<
  ResolveSceneTargetInput,
  'target'
> {
  readonly readOnly?: boolean;
  /**
   * Every intent re-resolves a value the document already declares (Token
   * propagation, diagnostics reconcile), so a layer's lock does not refuse it.
   */
  readonly reevaluation?: boolean;
}

/** The planning context's write policy, as each target context carries it. */
function targetPolicy(context: EditIntentPlanningContext): {
  readonly readOnly?: boolean;
  readonly reevaluation?: boolean;
} {
  return {
    ...(context.readOnly === undefined ? {} : { readOnly: context.readOnly }),
    ...(context.reevaluation === undefined
      ? {}
      : { reevaluation: context.reevaluation }),
  };
}

export type PlannedPropertyWrite =
  | {
      readonly kind: 'node-property';
      readonly nodeId: string;
      readonly property: PropertyTarget;
      readonly value: SerializedPropertyValue;
    }
  | {
      readonly kind: 'node-structure';
      readonly nodeId: string;
    }
  | {
      readonly kind: 'instance-property-override';
      readonly instanceId: string;
      readonly override: InstancePropertyOverride;
      readonly properties: readonly InstancePropertyOverride[];
    }
  | {
      readonly kind: 'node-binding';
      readonly nodeId: string;
      readonly bindingKey: string;
      readonly sources: NonNullable<NodeComponents['valueSources']>['sources'];
    }
  | PlannedInstanceSourceSwitchWrite;

export interface PlannedEditIntent {
  readonly intent: EditIntent;
  readonly property: PropertyTarget;
  readonly effectiveNode: BaseNode;
  readonly write: PlannedPropertyWrite;
}

export type PlanEditIntentResult =
  | {
      readonly ok: true;
      readonly decision: { readonly enabled: true };
      readonly plan: PlannedEditIntent | null;
    }
  | {
      readonly ok: false;
      readonly decision: Extract<EditDecision, { readonly enabled: false }>;
    };

export class EditIntentRejectedError extends Error {
  readonly decision: Extract<EditDecision, { readonly enabled: false }>;
  readonly intent: EditIntent;

  constructor(
    intent: EditIntent,
    decision: Extract<EditDecision, { readonly enabled: false }>,
  ) {
    super(`Edit intent rejected: ${decision.reason}`);
    this.name = 'EditIntentRejectedError';
    this.intent = intent;
    this.decision = decision;
  }
}

export type PlanEditIntentsResult =
  | {
      readonly ok: true;
      readonly plans: readonly PlannedEditIntent[];
    }
  | {
      readonly ok: false;
      readonly intent: EditIntent;
      readonly decision: Extract<EditDecision, { readonly enabled: false }>;
    };

const COLLECTION_PROPERTIES = {
  fills: {
    kind: 'component-field',
    component: 'fills',
    path: ['fills'],
  },
  strokes: {
    kind: 'component-field',
    component: 'strokes',
    path: ['strokes'],
  },
  effects: {
    kind: 'component-field',
    component: 'effects',
    path: ['effects'],
  },
} as const satisfies Record<CollectionKey, PropertyTarget>;

/** Resolve policy and turn one semantic intent into its canonical pure write. */
export function planEditIntent(
  context: EditIntentPlanningContext,
  intent: EditIntent,
): PlanEditIntentResult {
  const resolved = resolveSceneTarget({
    pageId: context.pageId,
    graph: context.graph,
    components: context.components,
    target: intent.target,
  });
  if (resolved === undefined) return unsupported();
  return planResolvedIntent(context, intent, resolved);
}

function planResolvedIntent(
  context: EditIntentPlanningContext,
  intent: EditIntent,
  resolved: ResolvedSceneTarget,
  effectiveNode = resolved.node,
  retainInheritedCollection = false,
): PlanEditIntentResult {
  if (intent.kind === 'switch-component') {
    return planInstanceSourceSwitch({
      pageId: context.pageId,
      graph: context.graph,
      components: context.components,
      ...(context.readOnly === undefined ? {} : { readOnly: context.readOnly }),
      intent,
      resolved,
      effectiveNode,
    });
  }
  if (intent.kind === 'switch-variant') {
    return planVariantSwitch({
      pageId: context.pageId,
      graph: context.graph,
      components: context.components,
      ...(context.readOnly === undefined ? {} : { readOnly: context.readOnly }),
      intent,
      resolved,
      effectiveNode,
    });
  }
  if (intent.kind === 'set-property') {
    return planSetPropertyIntent(
      context,
      intent,
      resolved,
      effectiveNode,
      retainInheritedCollection,
    );
  }
  if (intent.kind === 'set-structure') {
    return planSetStructureIntent(context, intent, effectiveNode);
  }
  if (intent.kind === 'clear-binding' || intent.kind === 'set-binding-source') {
    return planBindingIntent(context, intent, resolved, effectiveNode);
  }
  return planCollectionIntent(context, intent, resolved, effectiveNode);
}

function planSetStructureIntent(
  context: EditIntentPlanningContext,
  intent: SetStructureIntent,
  effectiveNode: BaseNode,
): PlanEditIntentResult {
  const definition = getPropertyDefinition(intent.property);
  if (definition.kind !== 'structural') return unsupported();
  const decision = resolveEditDecision({
    property: intent.property,
    targets: [
      {
        target: intent.target,
        node: effectiveNode,
        ...targetPolicy(context),
      },
    ],
  });
  if (!decision.enabled) return { ok: false, decision };
  if (intent.target.kind !== 'node') return unsupported();
  const value = cloneCanonicalJson(intent.value);
  const current = readPropertyValue(effectiveNode, intent.property);
  if (canonicalJsonStringify(current) === canonicalJsonStringify(value)) {
    return { ok: true, decision, plan: null };
  }
  return {
    ok: true,
    decision,
    plan: {
      intent,
      property: intent.property,
      effectiveNode: materializePropertyValueOnNode(
        effectiveNode,
        intent.property,
        value,
      ),
      write: {
        kind: 'node-structure',
        nodeId: intent.target.nodeId,
      },
    },
  };
}

function planBindingIntent(
  context: EditIntentPlanningContext,
  intent: BindingEditIntent,
  resolved: ResolvedSceneTarget,
  effectiveNode: BaseNode,
): PlanEditIntentResult {
  const property = bindingTargetToPropertyTarget(intent.binding);
  const bindingKey = bindingTargetKey(intent.binding);
  if (
    property.kind === 'collection-item-field' &&
    resolved.rootInstance !== undefined &&
    effectiveNode.components[property.component] === undefined
  ) {
    const source = inheritedCollectionOwner(
      context,
      resolved,
      effectiveNode,
      property.component,
    );
    const current = source?.components.valueSources?.sources[bindingKey];
    const next = intent.kind === 'clear-binding' ? undefined : intent.source;
    if (
      canonicalJsonStringify(current ?? null) ===
      canonicalJsonStringify(next ?? null)
    ) {
      const decision = resolveEditDecision({
        property,
        targets: [
          {
            target: intent.target,
            textRangeReference: textRangeReferenceForTarget(resolved),
            node: withEffectiveCollectionSource(
              context,
              resolved,
              effectiveNode,
              property.component,
            ),
            ...targetPolicy(context),
          },
        ],
      });
      return decision.enabled
        ? { ok: true, decision, plan: null }
        : { ok: false, decision };
    }
    if (intent.kind === 'clear-binding' && current !== undefined) {
      // Detach inheritance by capturing the collection's current values locally.
      // The batch planner retains sources on unchanged, unaddressed rows.
      const captured = withEffectiveCollectionSource(
        context,
        resolved,
        effectiveNode,
        property.component,
      );
      const decision = resolveEditDecision({
        property,
        targets: [
          {
            target: intent.target,
            textRangeReference: textRangeReferenceForTarget(resolved),
            node: captured,
            ...targetPolicy(context),
          },
        ],
      });
      if (!decision.enabled) return { ok: false, decision };
      return planPropertyValue(
        context,
        intent,
        COLLECTION_PROPERTIES[property.component],
        collectionItems(
          captured.components[property.component],
          property.component,
        ),
        resolved,
        effectiveNode,
      );
    }
  }
  const clearsOrphanNodeBinding =
    intent.kind === 'clear-binding' &&
    intent.target.kind === 'node' &&
    effectiveNode.components.valueSources?.sources[bindingKey] !== undefined;
  const shapeDecision = resolveEditDecision({
    property,
    targets: [
      {
        target: intent.target,
        textRangeReference: textRangeReferenceForTarget(resolved),
        node: effectiveNode,
        ...targetPolicy(context),
      },
    ],
  });
  const decision =
    shapeDecision.enabled === false &&
    shapeDecision.reason === 'unsupported' &&
    clearsOrphanNodeBinding
      ? resolveTargetEditDecision(context)
      : shapeDecision;
  if (!decision.enabled) return { ok: false, decision };

  const writesInstanceOverride =
    resolved.rootInstance !== undefined &&
    isInstanceRootOverrideProperty(property);
  if (intent.target.kind === 'node' && !writesInstanceOverride) {
    const nextSource =
      intent.kind === 'clear-binding'
        ? undefined
        : cloneValueSource(intent.source);
    const reference =
      textRangeReferenceForTarget(resolved) ??
      effectiveNode.components.text?.doc;
    const ranged =
      intent.binding.kind === 'fill' &&
      intent.binding.range !== undefined &&
      reference !== undefined &&
      effectiveNode.components.text !== undefined;
    // A non-ranged write affects one slot. Comparing the complete source bag
    // here serializes every other binding twice for each idempotent write.
    if (!ranged) {
      const previous =
        effectiveNode.components.valueSources?.sources[bindingKey];
      if (
        previous === nextSource ||
        (previous !== undefined &&
          nextSource !== undefined &&
          canonicalJsonStringify(previous) ===
            canonicalJsonStringify(nextSource))
      ) {
        return { ok: true, decision, plan: null };
      }
    }
    const bindingNode = ranged
      ? materializeTextFillScope(
          effectiveNode,
          intent.binding.range!,
          reference,
        )
      : effectiveNode;
    const current = ranged
      ? reconcileTextFillSources(
          effectiveNode,
          bindingNode,
          resolveTextRange(reference!, intent.binding.range!),
          reference,
        )
      : (effectiveNode.components.valueSources?.sources ?? {});
    let sources = { ...current };
    if (ranged)
      sources = setScopedTextFillSource(
        sources,
        intent.binding as Extract<typeof intent.binding, { kind: 'fill' }>,
        nextSource,
        reference!,
      );
    else if (nextSource === undefined) delete sources[bindingKey];
    else sources[bindingKey] = nextSource;
    if (
      ranged &&
      canonicalJsonStringify(sources) ===
        canonicalJsonStringify(
          effectiveNode.components.valueSources?.sources ?? {},
        ) &&
      (bindingNode === effectiveNode ||
        textDocumentsEqual(bindingNode, effectiveNode))
    )
      return { ok: true, decision, plan: null };
    return {
      ok: true,
      decision,
      plan: {
        intent,
        property,
        effectiveNode: {
          ...bindingNode,
          components: {
            ...bindingNode.components,
            valueSources: { sources },
          },
        },
        write: {
          kind: 'node-binding',
          nodeId: intent.target.nodeId,
          bindingKey,
          sources,
        },
      },
    };
  }

  const rootInstance = resolved.rootInstance;
  if (rootInstance === undefined) return unsupported();
  const overrides = rootInstance.components.instanceOverrides?.properties ?? [];
  const existing = getInstancePropertyOverride(
    overrides,
    resolved.layerPath,
    property,
  );
  const reference = textRangeReferenceForTarget(resolved);
  const inheritedBinding =
    inheritedNodeOf(resolved).components.valueSources?.sources[bindingKey] ??
    (intent.binding.kind === 'fill' &&
    intent.binding.range !== undefined &&
    reference !== undefined &&
    hasScopedTextFillSource(effectiveNode, intent.binding, reference)
      ? true
      : undefined);
  if (
    intent.kind === 'clear-binding' &&
    inheritedBinding === undefined &&
    (existing?.value.kind !== 'value' ||
      existing.value.valueSource === undefined)
  ) {
    return { ok: true, decision, plan: null };
  }
  // Collection replacement may have changed this row earlier in the batch;
  // attach its source to the current row, not a prior field override's value.
  // Text fields remain document-backed and need their serialized override.
  const value =
    property.kind === 'collection-item-field'
      ? readPropertyValue(effectiveNode, property, reference)
      : existing?.value.kind === 'value'
        ? existing.value.value
        : readPropertyValue(effectiveNode, property, reference);
  return planPropertyValue(
    context,
    intent,
    property,
    value,
    resolved,
    effectiveNode,
    intent.kind === 'set-binding-source' ? intent.source : undefined,
    false,
  );
}

function planSetPropertyIntent(
  context: EditIntentPlanningContext,
  intent: SetPropertyIntent,
  resolved: ResolvedSceneTarget,
  effectiveNode: BaseNode,
  retainInheritedCollection: boolean,
): PlanEditIntentResult {
  if (swapValueWouldCreateCycle(context, intent, resolved, effectiveNode))
    return unsupported();
  if (
    intent.property.kind === 'collection-item-field' &&
    resolved.rootInstance !== undefined &&
    effectiveNode.components[intent.property.component] === undefined
  ) {
    const collection = intent.property.component;
    const base = withEffectiveCollectionSource(
      context,
      resolved,
      effectiveNode,
      collection,
    );
    const decision = resolveEditDecision({
      property: intent.property,
      targets: [
        {
          target: intent.target,
          textRangeReference: textRangeReferenceForTarget(resolved),
          node: base,
          ...targetPolicy(context),
        },
      ],
    });
    if (!decision.enabled) return { ok: false, decision };
    const next = materializePropertyOverrideOnNode(
      base,
      intent.property,
      serializePropertyOverrideValue(intent.property, intent.value as never),
      textRangeReferenceForTarget(resolved),
    );
    // The first item edit owns a collection override; subsequent item edits
    // address that collection through the same canonical property path.
    return planPropertyValue(
      context,
      intent,
      COLLECTION_PROPERTIES[collection],
      collectionItems(next.components[collection], collection),
      resolved,
      base,
      undefined,
      !retainInheritedCollection,
    );
  }
  if (
    intent.property.kind === 'text-field' &&
    intent.property.field === 'fills' &&
    effectiveNode.components.text !== undefined
  ) {
    const current = readTextRangeFills(
      effectiveNode.components.text.doc,
      effectiveNode.components.fills?.fills ?? [],
      intent.property.range,
      textRangeReferenceForTarget(resolved),
    );
    const next = intent.value as Fill[];
    const runs = readTextFillRuns(
      effectiveNode.components.text.doc,
      effectiveNode.components.fills?.fills ?? [],
      intent.property.range,
      textRangeReferenceForTarget(resolved),
    );
    const canSkip =
      intent.property.range !== undefined ||
      !runs.some((run) => !run.inherited);
    if (
      canSkip &&
      current !== undefined &&
      canonicalJsonStringify(current) === canonicalJsonStringify(next) &&
      runs.every(
        (run) =>
          canonicalJsonStringify(run.fills) === canonicalJsonStringify(next),
      )
    ) {
      const decision = resolveEditDecision({
        property: intent.property,
        targets: [
          {
            target: intent.target,
            textRangeReference: textRangeReferenceForTarget(resolved),
            node: effectiveNode,
            ...targetPolicy(context),
          },
        ],
      });
      return decision.enabled
        ? { ok: true, decision, plan: null }
        : { ok: false, decision };
    }
  }
  return planPropertyValue(
    context,
    intent,
    intent.property,
    intent.value,
    resolved,
    effectiveNode,
  );
}

/** Whether the value of a swap property puts a component inside itself. */
function swapValueWouldCreateCycle(
  { pageId, graph, components }: EditIntentPlanningContext,
  { property, value }: SetPropertyIntent,
  resolved: ResolvedSceneTarget,
  { components: { instance } }: BaseNode,
): boolean {
  if (
    instance === undefined ||
    typeof value !== 'string' ||
    property.kind !== 'component-field' ||
    property.component !== 'componentProperties' ||
    property.path[0] !== 'values'
  )
    return false;
  const source = components.resolveComponentSet({
    pageId,
    nodeId: instance.componentSetId,
  });
  const definition =
    source?.node.components.componentPropertyDefs?.definitions.find(
      ({ id }) => id === property.path[1],
    );
  if (source === undefined || definition?.type !== 'instanceSwap') return false;
  return componentSourceWouldCreateCycle({
    enclosing: componentSetsAround({
      pageId,
      graph,
      components,
      resolved,
      of: 'slots',
    }),
    // A slot resolves its swap on the page of the component that holds it.
    source: { pageId: source.address.pageId, nodeId: value },
    resolveComponentSet: (reference) =>
      components.resolveComponentSet(reference),
  });
}

function planCollectionIntent(
  context: EditIntentPlanningContext,
  intent: CollectionEditIntent,
  resolved: ResolvedSceneTarget,
  effectiveNode: BaseNode,
): PlanEditIntentResult {
  const base = withEffectiveCollectionSource(
    context,
    resolved,
    effectiveNode,
    intent.collection,
  );
  const current = collectionItems(
    base.components[intent.collection],
    intent.collection,
  );
  if (base.components[intent.collection] === undefined) return unsupported();

  intent = normalizeEffectTypeChange(current, intent);
  const next = applyCollectionIntent(current, intent);
  // An update has already compared the changed item without its reference
  // id. Insert and remove change the length. Only replacement can still
  // yield the same list (including a replacement of reference ids alone).
  if (
    next === null ||
    (intent.kind === 'replace-collection' &&
      collectionValuesEqual(current, next))
  ) {
    const decision = collectionDecision(context, intent, base);
    return decision.enabled
      ? { ok: true, decision, plan: null }
      : { ok: false, decision };
  }
  const property = COLLECTION_PROPERTIES[intent.collection];
  // A difference ignoring ids also proves a difference including ids.
  // Keep the normal policy check, detached write and materialization, but
  // don't serialize both entire collections again to decide the same thing.
  return planPropertyValue(
    context,
    intent,
    property,
    next,
    resolved,
    base,
    undefined,
    false,
  );
}

function collectionDecision(
  context: EditIntentPlanningContext,
  intent: CollectionEditIntent,
  node: BaseNode,
): EditDecision {
  return resolveEditDecision({
    property: COLLECTION_PROPERTIES[intent.collection],
    targets: [
      {
        target: intent.target,
        node,
        ...targetPolicy(context),
      },
    ],
  });
}

function planPropertyValue(
  context: EditIntentPlanningContext,
  intent: EditIntent,
  property: PropertyTarget,
  value: unknown,
  resolved: ResolvedSceneTarget,
  baseNode: BaseNode,
  valueSource?: ValueSource,
  skipWhenValueMatches = true,
): PlanEditIntentResult {
  const decision = resolveEditDecision({
    property,
    targets: [
      {
        target: intent.target,
        textRangeReference: textRangeReferenceForTarget(resolved),
        node: baseNode,
        ...targetPolicy(context),
      },
    ],
  });
  if (!decision.enabled) return { ok: false, decision };

  const serialized = serializePropertyOverrideValue(
    property,
    value as never,
    valueSource,
  ) as SerializedPropertyValue;
  if (
    resolved.rootInstance !== undefined &&
    resolved.layerPath.length === 0 &&
    !permitsInstanceRootLayoutOverride(baseNode, property, serialized)
  ) {
    return {
      ok: false,
      decision: { enabled: false, reason: 'restricted-by-instance' },
    };
  }
  const materializedNode = materializePropertyOverrideOnNode(
    baseNode,
    property,
    serialized,
    textRangeReferenceForTarget(resolved),
  );
  if (skipWhenValueMatches) {
    const unchanged =
      property.kind === 'text-field'
        ? textDocumentsEqual(baseNode, materializedNode) &&
          (property.field !== 'fills' ||
            canonicalJsonStringify(baseNode.components.fills) ===
              canonicalJsonStringify(materializedNode.components.fills))
        : propertyOverrideValuesEqual(
            property,
            serializePropertyOverrideValue(
              property,
              readPropertyValue(baseNode, property) as never,
            ) as SerializedPropertyValue,
            serialized,
          );
    if (unchanged) {
      return { ok: true, decision, plan: null };
    }
  }

  const writesInstanceOverride =
    resolved.rootInstance !== undefined &&
    isInstanceRootOverrideProperty(property);
  // A direct node property write and its binding metadata are two independent
  // storage mutations. Keep the binding in the provisional view until an
  // explicit binding intent changes it; otherwise a following clear-binding
  // intent is incorrectly optimized away even though the property write does
  // not persist the materializer's valueSources side effect.
  const effectiveNode =
    intent.target.kind === 'node' &&
    !writesInstanceOverride &&
    !(property.kind === 'text-field' && property.field === 'fills')
      ? withPreservedValueSources(materializedNode, baseNode)
      : materializedNode;
  if (intent.target.kind === 'node' && !writesInstanceOverride) {
    return {
      ok: true,
      decision,
      plan: {
        intent,
        property,
        effectiveNode,
        write: {
          kind: 'node-property',
          nodeId: intent.target.nodeId,
          property,
          value: serialized,
        },
      },
    };
  }

  const rootInstance = resolved.rootInstance;
  if (rootInstance === undefined) return unsupported();
  const override = {
    layerPath: resolved.layerPath,
    property,
    value: serialized,
  } as InstancePropertyOverride;
  const current = rootInstance.components.instanceOverrides?.properties ?? [];
  const properties = setInstancePropertyOverride(
    current,
    override,
    textRangeReferenceForTarget(resolved),
  );
  // An override list that comes out as it is writes nothing.
  if (sameOverrides(current, properties))
    return { ok: true, decision, plan: null };

  return {
    ok: true,
    decision,
    plan: {
      intent,
      property,
      effectiveNode,
      write: {
        kind: 'instance-property-override',
        instanceId: rootInstance.id,
        override,
        properties,
      },
    },
  };
}

function sameOverrides(
  left: readonly InstancePropertyOverride[],
  right: readonly InstancePropertyOverride[],
): boolean {
  if (left.length !== right.length) return false;
  try {
    return canonicalJsonStringify(left) === canonicalJsonStringify(right);
  } catch {
    // A value that is not plain data (a live text body) is never assumed equal.
    return false;
  }
}

function textDocumentsEqual(left: BaseNode, right: BaseNode): boolean {
  const leftDoc = left.components.text?.doc;
  const rightDoc = right.components.text?.doc;
  if (leftDoc === undefined || rightDoc === undefined) return false;
  return (
    canonicalJsonStringify(textFragmentToPmJson(leftDoc)) ===
    canonicalJsonStringify(textFragmentToPmJson(rightDoc))
  );
}

function withPreservedValueSources(node: BaseNode, source: BaseNode): BaseNode {
  const components = { ...node.components };
  const valueSources = source.components.valueSources;
  if (valueSources === undefined) delete components.valueSources;
  else components.valueSources = valueSources;
  return { ...node, components };
}

function inheritedCollectionOwner(
  context: EditIntentPlanningContext,
  resolved: ResolvedSceneTarget,
  node: BaseNode,
  collection: CollectionKey,
): BaseNode | undefined {
  return resolved.target.kind === 'instance-layer'
    ? resolved.activeVariant
    : resolveInstanceCollectionSource(context, node, collection);
}

function withEffectiveCollectionSource(
  context: EditIntentPlanningContext,
  resolved: ResolvedSceneTarget,
  node: BaseNode,
  collection: CollectionKey,
): BaseNode {
  if (node.components[collection] !== undefined) return node;
  const inherited = inheritedCollectionOwner(
    context,
    resolved,
    node,
    collection,
  )?.components[collection];
  const component = inherited ?? NODE_PROPERTY_SCHEMA[collection].create?.();
  return component === undefined
    ? node
    : {
        ...node,
        components: { ...node.components, [collection]: component },
      };
}

function normalizeEffectTypeChange(
  current: readonly CollectionItem<CollectionKey>[],
  intent: CollectionEditIntent,
): CollectionEditIntent {
  if (
    intent.kind !== 'update-collection-item' ||
    intent.collection !== 'effects' ||
    intent.changes.type === undefined
  )
    return intent;
  const previous =
    current[
      collectionItemIndexByIdentity(current, intent.itemId, intent.itemIndex)
    ];
  if (
    !previous ||
    !('type' in previous) ||
    previous.type === intent.changes.type
  )
    return intent;
  return intent.changes.type === 'blur' ||
    intent.changes.type === 'backgroundBlur'
    ? {
        ...intent,
        changes: {
          ...intent.changes,
          color: undefined,
          offset: undefined,
          spread: undefined,
          blendMode: undefined,
        },
      }
    : intent;
}

function applyCollectionIntent<Key extends CollectionKey>(
  current: readonly CollectionItem<Key>[],
  intent: Extract<CollectionEditIntent, { readonly collection: Key }>,
): readonly CollectionItem<Key>[] | null {
  switch (intent.kind) {
    case 'update-collection-item': {
      const index = collectionItemIndexByIdentity(
        current,
        intent.itemId,
        intent.itemIndex,
      );
      if (index < 0) return null;
      const existing = current[index]!;
      const updated = { ...existing, ...intent.changes } as CollectionItem<Key>;
      for (const [field, value] of Object.entries(intent.changes)) {
        if (value === undefined) Reflect.deleteProperty(updated, field);
      }
      if (collectionItemValuesEqual(existing, updated)) return null;
      const next = [...current];
      next[index] = {
        ...updated,
        referenceId: existing.referenceId ?? intent.itemId,
      };
      return next;
    }
    case 'insert-collection-item': {
      const index = Math.max(
        0,
        Math.min(intent.index ?? current.length, current.length),
      );
      const next = [...current];
      next.splice(index, 0, {
        ...intent.item,
        referenceId: intent.itemId,
      } as CollectionItem<Key>);
      return next;
    }
    case 'remove-collection-item': {
      const index = collectionItemIndexByIdentity(
        current,
        intent.itemId,
        intent.itemIndex,
      );
      if (index < 0) return null;
      return current.filter((_, itemIndex) => itemIndex !== index);
    }
    case 'replace-collection':
      return cloneCanonicalJson(intent.items) as readonly CollectionItem<Key>[];
  }
}

function collectionValuesEqual<Key extends CollectionKey>(
  left: readonly CollectionItem<Key>[],
  right: readonly CollectionItem<Key>[],
): boolean {
  return (
    left.length === right.length &&
    left.every((item, index) => collectionItemValuesEqual(item, right[index]!))
  );
}

function collectionItemValuesEqual<Key extends CollectionKey>(
  left: CollectionItem<Key>,
  right: CollectionItem<Key>,
): boolean {
  const { referenceId: _leftId, ...leftValue } = left;
  const { referenceId: _rightId, ...rightValue } = right;
  return (
    canonicalJsonStringify(leftValue) === canonicalJsonStringify(rightValue)
  );
}

function collectionItems<Key extends CollectionKey>(
  component: NodeComponents[Key],
  key: Key,
): readonly CollectionItem<Key>[] {
  const value = (component as Record<string, unknown> | undefined)?.[key];
  return Array.isArray(value) ? (value as readonly CollectionItem<Key>[]) : [];
}

function readPropertyValue(
  node: BaseNode,
  property: PropertyTarget,
  reference?: Y.XmlFragment,
): unknown {
  switch (property.kind) {
    case 'node-field':
      return node.name;
    case 'component-field': {
      let value: unknown = node.components[property.component];
      for (const field of property.path) {
        if (value === undefined || value === null || typeof value !== 'object')
          return undefined;
        value = Reflect.get(value, field);
      }
      return value;
    }
    case 'collection-item-field': {
      if (
        property.component === 'fills' &&
        property.range !== undefined &&
        node.components.text !== undefined
      ) {
        const values = readTextFillRuns(
          node.components.text.doc,
          node.components.fills?.fills ?? [],
          property.range,
          reference,
        ).flatMap<unknown>((run) => {
          const fill = run.fills.find(
            (fill) => fill.referenceId === property.itemId,
          );
          if (!fill) return [];
          if ('stopId' in property)
            return fill.paint.type === 'solid' ||
              fill.paint.type === 'image' ||
              fill.paint.type === 'program'
              ? []
              : fill.paint.stops
                  .filter((stop) => stop.id === property.stopId)
                  .map((stop) => stop.color);
          return [Reflect.get(fill, property.field)];
        });
        return values.length > 0 &&
          values.every(
            (value) =>
              canonicalJsonStringify(value) ===
              canonicalJsonStringify(values[0]),
          )
          ? values[0]
          : undefined;
      }
      const items = collectionItems(
        node.components[property.component],
        property.component,
      );
      const item = items.find(
        (candidate) => candidate.referenceId === property.itemId,
      );
      if (item === undefined) return undefined;
      const value = Reflect.get(item, property.field);
      if ('stopId' in property) {
        const paint = value as import('@repo/paint').Paint;
        return paint.type === 'solid' ||
          paint.type === 'image' ||
          paint.type === 'program'
          ? undefined
          : paint.stops.find((stop) => stop.id === property.stopId)?.color;
      }
      return 'subField' in property && value !== undefined && value !== null
        ? Reflect.get(value, property.subField)
        : value;
    }
    case 'text-field':
      return property.field === 'fills' && node.components.text !== undefined
        ? readTextRangeFills(
            node.components.text.doc,
            node.components.fills?.fills ?? [],
            property.range,
          )
        : undefined;
  }
}

function bindingAddressKey(target: SceneTarget, bindingKey: string): string {
  return JSON.stringify([sceneTargetKey(target), bindingKey]);
}

/** A first collection override retains the drivers of its unchanged rows. */
function inheritedCollectionSourceIntents(
  context: EditIntentPlanningContext,
  resolved: ResolvedSceneTarget,
  before: BaseNode,
  after: BaseNode,
  addressedBindings: ReadonlySet<string>,
): BindingEditIntent[] {
  if (resolved.rootInstance === undefined) return [];
  const inherited: BindingEditIntent[] = [];
  for (const collection of COLLECTION_KEYS) {
    if (
      before.components[collection] !== undefined ||
      after.components[collection] === undefined
    )
      continue;
    const owner = inheritedCollectionOwner(
      context,
      resolved,
      before,
      collection,
    );
    if (owner === undefined) continue;
    for (const [key, source] of Object.entries(
      owner.components.valueSources?.sources ?? {},
    )) {
      let binding: BindingTarget;
      try {
        binding = parseBindingTargetKey(key);
      } catch {
        continue;
      }
      const property = bindingTargetToPropertyTarget(binding);
      if (
        property.kind !== 'collection-item-field' ||
        property.component !== collection
      )
        continue;
      if (addressedBindings.has(bindingAddressKey(resolved.target, key)))
        continue;
      const previous = readPropertyValue(owner, property);
      const next = readPropertyValue(after, property);
      if (
        next === undefined ||
        canonicalJsonStringify(previous) !== canonicalJsonStringify(next)
      )
        continue;
      inherited.push({
        kind: 'set-binding-source',
        target: resolved.target,
        binding,
        source,
      });
    }
  }
  return inherited;
}

function unsupported(): PlanEditIntentResult {
  return {
    ok: false,
    decision: { enabled: false, reason: 'unsupported' },
  };
}

/**
 * Plan one atomic edit batch and compose repeated writes to the same logical
 * target or root instance. No partial plan escapes when any intent is rejected.
 */
export function planEditIntents(
  context: EditIntentPlanningContext,
  intents: readonly EditIntent[],
  // A source reader may already have resolved this target in the same synchronous graph view.
  resolvedTarget?: ResolvedSceneTarget,
): PlanEditIntentsResult {
  const provisional: PlannedEditIntent[] = [];
  const effectiveByTarget = new Map<string, BaseNode>();
  const projectionByInstance = new Map<
    string,
    NonNullable<ResolveSceneTargetInput['projection']>
  >();
  const addressedBindings = new Set(
    intents.flatMap((intent) =>
      intent.kind === 'set-binding-source' || intent.kind === 'clear-binding'
        ? [bindingAddressKey(intent.target, bindingTargetKey(intent.binding))]
        : [],
    ),
  );
  const pending = [...intents];
  for (let index = 0; index < pending.length; index++) {
    const intent = pending[index]!;
    const instanceId =
      intent.target.kind === 'instance-layer'
        ? intent.target.instanceId
        : intent.target.nodeId;
    const projection = projectionByInstance.get(instanceId);
    const resolved =
      !projection && resolvedTarget?.target === intent.target
        ? resolvedTarget
        : resolveSceneTarget({
            pageId: context.pageId,
            graph: context.graph,
            components: context.components,
            target: intent.target,
            ...(projection === undefined ? {} : { projection }),
          });
    if (resolved === undefined) {
      return {
        ok: false,
        intent,
        decision: { enabled: false, reason: 'unsupported' },
      };
    }
    const key = sceneTargetKey(intent.target);
    const effectiveNode = effectiveByTarget.get(key) ?? resolved.node;
    const nextIntent = pending[index + 1];
    let retainInheritedCollection = false;
    if (
      intent.kind === 'set-property' &&
      intent.property.kind === 'collection-item-field' &&
      resolved.rootInstance !== undefined &&
      effectiveNode.components[intent.property.component] === undefined &&
      (nextIntent?.kind === 'set-binding-source' ||
        nextIntent?.kind === 'clear-binding') &&
      sceneTargetKey(nextIntent.target) === key &&
      propertyTargetKey(bindingTargetToPropertyTarget(nextIntent.binding)) ===
        propertyTargetKey(intent.property)
    ) {
      const collectionSource = inheritedCollectionOwner(
        context,
        resolved,
        effectiveNode,
        intent.property.component,
      );
      retainInheritedCollection =
        canonicalJsonStringify(
          collectionSource?.components.valueSources?.sources[
            bindingTargetKey(nextIntent.binding)
          ] ?? null,
        ) !==
        canonicalJsonStringify(
          nextIntent.kind === 'clear-binding' ? null : nextIntent.source,
        );
    }
    const result = planResolvedIntent(
      context,
      intent,
      resolved,
      effectiveNode,
      retainInheritedCollection,
    );
    if (!result.ok) {
      return { ok: false, intent, decision: result.decision };
    }
    if (result.plan === null) continue;
    const before = effectiveByTarget.get(key) ?? resolved.node;
    const cleanup = [
      ...staleGradientStopBindings(intent, before, result.plan.effectiveNode),
      ...detachedEffectBindings(intent, before, result.plan.effectiveNode),
    ];
    if (cleanup.length > 0) {
      for (const binding of cleanup)
        addressedBindings.add(
          bindingAddressKey(intent.target, bindingTargetKey(binding)),
        );
      pending.splice(
        index,
        1,
        ...cleanup.map((binding): BindingEditIntent => ({
          kind: 'clear-binding',
          target: intent.target,
          binding,
        })),
        intent,
      );
      index--;
      continue;
    }
    const inheritedSources = inheritedCollectionSourceIntents(
      context,
      resolved,
      before,
      result.plan.effectiveNode,
      addressedBindings,
    );
    if (inheritedSources.length > 0) {
      for (const source of inheritedSources)
        addressedBindings.add(
          bindingAddressKey(source.target, bindingTargetKey(source.binding)),
        );
      pending.splice(index + 1, 0, ...inheritedSources);
    }
    provisional.push(result.plan);
    effectiveByTarget.set(key, result.plan.effectiveNode);
    if (result.plan.write.kind === 'instance-source-switch') {
      const previous =
        projectionByInstance.get(result.plan.write.rootInstanceId) ?? {};
      projectionByInstance.set(result.plan.write.rootInstanceId, {
        ...(result.plan.write.rootComponentSetId === undefined
          ? previous.rootComponentSetId === undefined
            ? {}
            : { rootComponentSetId: previous.rootComponentSetId }
          : { rootComponentSetId: result.plan.write.rootComponentSetId }),
        ...(result.plan.write.rootVariantId === undefined
          ? previous.rootVariantId === undefined
            ? {}
            : { rootVariantId: previous.rootVariantId }
          : { rootVariantId: result.plan.write.rootVariantId }),
        overrides: result.plan.write.overrides,
      });
    } else if (result.plan.write.kind === 'instance-property-override') {
      const previous =
        projectionByInstance.get(result.plan.write.instanceId) ?? {};
      projectionByInstance.set(result.plan.write.instanceId, {
        ...(previous.rootComponentSetId === undefined
          ? {}
          : { rootComponentSetId: previous.rootComponentSetId }),
        ...(previous.rootVariantId === undefined
          ? {}
          : { rootVariantId: previous.rootVariantId }),
        overrides: result.plan.write.properties,
      });
    }
  }

  return { ok: true, plans: provisional };
}

/** Full paint edits detach only stops whose colors changed or disappeared. */
function staleGradientStopBindings(
  intent: EditIntent,
  before: BaseNode,
  after: BaseNode,
): BindingTarget[] {
  const fullPaintWrite =
    intent.kind === 'set-property'
      ? intent.property.kind === 'collection-item-field' &&
        intent.property.field === 'paint' &&
        !('stopId' in intent.property)
      : (intent.kind === 'update-collection-item' ||
          intent.kind === 'remove-collection-item' ||
          intent.kind === 'replace-collection') &&
        (intent.collection === 'fills' || intent.collection === 'strokes');
  if (!fullPaintWrite) return [];
  const readStop = (
    node: BaseNode,
    binding: Extract<BindingTarget, { kind: 'fill' | 'stroke' }>,
  ) => {
    const items =
      binding.kind === 'fill'
        ? node.components.fills?.fills
        : node.components.strokes?.strokes;
    const key = binding.kind === 'fill' ? binding.fillKey : binding.strokeKey;
    const paint: Paint | undefined = items?.find(
      (item) => item.referenceId === key,
    )?.paint;
    return paint &&
      paint.type !== 'solid' &&
      paint.type !== 'image' &&
      paint.type !== 'program'
      ? paint.stops.find((stop) => stop.id === binding.stopId)?.color
      : undefined;
  };
  const stale: BindingTarget[] = [];
  for (const key of Object.keys(
    before.components.valueSources?.sources ?? {},
  )) {
    let binding;
    try {
      binding = parseBindingTargetKey(key);
    } catch {
      continue;
    }
    if (
      (binding.kind === 'fill' || binding.kind === 'stroke') &&
      binding.stopId !== undefined &&
      canonicalJsonStringify(readStop(before, binding) ?? null) !==
        canonicalJsonStringify(readStop(after, binding) ?? null)
    )
      stale.push(binding);
  }
  return stale;
}

/** Manual edits detach changed fields; a kind edit detaches the item style. */
function detachedEffectBindings(
  intent: EditIntent,
  before: BaseNode,
  after: BaseNode,
): BindingTarget[] {
  if (
    intent.kind !== 'update-collection-item' ||
    intent.collection !== 'effects'
  )
    return [];
  const effects = before.components.effects?.effects ?? [];
  const previous =
    effects[
      collectionItemIndexByIdentity(effects, intent.itemId, intent.itemIndex)
    ];
  const next = after.components.effects?.effects.find(
    (effect) => effect.referenceId === (previous?.referenceId ?? intent.itemId),
  );
  // A program effect has no built-in fields, so it has no built-in bindings.
  if (!previous || !next || isProgramEffect(previous) || isProgramEffect(next))
    return [];
  const kindChanged = previous.type !== next.type;
  const read = (
    effect: BuiltinEffect,
    field: Extract<BindingTarget, { kind: 'effect' }>['field'],
  ): unknown =>
    field === 'offsetX'
      ? effect.offset?.x
      : field === 'offsetY'
        ? effect.offset?.y
        : effect[field];
  const stale: BindingTarget[] = [];
  for (const [key, source] of Object.entries(
    before.components.valueSources?.sources ?? {},
  )) {
    let binding: BindingTarget;
    try {
      binding = parseBindingTargetKey(key);
    } catch {
      continue;
    }
    if (
      binding.kind !== 'effect' ||
      binding.effectKey !== (previous.referenceId ?? intent.itemId)
    )
      continue;
    const fieldChanged =
      canonicalJsonStringify(read(previous, binding.field) ?? null) !==
      canonicalJsonStringify(read(next, binding.field) ?? null);
    if ((kindChanged && source.subField !== undefined) || fieldChanged)
      stale.push(binding);
  }
  return stale;
}
