import { EDIT_LABEL } from '@/features/editor/core/constants';
import { useSceneStore, useSceneNodes } from '@/features/editor/core/stores/scene';
import { useEditSelection } from '@/features/editor/ui/properties/hooks/useEditSelection';
import { useNodeReader } from '@/features/editor/ui/properties/hooks/useNodeReader';
import type { NodeComponents } from '@repo/engine/nodes';

/**
 * Reactive image bindings for a selection. Mirrors `useAppearance`'s
 * single/multi-id branching for writes via `useEditSelection`.
 */
export function useImage(ids: readonly string[]) {
  const updateComponent = useSceneStore((s) => s.updateComponent);
  const edit = useEditSelection(ids);
  const nodes = useSceneNodes(ids);
  const read = useNodeReader(ids, nodes);

  const write = (
    label: string,
    partial: Partial<NonNullable<NodeComponents['image']>>,
  ) => edit(label, (id) => updateComponent(id, 'image', partial));

  const exists = nodes.length > 0 && nodes.every((n) => n.type === 'image');

  return {
    exists,
    src: read((n) => n.components.image?.src ?? ''),
    setImage: (src: string) => write(EDIT_LABEL.image, { src }),
    removeImage: () => write(EDIT_LABEL.removeImage, { src: '' }),
  };
}
