import { EDIT_LABEL } from '@/features/editor/core/constants';
import { useSceneStore, useSceneNodes } from '@/features/editor/core/stores/scene';
import { useImperativeEdit } from '@/features/editor/ui/properties/hooks/useImperativeEdit';
import { useNodeReader } from '@/features/editor/ui/properties/hooks/useNodeReader';
import type { NodeComponents, ImageFit } from '@repo/engine/nodes';
import { NEUTRAL_IMAGE_ADJUSTMENTS, type ImageAdjustments } from '@repo/paint';

/**
 * Reactive image bindings for a selection. Mirrors `useAppearance`'s
 * single/multi-id branching for writes via `useImperativeEdit`. Beyond the
 * upload/replace/remove src controls it exposes the P2/P3 fit, the 7 tone
 * adjustments, and the tile scale — each written back onto the `image`
 * component with a per-property undo label.
 */
export function useImage(ids: readonly string[]) {
  const updateComponent = useSceneStore((s) => s.updateComponent);
  const edit = useImperativeEdit(ids);
  const nodes = useSceneNodes(ids);
  const read = useNodeReader(ids, nodes);

  const write = (
    label: string,
    partial: Partial<NonNullable<NodeComponents['image']>>,
  ) => edit(label, (id) => updateComponent(id, 'image', partial));

  const exists = nodes.length > 0 && nodes.every((n) => n.type === 'image');

  const nodeById = new Map(nodes.map((n) => [n.id, n]));

  // Set one tone-adjustment field, MERGED per-node with that node's existing
  // adjustments so the other six are preserved (correct for multi-selection
  // where each node may carry different values).
  const setAdjustment = (field: keyof ImageAdjustments, value: number) =>
    edit(EDIT_LABEL.imageAdjust, (id) => {
      const current = nodeById.get(id)?.components.image?.adjustments ?? NEUTRAL_IMAGE_ADJUSTMENTS;
      updateComponent(id, 'image', { adjustments: { ...current, [field]: value } });
    });

  return {
    exists,
    src: read((n) => n.components.image?.src ?? ''),
    fit: read((n) => n.components.image?.fit ?? 'fill'),
    tileScale: read((n) => n.components.image?.tileScale ?? 1),
    /** Per-field reader so each tone control shows its own MIXED state. */
    adjustment: (field: keyof ImageAdjustments) =>
      read((n) => n.components.image?.adjustments?.[field] ?? 0),
    setImage: (src: string) => write(EDIT_LABEL.image, { src }),
    removeImage: () => write(EDIT_LABEL.removeImage, { src: '' }),
    setFit: (fit: ImageFit) => write(EDIT_LABEL.imageFit, { fit }),
    setTileScale: (tileScale: number) => write(EDIT_LABEL.imageTileScale, { tileScale }),
    setAdjustment,
  };
}
