import { EDIT_LABEL } from '@/features/editor/core/constants';
import { useSceneNodes } from '@/features/editor/core/stores/scene';
import { useEditSelection } from '@/features/editor/ui/properties/hooks/useEditSelection';
import { useNodeReader } from '@/features/editor/ui/properties/hooks/useNodeReader';
import type { ImageFit } from '@repo/engine/nodes';
import { NEUTRAL_IMAGE_ADJUSTMENTS, type ImageAdjustments } from '@repo/paint';
import { createSetPropertyIntent } from '@repo/engine/operations';

/**
 * Reactive image bindings for a selection.
 *
 * Every write is expressed as an exact semantic property intent. Draggable
 * fields preview on LocalScene and commit once on release; file/fit changes use
 * the same path as one discrete batch.
 */
export function useImage(ids: readonly string[]) {
  const edit = useEditSelection(ids);
  const nodes = useSceneNodes(ids);
  const read = useNodeReader(ids, nodes);

  const exists = nodes.length > 0 && nodes.every((n) => n.type === 'image');

  const nodeById = new Map(nodes.map((n) => [n.id, n]));

  const writeSource = (label: string, value: string) =>
    edit(label, (nodeId) =>
      nodeById.get(nodeId)?.components.image
        ? createSetPropertyIntent(
            { kind: 'node', nodeId },
            {
              kind: 'component-field',
              component: 'image',
              path: ['src'],
            },
            value,
          )
        : undefined,
    );

  const writeFit = (value: ImageFit) =>
    edit(EDIT_LABEL.imageFit, (nodeId) =>
      nodeById.get(nodeId)?.components.image
        ? createSetPropertyIntent(
            { kind: 'node', nodeId },
            {
              kind: 'component-field',
              component: 'image',
              path: ['fit'],
            },
            value,
          )
        : undefined,
    );

  const writeTileScale = (value: number) =>
    edit(EDIT_LABEL.imageTileScale, (nodeId) =>
      nodeById.get(nodeId)?.components.image
        ? createSetPropertyIntent(
            { kind: 'node', nodeId },
            {
              kind: 'component-field',
              component: 'image',
              path: ['tileScale'],
            },
            value,
          )
        : undefined,
    );

  // Set one tone-adjustment field, MERGED per-node with that node's existing
  // adjustments so the other six are preserved (correct for multi-selection
  // where each node may carry different values).
  const setAdjustment = (field: keyof ImageAdjustments, value: number) =>
    edit(EDIT_LABEL.imageAdjust, (nodeId) => {
      const cur = nodeById.get(nodeId)?.components.image;
      if (!cur) return undefined;
      const current = cur.adjustments ?? NEUTRAL_IMAGE_ADJUSTMENTS;
      return createSetPropertyIntent(
        { kind: 'node', nodeId },
        {
          kind: 'component-field',
          component: 'image',
          path: ['adjustments'],
        },
        { ...current, [field]: value },
      );
    });

  return {
    exists,
    src: read((n) => n.components.image?.src ?? ''),
    fit: read((n) => n.components.image?.fit ?? 'fill'),
    tileScale: read((n) => n.components.image?.tileScale ?? 1),
    /** Per-field reader so each tone control shows its own MIXED state. */
    adjustment: (field: keyof ImageAdjustments) =>
      read((n) => n.components.image?.adjustments?.[field] ?? 0),
    setImage: (src: string) => writeSource(EDIT_LABEL.image, src),
    removeImage: () => writeSource(EDIT_LABEL.removeImage, ''),
    setFit: writeFit,
    setTileScale: writeTileScale,
    setAdjustment,
  };
}
