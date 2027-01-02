/**
 * What the native painter draws for one instance, read from a decoded pool by
 * the rule of `OrderedOverridePhase` (render-core `render/paint/mod.rs`): the
 * source layer, the record its own instance keeps, then the records of the
 * instances around it from the nearest out. The painter itself is held to the
 * same answers by `nested_instances_paint_where_the_instance_tree_shows_them`.
 */
import {
  INSTANCE_OVERRIDE_CORE_FLAGS,
  SECTION_BITS,
} from '../../../src/render-core/generated/deltaLayoutV2';
import type {
  DecodedComponentPropV2,
  DecodedInstanceOverridesV2,
  DecodedPoolV2,
  DecodedShapeV2,
} from './_deltaDecodeV2';

type DecodedRecord = DecodedInstanceOverridesV2['records'][number];

interface Lens {
  readonly instance: DecodedShapeV2;
  readonly parent: Lens | null;
  /** Instances between the page and this one, outermost first. */
  readonly scope: readonly number[];
  readonly values: readonly DecodedComponentPropV2[];
  readonly variantId: number;
}

export interface PaintedLayer extends DecodedShapeV2 {
  /** Physical ids from the instance down, variants included. */
  readonly place: readonly number[];
}

const sameScope = (a: readonly number[], b: readonly number[]) =>
  a.length === b.length && a.every((id, index) => id === b[index]);

/** The records naming `id` as seen from `lens`, nearest instance first. */
function recordsOf(lens: Lens | null, scope: readonly number[], id: number) {
  const found: DecodedRecord[] = [];
  for (let at = lens; at !== null; at = at.parent) {
    const below = scope.slice(at.scope.length);
    const record = at.instance.instanceOverrides?.records.find(
      (candidate) =>
        candidate.sourceId === id && sameScope(candidate.scope, below),
    );
    if (record) found.push(record);
  }
  return found;
}

function applyBody(shape: DecodedShapeV2, record: DecodedRecord): void {
  const { coreMask, sectionMask } = record;
  const flags = INSTANCE_OVERRIDE_CORE_FLAGS;
  if (coreMask & flags.CLIP_CONTENT) shape.clipContent = record.clipContent;
  if (coreMask & flags.CORNER_RADIUS) shape.cornerRadius = record.cornerRadius;
  if (coreMask & flags.CORNER_SMOOTHING)
    shape.cornerSmoothing = record.cornerSmoothing;
  if (sectionMask & SECTION_BITS.fills) shape.fills = record.fills ?? [];
  if (sectionMask & SECTION_BITS.strokes) shape.strokes = record.strokes ?? [];
  if (sectionMask & SECTION_BITS.effects) shape.effects = record.effects ?? [];
}

function applyRecord(shape: DecodedShapeV2, record: DecodedRecord): void {
  const { coreMask, sectionMask } = record;
  const flags = INSTANCE_OVERRIDE_CORE_FLAGS;
  applyBody(shape, record);
  if (coreMask & flags.OPACITY) shape.opacity = record.opacity;
  if (sectionMask & SECTION_BITS.componentProps) {
    const unbound = shape.componentPropRefs?.[0] === null;
    shape.componentPropRefs = [...(record.componentPropRefs ?? [])];
    if (unbound) shape.componentPropRefs[0] = null;
    shape.componentProps = record.componentProps ?? [];
  }
  if (coreMask & flags.VISIBLE) {
    shape.visible = record.visible;
    if (shape.componentPropRefs) {
      shape.componentPropRefs = [...shape.componentPropRefs];
      shape.componentPropRefs[0] = null;
    }
  }
  if (coreMask & flags.BLEND_MODE) shape.blendMode = record.blendMode;
  if (coreMask & flags.INSTANCE_VARIANT)
    shape.instanceVariant = record.instanceVariant;
  if (coreMask & flags.WIDTH) shape.w = record.width;
  if (coreMask & flags.HEIGHT) shape.h = record.height;
  if (coreMask & flags.X) shape.x = record.x;
  if (coreMask & flags.Y) shape.y = record.y;
  if (sectionMask & SECTION_BITS.image) shape.image = record.image ?? null;
  if (sectionMask & SECTION_BITS.points) shape.points = record.points ?? null;
  if (sectionMask & SECTION_BITS.path) shape.path = record.path ?? null;
  if (sectionMask & SECTION_BITS.radial) shape.radial = record.radial ?? null;
  if (sectionMask & SECTION_BITS.text) shape.text = record.text ?? null;
}

const valueOf = (lens: Lens | null, definition: number | null | undefined) =>
  definition == null
    ? undefined
    : lens?.values.find(({ defId }) => defId === definition)?.value;

/** Every layer the painter meets below `instanceId`, hidden ones included,
 * each carrying whether it is drawn in `visible`. */
export function paintedOccurrence(
  pool: DecodedPoolV2,
  instanceId: number,
): PaintedLayer[] {
  const painted: PaintedLayer[] = [];
  const visit = (
    id: number,
    lens: Lens | null,
    above: readonly number[],
    parentVisible: boolean,
  ): void => {
    const source = pool.get(id);
    if (!source) return;
    const scope = lens === null ? [] : [...lens.scope, lens.instance.id];
    const shape: DecodedShapeV2 = { ...source };
    const isVariantRoot = lens?.variantId === id;
    if (isVariantRoot) {
      if (lens.instance.fills.length) shape.fills = lens.instance.fills;
      if (lens.instance.strokes.length) shape.strokes = lens.instance.strokes;
      if (lens.instance.effects.length) shape.effects = lens.instance.effects;
    }
    // A scope names the instances below the record's owner.
    const records = recordsOf(lens, scope.slice(1), id);
    for (const record of records) applyRecord(shape, record);
    if (isVariantRoot && lens.parent !== null)
      for (const record of recordsOf(
        lens.parent,
        scope.slice(1, -1),
        lens.instance.id,
      ))
        applyBody(shape, record);
    const bound = valueOf(lens, shape.componentPropRefs?.[0]);
    if (bound !== undefined && 'bool' in bound) shape.visible = bound.bool;
    const visible = parentVisible && shape.visible;
    if (!records.some((record) => record.sectionMask & SECTION_BITS.text)) {
      const text = valueOf(lens, shape.componentPropRefs?.[1]);
      if (text !== undefined && 'text' in text && shape.text)
        shape.text = {
          ...shape.text,
          paragraphs: [
            {
              ...shape.text.paragraphs[0]!,
              spans: [
                { ...shape.text.paragraphs[0]!.spans[0]!, text: text.text },
              ],
            },
          ],
        };
    }
    const place = [...above, id];
    painted.push({ ...shape, visible, place });
    if (source.kind === 'instance') {
      const swapped = valueOf(lens, source.componentPropRefs?.[2]);
      const variantId =
        (swapped !== undefined && 'ref' in swapped && swapped.ref) ||
        shape.instanceVariant;
      if (variantId)
        visit(
          variantId,
          {
            instance: source,
            parent: lens,
            scope,
            values:
              [...records]
                .reverse()
                .find(
                  ({ sectionMask }) =>
                    sectionMask & SECTION_BITS.componentProps,
                )?.componentProps ??
              source.componentProps ??
              [],
            variantId,
          },
          place,
          visible,
        );
    }
    for (const child of pool.childrenOf(id)) visit(child, lens, place, visible);
  };
  visit(instanceId, null, [], true);
  return painted;
}

export const paintedText = ({ text }: DecodedShapeV2) =>
  text?.paragraphs
    .map(({ spans }) => spans.map(({ text: run }) => run).join(''))
    .join('\n');
