import { canonicalJsonStringify } from '@repo/shared';
import {
  componentLayerPathsEqual,
  getInstancePropertyOverride,
  instanceOwnsSize,
  isComponentLayerPathPrefix,
  materializeInstancePropertyOverrides,
  resolveInstanceLayer,
  setInstancePropertyOverride,
  variantSizeToAdopt,
  type ComponentIndexReader,
  type ComponentLayerPath,
  type InstancePropertyOverride,
  type ResolvedSceneTarget,
  type SceneGraphLike,
} from '../scene';
import {
  componentFieldTarget,
  resolveEditDecision,
} from '../nodes/propertySchema/accessors';
import type { EditDecision } from '../nodes/propertySchema/types';
import type { BaseNode } from '../nodes/types';
import { hasComponent } from '../nodes/guards';
import { componentSourceWouldCreateCycle } from '../nodes/typeConfig/wouldCreateComponentCycle';
import { componentSetsAround } from './componentSetsAround';
import type { SwitchComponentIntent, SwitchVariantIntent } from './editIntents';

const INSTANCE_COMPONENT_SET_PROPERTY = componentFieldTarget('instance', [
  'componentSetId',
]);

const INSTANCE_VARIANT_PROPERTY = componentFieldTarget('instance', [
  'variantId',
]);

const INSTANCE_WIDTH_PROPERTY = componentFieldTarget('transform', ['width']);

const INSTANCE_HEIGHT_PROPERTY = componentFieldTarget('transform', ['height']);

export interface PlannedInstanceSourceSwitchWrite {
  readonly kind: 'instance-source-switch';
  readonly rootInstanceId: string;
  readonly targetLayerPath: ComponentLayerPath;
  /** Present only when replacing the concrete root instance's component set. */
  readonly rootComponentSetId?: string;
  /** Present only when switching the concrete root instance. */
  readonly rootVariantId?: string;
  /** Present only when an untouched concrete root adopts its new natural size. */
  readonly rootSize?: { readonly width: number; readonly height: number };
  /** Complete normalized state after path filtering and nested switch writes. */
  readonly overrides: readonly InstancePropertyOverride[];
}

/** Backward-compatible type name for the variant-only semantic write. */
export type PlannedVariantSwitchWrite = PlannedInstanceSourceSwitchWrite;

type InstanceSourceSwitchIntent = SwitchVariantIntent | SwitchComponentIntent;

export type PlanInstanceSourceSwitchResult =
  | {
      readonly ok: true;
      readonly decision: { readonly enabled: true };
      readonly plan: {
        readonly intent: InstanceSourceSwitchIntent;
        readonly property:
          | typeof INSTANCE_COMPONENT_SET_PROPERTY
          | typeof INSTANCE_VARIANT_PROPERTY;
        readonly effectiveNode: BaseNode;
        readonly write: PlannedInstanceSourceSwitchWrite;
      } | null;
    }
  | {
      readonly ok: false;
      readonly decision: Extract<EditDecision, { readonly enabled: false }>;
    };

export interface PlanInstanceSourceSwitchInput {
  readonly pageId: string;
  readonly graph: SceneGraphLike;
  readonly components: ComponentIndexReader;
  readonly readOnly?: boolean;
  readonly intent: InstanceSourceSwitchIntent;
  readonly resolved: ResolvedSceneTarget;
  readonly effectiveNode: BaseNode;
}

export type PlanVariantSwitchInput = Omit<
  PlanInstanceSourceSwitchInput,
  'intent'
> & { readonly intent: SwitchVariantIntent };

export type PlanVariantSwitchResult = PlanInstanceSourceSwitchResult;

function unsupported(): PlanInstanceSourceSwitchResult {
  return {
    ok: false,
    decision: { enabled: false, reason: 'unsupported' },
  };
}

function withVariantOverride(
  overrides: readonly InstancePropertyOverride[],
  layerPath: ComponentLayerPath,
  variantId: string,
): readonly InstancePropertyOverride[] {
  return setInstancePropertyOverride(overrides, {
    layerPath,
    property: INSTANCE_VARIANT_PROPERTY,
    value: { kind: 'value', value: variantId },
  });
}

function withComponentSourceOverrides(
  overrides: readonly InstancePropertyOverride[],
  layerPath: ComponentLayerPath,
  componentSetId: string,
  variantId: string,
): readonly InstancePropertyOverride[] {
  return withVariantOverride(
    setInstancePropertyOverride(overrides, {
      layerPath,
      property: INSTANCE_COMPONENT_SET_PROPERTY,
      value: { kind: 'value', value: componentSetId },
    }),
    layerPath,
    variantId,
  );
}

