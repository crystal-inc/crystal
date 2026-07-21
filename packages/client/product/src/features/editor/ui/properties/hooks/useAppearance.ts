import { EDIT_LABEL } from '@/features/editor/core/constants';
import { useSceneNodes } from '@/features/editor/core/stores/scene';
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
 * Writes fan out to every id in `ids` via `useEditSelection` as an `appearance`
 * component patch. The opacity scrub previews live on the LocalScene overlay and
 * collapses to one undo entry on release; blend-mode is a discrete select.
 */
export function useAppearance(ids: readonly string[]) {
  const edit = useEditSelection(ids);
  const nodes = useSceneNodes(ids);
  const read = useNodeReader(ids, nodes);

  const nodeById = new Map(nodes.map((n) => [n.id, n]));

  // A node override is a FULL component value (replace-semantics), so spread the
  // node's current appearance under the change — per-id, so a multi-selection
  // preserves each node's other appearance fields (visible / locked / blend).
  const write = (
    label: string,
    partial: Partial<NonNullable<NodeComponents['appearance']>>,
  ) =>
    edit(label, (id) => {
      const cur = nodeById.get(id)?.components.appearance;
      return cur ? { appearance: { ...cur, ...partial } } : undefined;
    });

  return {
    exists: nodes.length > 0,
    opacity: read((n) => n.components.appearance.opacity),
    blendMode: read((n) => (n.components.appearance.blendMode ?? 'normal') as BlendMode),
    setOpacity: (v: number) => write(EDIT_LABEL.opacity, { opacity: v }),
    setBlendMode: (v: BlendMode) => write(EDIT_LABEL.blendMode, { blendMode: v }),
  };
}
