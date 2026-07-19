import { EDIT_LABEL } from '@/features/editor/core/constants';
import { useSceneStore, useSceneNodes } from '@/features/editor/core/stores/scene';
import { useImperativeEdit } from '@/features/editor/ui/properties/hooks/useImperativeEdit';
import { useEditSelection } from '@/features/editor/ui/properties/hooks/useEditSelection';
import { useNodeReader } from '@/features/editor/ui/properties/hooks/useNodeReader';
import type { NodeComponents, ImageFit } from '@repo/engine/nodes';
import { NEUTRAL_IMAGE_ADJUSTMENTS, type ImageAdjustments } from '@repo/paint';

/**
 * Reactive image bindings for a selection.
 *
 * Two write paths, split by whether the edit is DRAGGED:
 * - **SCRUB / drag** (`setTileScale`, `setAdjustment` — the tile-scale field and
 *   the 7 tone-adjustment fields are draggable numeric inputs) → `useEditSelection`,
 *   which emits a FULL `image` component patch per node through the live-edit session.
 *   During a gesture the patch PREVIEWS on the `LocalScene` overlay (committed
 *   graph pristine, no version bump) and the whole drag lands as ONE undo entry on
 *   release; a one-shot with no active gesture is a single discrete atomic. The
 *   patch is built from the COMMITTED image component (pristine during a preview),
 *   so each frame's override is ABSOLUTE — the other image fields are preserved.
 * - **DISCRETE** (`setImage`, `removeImage` — file pick / one-click; `setFit` —
 *   a select) → `useImperativeEdit`, the discrete fan-out.
 */
export function useImage(ids: readonly string[]) {
  const updateComponent = useSceneStore((s) => s.updateComponent);
  const editImperative = useImperativeEdit(ids);
  const editPatch = useEditSelection(ids);
  const nodes = useSceneNodes(ids);
  const read = useNodeReader(ids, nodes);

  const exists = nodes.length > 0 && nodes.every((n) => n.type === 'image');

  const nodeById = new Map(nodes.map((n) => [n.id, n]));

  // Discrete write: partial patch, field-merged by `updateComponent`.
  const writeDiscrete = (
    label: string,
    partial: Partial<NonNullable<NodeComponents['image']>>,
  ) => editImperative(label, (id) => updateComponent(id, 'image', partial));

  // Scrub write: build the FULL `image` component (committed base + this field)
  // so the LocalScene preview keeps the node's other image fields. Skips a node
  // that has no image component.
  const patchImage = (
    id: string,
    partial: Partial<NonNullable<NodeComponents['image']>>,
  ): { image: NonNullable<NodeComponents['image']> } | undefined => {
    const cur = nodeById.get(id)?.components.image;
    return cur ? { image: { ...cur, ...partial } } : undefined;
  };

  // Set one tone-adjustment field, MERGED per-node with that node's existing
  // adjustments so the other six are preserved (correct for multi-selection
  // where each node may carry different values).
  const setAdjustment = (field: keyof ImageAdjustments, value: number) =>
    editPatch(EDIT_LABEL.imageAdjust, (id) => {
      const cur = nodeById.get(id)?.components.image;
      if (!cur) return undefined;
      const current = cur.adjustments ?? NEUTRAL_IMAGE_ADJUSTMENTS;
      return { image: { ...cur, adjustments: { ...current, [field]: value } } };
    });

  return {
    exists,
    src: read((n) => n.components.image?.src ?? ''),
    fit: read((n) => n.components.image?.fit ?? 'fill'),
    tileScale: read((n) => n.components.image?.tileScale ?? 1),
    /** Per-field reader so each tone control shows its own MIXED state. */
    adjustment: (field: keyof ImageAdjustments) =>
      read((n) => n.components.image?.adjustments?.[field] ?? 0),
    setImage: (src: string) => writeDiscrete(EDIT_LABEL.image, { src }),
    removeImage: () => writeDiscrete(EDIT_LABEL.removeImage, { src: '' }),
    setFit: (fit: ImageFit) => writeDiscrete(EDIT_LABEL.imageFit, { fit }),
    setTileScale: (tileScale: number) =>
      editPatch(EDIT_LABEL.imageTileScale, (id) => patchImage(id, { tileScale })),
    setAdjustment,
  };
}
