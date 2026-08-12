import { canonicalJsonStringify } from '@repo/shared';
import {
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
import type { SwitchVariantIntent } from './editIntents';

const INSTANCE_VARIANT_PROPERTY = componentFieldTarget('instance', [
  'variantId',
]);

const INSTANCE_WIDTH_PROPERTY = componentFieldTarget('transform', ['width']);

const INSTANCE_HEIGHT_PROPERTY = componentFieldTarget('transform', ['height']);

export interface PlannedVariantSwitchWrite {
  readonly kind: 'variant-switch';
  readonly rootInstanceId: string;
  readonly targetLayerPath: ComponentLayerPath;
  /** Present only when switching the concrete root instance. */
  readonly rootVariantId?: string;
  /** Present only when an untouched concrete root adopts its new natural size. */
  readonly rootSize?: { readonly width: number; readonly height: number };
  /** Complete normalized state after path filtering and nested switch writes. */
  readonly overrides: readonly InstancePropertyOverride[];
}

export type PlanVariantSwitchResult =
  | {
      readonly ok: true;
      readonly decision: { readonly enabled: true };
      readonly plan: {
        readonly intent: SwitchVariantIntent;
        readonly property: typeof INSTANCE_VARIANT_PROPERTY;
        readonly effectiveNode: BaseNode;
        readonly write: PlannedVariantSwitchWrite;
      } | null;
    }
  | {
      readonly ok: false;
      readonly decision: Extract<EditDecision, { readonly enabled: false }>;
    };

export interface PlanVariantSwitchInput {
  readonly pageId: string;
  readonly graph: SceneGraphLike;
  readonly components: ComponentIndexReader;
  readonly readOnly?: boolean;
  readonly intent: SwitchVariantIntent;
  readonly resolved: ResolvedSceneTarget;
}

function unsupported(): PlanVariantSwitchResult {
  return {
    ok: false,
    decision: { enabled: false, reason: 'unsupported' },
  };
}

function samePath(
  left: ComponentLayerPath,
  right: ComponentLayerPath,
): boolean {
  return (
    left.length === right.length &&
    left.every((segment, index) => segment === right[index])
  );
}

function isPathPrefix(
  prefix: ComponentLayerPath,
  path: ComponentLayerPath,
): boolean {
  return (
    prefix.length <= path.length &&
    prefix.every((segment, index) => segment === path[index])
  );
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

function withSizeOverrides(
  overrides: readonly InstancePropertyOverride[],
  layerPath: ComponentLayerPath,
  size: { readonly width: number; readonly height: number },
): readonly InstancePropertyOverride[] {
  return setInstancePropertyOverride(
    setInstancePropertyOverride(overrides, {
      layerPath,
      property: INSTANCE_WIDTH_PROPERTY,
      value: { kind: 'value', value: size.width },
    }),
    {
      layerPath,
      property: INSTANCE_HEIGHT_PROPERTY,
      value: { kind: 'value', value: size.height },
    },
  );
}

function filterOverridesForProjectedTree(
  input: PlanVariantSwitchInput,
  rootInstanceId: string,
  targetLayerPath: ComponentLayerPath,
  rootVariantId: string | undefined,
  projected: readonly InstancePropertyOverride[],
): readonly InstancePropertyOverride[] {
  const pathExists = new Map<string, boolean>();
  return projected.filter((override) => {
    if (!isPathPrefix(targetLayerPath, override.layerPath)) return true;
    if (samePath(targetLayerPath, override.layerPath)) return true;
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
          ...(rootVariantId === undefined ? {} : { rootVariantId }),
          overrides: projected,
        },
      }) !== undefined;
    pathExists.set(key, exists);
    return exists;
  });
}

/** Plan the complete canonical state transition for one root or nested switch. */
export function planVariantSwitch(
  input: PlanVariantSwitchInput,
): PlanVariantSwitchResult {
  const target = input.resolved.node;
  const targetInstance = target.components.instance;
  const rootInstance = input.resolved.rootInstance;
  if (
    targetInstance === undefined ||
    rootInstance?.components.instance === undefined
  ) {
    return unsupported();
  }
  if (targetInstance.variantId === input.intent.variantId) {
    return { ok: true, decision: { enabled: true }, plan: null };
  }

  const decision = resolveEditDecision({
    property: INSTANCE_VARIANT_PROPERTY,
    targets: [
      {
        target: input.intent.target,
        node: target,
        ...(input.readOnly === undefined ? {} : { readOnly: input.readOnly }),
      },
    ],
  });
  if (!decision.enabled) return { ok: false, decision };

  const address = {
    pageId: input.pageId,
    componentSetId: targetInstance.componentSetId,
  };
  const outgoing = input.components.getVariant({
    ...address,
    variantId: targetInstance.variantId,
  });
  const incoming = input.components.getVariant({
    ...address,
    variantId: input.intent.variantId,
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
  const switchesRoot = layerPath.length === 0;
  let projected = switchesRoot
    ? original
    : withVariantOverride(original, layerPath, input.intent.variantId);
  if (!switchesRoot && adoptedSize !== null) {
    projected = withSizeOverrides(projected, layerPath, adoptedSize);
  }
  const rootVariantId = switchesRoot ? input.intent.variantId : undefined;
  const overrides = filterOverridesForProjectedTree(
    input,
    rootInstance.id,
    layerPath,
    rootVariantId,
    projected,
  );

  let effectiveNode: BaseNode;
  if (switchesRoot) {
    const transform =
      adoptedSize === null
        ? rootInstance.components.transform
        : { ...rootInstance.components.transform, ...adoptedSize };
    const switched: BaseNode = {
      ...rootInstance,
      components: {
        ...rootInstance.components,
        instance: {
          ...rootInstance.components.instance,
          variantId: input.intent.variantId,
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
      projection: { overrides },
    });
    if (resolved === undefined) return unsupported();
    effectiveNode = resolved.node;
  }

  const write: PlannedVariantSwitchWrite = {
    kind: 'variant-switch',
    rootInstanceId: rootInstance.id,
    targetLayerPath: layerPath,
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
      property: INSTANCE_VARIANT_PROPERTY,
      effectiveNode,
      write,
    },
  };
}
