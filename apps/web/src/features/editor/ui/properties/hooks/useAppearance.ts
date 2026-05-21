import { EDIT_LABEL } from '@/features/editor/core/constants';
import { useSceneStore, useSceneNodes } from '@/features/editor/core/stores/scene';
import { useEditSelection } from '@/features/editor/ui/properties/hooks/useEditSelection';
import { useNodeReader } from '@/features/editor/ui/properties/hooks/useNodeReader';
import type { NodeComponents } from '@repo/engine/nodes';
import type { BlendMode } from '@repo/paint';

/**
 * Reactive appearance bindings for a selection.
 *
 * Read fields return `WithMixed<T> | undefined`:
 * - `undefined` — empty selection (no node to read from).
 * - `MIXED` — values differ across the selection.
 * - `T` — the common value (also the only result for a single-id selection).
 *
 * Writes fan out to every id in `ids` via `useEditSelection`.
 */
export function useAppearance(ids: readonly string[]) {
  const updateComponent = useSceneStore((s) => s.updateComponent);
  const edit = useEditSelection(ids);
  const nodes = useSceneNodes(ids);
  const read = useNodeReader(ids, nodes);

  const write = (
    label: string,
    partial: Partial<NonNullable<NodeComponents['appearance']>>,
  ) => edit(label, (id) => updateComponent(id, 'appearance', partial));

  return {
    exists: nodes.length > 0,
    opacity: read((n) => n.components.appearance.opacity),
    blendMode: read((n) => (n.components.appearance.blendMode ?? 'normal') as BlendMode),
    setOpacity: (v: number) => write(EDIT_LABEL.opacity, { opacity: v }),
    setBlendMode: (v: BlendMode) => write(EDIT_LABEL.blendMode, { blendMode: v }),
  };
}