function withCompleteOwnedSize(
  overrides: readonly InstancePropertyOverride[],
  layerPath: ComponentLayerPath,
  size: { readonly width: number; readonly height: number },
): readonly InstancePropertyOverride[] {
  let complete = overrides;
  if (
    getInstancePropertyOverride(
      complete,
      layerPath,
      INSTANCE_WIDTH_PROPERTY,
    ) === undefined
  ) {
    complete = setInstancePropertyOverride(complete, {
      layerPath,
      property: INSTANCE_WIDTH_PROPERTY,
      value: { kind: 'value', value: size.width },
    });
  }
  if (
    getInstancePropertyOverride(
      complete,
      layerPath,
      INSTANCE_HEIGHT_PROPERTY,
    ) === undefined
  ) {
    complete = setInstancePropertyOverride(complete, {
      layerPath,
      property: INSTANCE_HEIGHT_PROPERTY,
      value: { kind: 'value', value: size.height },
    });
  }
  return complete;
}

function filterOverridesForProjectedTree(
  input: PlanInstanceSourceSwitchInput,
  rootInstanceId: string,
  targetLayerPath: ComponentLayerPath,
  rootComponentSetId: string | undefined,
  rootVariantId: string | undefined,
  projected: readonly InstancePropertyOverride[],
): readonly InstancePropertyOverride[] {
  const pathExists = new Map<string, boolean>();
  return projected.filter((override) => {
    if (!isComponentLayerPathPrefix(targetLayerPath, override.layerPath)) {
      return true;
    }
    if (componentLayerPathsEqual(targetLayerPath, override.layerPath)) {
      return true;
    }
    const key = JSON.stringify(override.layerPath);
    const cached = pathExists.get(key);
    if (cached !== undefined) return cached;
    const exists =
      resolveInstanceLayer({
        pageId: input.pageId,
        graph: input.graph,
        components: input.components,
        instanceId: rootInstanceId,
        layerPath: override.layerPath,
        projection: {
          ...(rootComponentSetId === undefined ? {} : { rootComponentSetId }),
          ...(rootVariantId === undefined ? {} : { rootVariantId }),
          overrides: projected,
        },
      }) !== undefined;
    pathExists.set(key, exists);
    return exists;
  });
}

