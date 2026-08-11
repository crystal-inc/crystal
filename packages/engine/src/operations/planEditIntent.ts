import {
  getPropertyDefinition,
  materializePropertyOverrideOnNode,
  resolveEditDecision,
  serializePropertyOverrideValue,
} from '../nodes/propertySchema/accessors';
import type {
  EditDecision,
  PropertyTarget,
} from '../nodes/propertySchema/types';
import type { BaseNode } from '../nodes/types';
import type {
  InstancePropertyOverride,
  SerializedPropertyValue,
} from '../scene/componentIdentity';
import { setInstancePropertyOverride } from '../scene/instanceOverrideStorage';
import {
  resolveSceneTarget,
  type ResolveSceneTargetInput,
} from '../scene/resolveSceneTarget';
import type { EditIntent } from './editIntents';
import { sceneTargetKey } from '../scene/targets';

export interface EditIntentPlanningContext
  extends Omit<ResolveSceneTargetInput, 'target'> {
  readonly readOnly?: boolean;
}

export type PlannedPropertyWrite =
  | {
      readonly kind: 'node-property';
      readonly nodeId: string;
      readonly property: PropertyTarget;
      readonly value: SerializedPropertyValue;
    }
  | {
      readonly kind: 'instance-property-override';
      readonly instanceId: string;
      readonly override: InstancePropertyOverride;
      readonly properties: readonly InstancePropertyOverride[];
    };

export interface PlannedSetPropertyIntent {
  readonly kind: 'set-property';
  readonly intent: EditIntent;
  readonly effectiveNode: BaseNode;
  readonly write: PlannedPropertyWrite;
}

export type PlanEditIntentResult =
  | {
      readonly ok: true;
      readonly decision: { readonly enabled: true };
      readonly plan: PlannedSetPropertyIntent;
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
      readonly plans: readonly PlannedSetPropertyIntent[];
    }
  | {
      readonly ok: false;
      readonly intent: EditIntent;
      readonly decision: Extract<EditDecision, { readonly enabled: false }>;
    };

/**
 * Resolve policy and turn one semantic intent into its canonical pure write.
 * Preview and commit consume this same plan; neither layer is allowed to infer
 * eligibility or reinterpret a component patch on its own.
 */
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
  if (resolved === undefined) {
    return {
      ok: false,
      decision: { enabled: false, reason: 'unsupported' },
    };
  }

  const definition = getPropertyDefinition(intent.property);
  if (
    definition.kind !== 'property' &&
    definition.kind !== 'dynamic-record'
  ) {
    return {
      ok: false,
      decision: { enabled: false, reason: 'unsupported' },
    };
  }

  const decision = resolveEditDecision({
    property: intent.property,
    targets: [
      {
        target: intent.target,
        node: resolved.node,
        ...(context.readOnly === undefined
          ? {}
          : { readOnly: context.readOnly }),
      },
    ],
  });
  if (!decision.enabled) return { ok: false, decision };

  const value = serializePropertyOverrideValue(
    intent.property,
    intent.value as never,
  ) as SerializedPropertyValue;
  const effectiveNode = materializePropertyOverrideOnNode(
    resolved.node,
    intent.property,
    value,
  );

  if (intent.target.kind === 'node') {
    return {
      ok: true,
      decision,
      plan: {
        kind: 'set-property',
        intent,
        effectiveNode,
        write: {
          kind: 'node-property',
          nodeId: intent.target.nodeId,
          property: intent.property,
          value,
        },
      },
    };
  }

  const rootInstance = resolved.rootInstance;
  if (rootInstance === undefined) {
    return {
      ok: false,
      decision: { enabled: false, reason: 'unsupported' },
    };
  }
  const override = {
    layerPath: intent.target.layerPath,
    property: intent.property,
    value,
  } as InstancePropertyOverride;
  const properties = setInstancePropertyOverride(
    rootInstance.components.instanceOverrides?.properties ?? [],
    override,
  );

  return {
    ok: true,
    decision,
    plan: {
      kind: 'set-property',
      intent,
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

/**
 * Plan one atomic edit batch and compose repeated writes to the same logical
 * target or root instance. No partial plan escapes when any intent is rejected.
 */
export function planEditIntents(
  context: EditIntentPlanningContext,
  intents: readonly EditIntent[],
): PlanEditIntentsResult {
  const provisional: PlannedSetPropertyIntent[] = [];
  for (const intent of intents) {
    const result = planEditIntent(context, intent);
    if (!result.ok) {
      return { ok: false, intent, decision: result.decision };
    }
    provisional.push(result.plan);
  }

  const effectiveByTarget = new Map<string, BaseNode>();
  const propertiesByInstance = new Map<
    string,
    readonly InstancePropertyOverride[]
  >();
  const plans = provisional.map((plan): PlannedSetPropertyIntent => {
    const key = sceneTargetKey(plan.intent.target);
    const previousEffective = effectiveByTarget.get(key);
    const serialized =
      plan.write.kind === 'node-property'
        ? plan.write.value
        : plan.write.override.value;
    const effectiveNode =
      previousEffective === undefined
        ? plan.effectiveNode
        : materializePropertyOverrideOnNode(
            previousEffective,
            plan.intent.property,
            serialized,
          );
    effectiveByTarget.set(key, effectiveNode);

    if (plan.write.kind === 'node-property') {
      return { ...plan, effectiveNode };
    }
    const previousProperties = propertiesByInstance.get(
      plan.write.instanceId,
    );
    const properties =
      previousProperties === undefined
        ? plan.write.properties
        : setInstancePropertyOverride(
            previousProperties,
            plan.write.override,
          );
    propertiesByInstance.set(plan.write.instanceId, properties);
    return {
      ...plan,
      effectiveNode,
      write: { ...plan.write, properties },
    };
  });

  return { ok: true, plans };
}
