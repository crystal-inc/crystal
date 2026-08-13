import type { BaseNode } from '../nodes/types';
import { TRANSFORM_HEIGHT, TRANSFORM_WIDTH } from './keys';
import type {
  ComponentLayerPath,
  InstancePropertyOverride,
} from './componentIdentity';
import { listInstancePropertyOverridesAtPath } from './instanceOverrideStorage';

const SIZE_SOURCE_KEYS = [TRANSFORM_WIDTH, TRANSFORM_HEIGHT] as const;

function ownsConcreteSizeSource(node: BaseNode): boolean {
  const sources = node.components.valueSources?.sources;
  return (
    sources !== undefined &&
    SIZE_SOURCE_KEYS.some((key) => sources[key] !== undefined)
  );
}

function isSizeProperty(override: InstancePropertyOverride): boolean {
  return (
    override.property.kind === 'component-field' &&
    override.property.component === 'transform' &&
    override.property.path.length === 1 &&
    (override.property.path[0] === 'width' ||
      override.property.path[0] === 'height')
  );
}

export function instanceOwnsSize(
  node: BaseNode,
  overrides: readonly InstancePropertyOverride[],
  layerPath: ComponentLayerPath,
): boolean {
  return (
    ownsConcreteSizeSource(node) ||
    listInstancePropertyOverridesAtPath(overrides, layerPath, 'direct').some(
      isSizeProperty,
    )
  );
}

/**
 * The size a variant switch should give an instance, or `null` to leave its box
 * exactly as it is.
 *
 * Variants of one component can be drawn at different sizes, and nothing
 * propagates a component's size to its instances — so an instance's box is
 * otherwise indistinguishable from one the user chose. A switch is the one
 * moment where both variants are in hand and the question has an answer: an
 * instance still exactly the size the variant it is LEAVING says was never
 * resized, so it adopts the incoming variant's size. Leaving the old box behind
 * would both misdraw the instance and make it report a `size` override the user
 * never made.
 *
 * A RESIZED instance keeps its own size. That one IS the user's answer, and a
 * switch must not discard it.
 *
 * Asked only by Engine's semantic instance-source switch planner. Manual pickers,
 * per-axis controls, nested instances, previews, and committed writes therefore
 * cannot disagree about size ownership.
 */
export function variantSizeToAdopt(
  instance: BaseNode,
  outgoing: BaseNode,
  incoming: BaseNode,
  overrides: readonly InstancePropertyOverride[],
  layerPath: ComponentLayerPath,
): { width: number; height: number } | null {
  if (instanceOwnsSize(instance, overrides, layerPath)) return null;
  const own = instance.components.transform;
  const theirs = outgoing.components.transform;
  if (own.width !== theirs.width || own.height !== theirs.height) return null;

  const { width, height } = incoming.components.transform;
  return { width, height };
}
