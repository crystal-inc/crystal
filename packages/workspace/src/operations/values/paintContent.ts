import type { BaseNode } from '@repo/engine/nodes';
import { parseBindingTargetKey } from '@repo/engine/tokens';
import type { ValueSourceConsumer } from '../../indexes/ValueSourceIndex';

/** The collections a paint binding writes to. */
export const PAINT_COLLECTIONS = ['fills', 'strokes'] as const;

type PaintItem = { readonly referenceId?: string };

export function paintItems(
  node: BaseNode,
  collection: (typeof PAINT_COLLECTIONS)[number],
): readonly PaintItem[] | undefined {
  return collection === 'fills'
    ? node.components.fills?.fills
    : node.components.strokes?.strokes;
}

/**
 * Whether resolving `consumer` again reads and writes only what `paintContent`
 * covers: a paint or its opacity, on a layer of its own (an instance draws its
 * component's paints) and not on a range of its text.
 */
export function rewritesOnlyPaint({
  address: { sceneTarget, bindingTarget },
  source,
}: ValueSourceConsumer): boolean {
  return (
    sceneTarget.kind === 'node' &&
    source.subField === undefined &&
    (bindingTarget.kind === 'fill'
      ? bindingTarget.range === undefined
      : bindingTarget.kind === 'stroke' &&
        (bindingTarget.field === 'paint' || bindingTarget.field === 'opacity'))
  );
}

/**
 * What a layer's paint bindings are resolved from, besides the tokens: its
 * type, which components it has, its paints and its sources, with each paint
 * named by its position instead of its id. Layers of equal content get equal
 * paints from equal tokens.
 */
export function paintContent(node: BaseNode): string {
  const positions = Object.fromEntries(
    PAINT_COLLECTIONS.map((collection) => {
      const byId = new Map<string, number>();
      paintItems(node, collection)?.forEach(({ referenceId }, index) => {
        if (referenceId !== undefined && !byId.has(referenceId))
          byId.set(referenceId, index);
      });
      return [collection, byId];
    }),
  ) as Record<(typeof PAINT_COLLECTIONS)[number], Map<string, number>>;
  const paints = PAINT_COLLECTIONS.map((collection) =>
    paintItems(node, collection)?.map(({ referenceId, ...item }) => [
      referenceId === undefined ? null : positions[collection].get(referenceId),
      item,
    ]),
  );
  const sources = Object.entries(node.components.valueSources?.sources ?? {})
    .map(([key, source]) =>
      JSON.stringify([bindingByPosition(key, positions), source]),
    )
    .sort();
  return JSON.stringify([
    node.type,
    Object.keys(node.components).sort(),
    paints,
    sources,
  ]);
}

function bindingByPosition(
  key: string,
  positions: Record<
    (typeof PAINT_COLLECTIONS)[number],
    ReadonlyMap<string, number>
  >,
): unknown {
  try {
    const binding = parseBindingTargetKey(key);
    if (binding.kind === 'fill') {
      const { fillKey, ...rest } = binding;
      return [rest, positions.fills.get(fillKey) ?? fillKey];
    }
    if (binding.kind === 'stroke') {
      const { strokeKey, ...rest } = binding;
      return [rest, positions.strokes.get(strokeKey) ?? strokeKey];
    }
  } catch {
    // A malformed key binds nothing; it stays as it is written.
  }
  return key;
}
