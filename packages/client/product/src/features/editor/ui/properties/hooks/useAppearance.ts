import { EDIT_LABEL } from '@/features/editor/core/constants';
import { useSceneNodes } from '@/features/editor/core/stores/scene';
import { useEditSelection } from '@/features/editor/ui/properties/hooks/useEditSelection';
import { useNodeReader } from '@/features/editor/ui/properties/hooks/useNodeReader';
import { createSetPropertyIntent } from '@repo/engine/operations';
import type { BlendMode } from '@repo/paint';

/**
 * Reactive appearance bindings for a selection.
 *
 * Read fields return `WithMixed<T> | undefined`:
 * - `undefined` — empty selection (no node to read from).
 * - `MIXED` — values differ across the selection.
 * - `T` — the common value (also the only result for a single-id selection).
 *
 * Writes fan out as exact semantic property intents. The opacity scrub previews
 * live on the LocalScene overlay and collapses to one undo entry on release;
 * blend-mode is a discrete select.
 */
export function useAppearance(ids: readonly string[]) {
  const edit = useEditSelection(ids);
  const nodes = useSceneNodes(ids);
  const read = useNodeReader(ids, nodes);

  return {
    exists: nodes.length > 0,
    opacity: read((n) => n.components.appearance.opacity),
    blendMode: read(
      (n) => (n.components.appearance.blendMode ?? 'normal') as BlendMode,
    ),
    setOpacity: (value: number) =>
      edit(EDIT_LABEL.opacity, (nodeId) =>
        createSetPropertyIntent(
          { kind: 'node', nodeId },
          {
            kind: 'component-field',
            component: 'appearance',
            path: ['opacity'],
          },
          value,
        ),
      ),
    setBlendMode: (value: BlendMode) =>
      edit(EDIT_LABEL.blendMode, (nodeId) =>
        createSetPropertyIntent(
          { kind: 'node', nodeId },
          {
            kind: 'component-field',
            component: 'appearance',
            path: ['blendMode'],
          },
          value,
        ),
      ),
  };
}
