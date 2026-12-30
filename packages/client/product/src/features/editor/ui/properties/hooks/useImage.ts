import { EDIT_LABEL } from '@/features/editor/core/constants';
import { useEditSelection } from '@/features/editor/ui/properties/hooks/useEditSelection';
import { useNodeReader } from '@/features/editor/ui/properties/hooks/useNodeReader';
import type { ImageFit } from '@repo/engine/nodes';
import {
  NEUTRAL_IMAGE_ADJUSTMENTS,
  type ImageAdjustments,
  type ImageScaling,
} from '@repo/paint';
import { createSetPropertyIntent } from '@repo/engine/operations';
import type { ResolvedSceneTarget } from '@repo/engine/scene';
import { PROPERTY_TARGET } from '../propertyTargets';

/**
 * Reactive image bindings for a selection.
 *
 * Every write is expressed as an exact semantic property intent. Draggable
 * fields preview on LocalScene and commit once on release; file/fit changes use
 * the same path as one discrete batch.
 */
export function useImage(targets: readonly ResolvedSceneTarget[]) {
  const edit = useEditSelection(targets);
  const nodes = targets.map(({ node }) => node);
  const read = useNodeReader(nodes);

  const exists = nodes.length > 0 && nodes.every((n) => n.type === 'image');

  const writeSource = (label: string, value: string) =>
    edit(label, ({ target, node }) =>
      node.components.image
        ? createSetPropertyIntent(target, PROPERTY_TARGET.image.src, value)
        : undefined,
    );

  const writeFit = (value: ImageFit) =>
    edit(EDIT_LABEL.imageFit, ({ target, node }) =>
      node.components.image
        ? createSetPropertyIntent(target, PROPERTY_TARGET.image.fit, value)
        : undefined,
    );

  const writeTileScale = (value: number) =>
    edit(EDIT_LABEL.imageTileScale, ({ target, node }) =>
      node.components.image
        ? createSetPropertyIntent(
            target,
            PROPERTY_TARGET.image.tileScale,
            value,
          )
        : undefined,
    );

  // Smooth is stored as absence, so an image that is not pixelated stays
  // readable by a client that does not know the field.
  const writeScaling = (value: ImageScaling) =>
    edit(EDIT_LABEL.imageScaling, ({ target, node }) =>
      node.components.image
        ? createSetPropertyIntent(
            target,
            PROPERTY_TARGET.image.scaling,
            value === 'smooth' ? undefined : value,
          )
        : undefined,
    );

  // Set one tone-adjustment field, MERGED per-node with that node's existing
  // adjustments so the other six are preserved (correct for multi-selection
  // where each node may carry different values).
  const setAdjustment = (field: keyof ImageAdjustments, value: number) =>
    edit(EDIT_LABEL.imageAdjust, ({ target, node }) => {
      const cur = node.components.image;
      if (!cur) return undefined;
      const current = cur.adjustments ?? NEUTRAL_IMAGE_ADJUSTMENTS;
      return createSetPropertyIntent(
        target,
        PROPERTY_TARGET.image.adjustments,
        { ...current, [field]: value },
      );
    });

  return {
    exists,
    src: read((n) => n.components.image?.src ?? ''),
    fit: read((n) => n.components.image?.fit ?? 'fill'),
    tileScale: read((n) => n.components.image?.tileScale ?? 1),
    scaling: read((n) => n.components.image?.scaling ?? 'smooth'),
    /** Per-field reader so each tone control shows its own MIXED state. */
    adjustment: (field: keyof ImageAdjustments) =>
      read((n) => n.components.image?.adjustments?.[field] ?? 0),
    setImage: (src: string) => writeSource(EDIT_LABEL.image, src),
    removeImage: () => writeSource(EDIT_LABEL.removeImage, ''),
    setFit: writeFit,
    setTileScale: writeTileScale,
    setScaling: writeScaling,
    setAdjustment,
  };
}