/** Plan the complete canonical state transition for one root or nested source switch. */
export function planInstanceSourceSwitch(
  input: PlanInstanceSourceSwitchInput,
): PlanInstanceSourceSwitchResult {
  const target = input.effectiveNode;
  const targetInstance = target.components.instance;
  const rootInstance = input.resolved.rootInstance;
  if (
    targetInstance === undefined ||
    rootInstance?.components.instance === undefined
  ) {
    return unsupported();
  }
  const currentSource = input.components.resolveComponentSet({
    pageId: input.pageId,
    nodeId: targetInstance.componentSetId,
  });
  if (currentSource === undefined) return unsupported();
  const incomingAddress =
    input.intent.kind === 'switch-component'
      ? input.intent.source
      : {
          pageId: currentSource.address.pageId,
          componentSetId: currentSource.address.nodeId,
          variantId: input.intent.variantId,
        };
  if (
    targetInstance.componentSetId === incomingAddress.componentSetId &&
    targetInstance.variantId === incomingAddress.variantId
  ) {
    return { ok: true, decision: { enabled: true }, plan: null };
  }

  const property =
    input.intent.kind === 'switch-component'
      ? INSTANCE_COMPONENT_SET_PROPERTY
      : INSTANCE_VARIANT_PROPERTY;
  const decision = resolveEditDecision({
    property,
    targets: [
      {
        target: input.intent.target,
        node: target,
        ...(input.readOnly === undefined ? {} : { readOnly: input.readOnly }),
      },
    ],
  });
  if (!decision.enabled) return { ok: false, decision };

  const incomingSet = input.components.getComponentSet({
    pageId: incomingAddress.pageId,
    nodeId: incomingAddress.componentSetId,
  });
  if (incomingSet === undefined || !hasComponent(incomingSet, 'componentSet')) {
    return unsupported();
  }
  if (
    input.intent.kind === 'switch-component' &&
    componentSourceWouldCreateCycle({
      enclosing: componentSetsAround({
        pageId: input.pageId,
        graph: input.graph,
        components: input.components,
        resolved: input.resolved,
        of: 'itself',
      }),
      source: {
        pageId: incomingAddress.pageId,
        nodeId: incomingAddress.componentSetId,
      },
      resolveComponentSet: (reference) =>
        input.components.resolveComponentSet(reference),
    })
  )
    return unsupported();
  const outgoing = input.components.getVariant({
    pageId: currentSource.address.pageId,
    componentSetId: currentSource.address.nodeId,
    variantId: targetInstance.variantId,
  });
  const incoming = input.components.getVariant({
    pageId: incomingAddress.pageId,
    componentSetId: incomingAddress.componentSetId,
    variantId: incomingAddress.variantId,
  });
  if (outgoing === undefined || incoming === undefined) return unsupported();

  const layerPath = input.resolved.layerPath;
  const original = rootInstance.components.instanceOverrides?.properties ?? [];
  const adoptedSize = variantSizeToAdopt(
    target,
    outgoing,
    incoming,
    original,
    layerPath,
  );
  const ownsSize = instanceOwnsSize(target, original, layerPath);
  const switchesRoot = layerPath.length === 0;
  let projected = switchesRoot
    ? original
    : input.intent.kind === 'switch-component'
      ? withComponentSourceOverrides(
          original,
          layerPath,
          incomingAddress.componentSetId,
          incomingAddress.variantId,
        )
      : withVariantOverride(original, layerPath, incomingAddress.variantId);
  if (ownsSize) {
    projected = withCompleteOwnedSize(
      projected,
      layerPath,
      target.components.transform,
    );
  }
  const rootComponentSetId =
    switchesRoot &&
    targetInstance.componentSetId !== incomingAddress.componentSetId
      ? incomingAddress.componentSetId
      : undefined;
  const rootVariantId = switchesRoot ? incomingAddress.variantId : undefined;
  const projectedRootComponentSetId =
    rootComponentSetId ?? rootInstance.components.instance.componentSetId;
  const projectedRootVariantId =
    rootVariantId ?? rootInstance.components.instance.variantId;
  const overrides = filterOverridesForProjectedTree(
    input,
    rootInstance.id,
    layerPath,
    projectedRootComponentSetId,
    projectedRootVariantId,
    projected,
  );

  let effectiveNode: BaseNode;
  if (switchesRoot) {
    const transform =
      adoptedSize === null
        ? rootInstance.components.transform
        : { ...rootInstance.components.transform, ...adoptedSize };
    const switched: BaseNode = {
      ...target,
      components: {
        ...target.components,
        instance: {
          ...target.components.instance!,
          componentSetId: incomingAddress.componentSetId,
          variantId: incomingAddress.variantId,
        },
        transform,
        instanceOverrides: { properties: overrides },
      },
    };
    effectiveNode = materializeInstancePropertyOverrides(
      switched,
      [],
      overrides,
    );
  } else {
    const resolved = resolveInstanceLayer({
      pageId: input.pageId,
      graph: input.graph,
      components: input.components,
      instanceId: rootInstance.id,
      layerPath,
      projection: {
        rootComponentSetId: projectedRootComponentSetId,
        rootVariantId: projectedRootVariantId,
        overrides,
      },
    });
    if (resolved === undefined) return unsupported();
    effectiveNode = resolved.node;
  }

  const write: PlannedInstanceSourceSwitchWrite = {
    kind: 'instance-source-switch',
    rootInstanceId: rootInstance.id,
    targetLayerPath: layerPath,
    ...(rootComponentSetId === undefined ? {} : { rootComponentSetId }),
    ...(rootVariantId === undefined ? {} : { rootVariantId }),
    ...(switchesRoot && adoptedSize !== null ? { rootSize: adoptedSize } : {}),
    overrides,
  };

  if (
    rootVariantId === undefined &&
    canonicalJsonStringify(original) === canonicalJsonStringify(overrides)
  ) {
    return { ok: true, decision, plan: null };
  }
  return {
    ok: true,
    decision,
    plan: {
      intent: input.intent,
      property,
      effectiveNode,
      write,
    },
  };
}

/** Specialized variant-only entry point kept as the narrow public API. */
export function planVariantSwitch(
  input: PlanVariantSwitchInput,
): PlanVariantSwitchResult {
  return planInstanceSourceSwitch(input);
}
