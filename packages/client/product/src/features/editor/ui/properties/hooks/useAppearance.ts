import { EDIT_LABEL } from '@/features/editor/core/constants';
import { useEditSelection } from '@/features/editor/ui/properties/hooks/useEditSelection';
import { useNodeReader } from '@/features/editor/ui/properties/hooks/useNodeReader';
import { createSetPropertyIntent } from '@repo/engine/operations';
import type { BlendMode } from '@repo/paint';
import type { ResolvedSceneTarget } from '@repo/engine/scene';
import { PROPERTY_TARGET } from '../propertyTargets';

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
export function useAppearance(targets: readonly ResolvedSceneTarget[]) {
  const edit = useEditSelection(targets);
  const nodes = targets.map(({ node }) => node);
  const read = useNodeReader(nodes);

  return {
    exists: nodes.length > 0,
    opacity: read((n) => n.components.appearance.opacity),
    blendMode: read(
      (n) => (n.components.appearance.blendMode ?? 'normal') as BlendMode,
    ),
    setOpacity: (value: number) =>
      edit(EDIT_LABEL.opacity, ({ target }) =>
        createSetPropertyIntent(
          target,
          PROPERTY_TARGET.appearance.opacity,
          value,
        ),
      ),
    setBlendMode: (value: BlendMode) =>
      edit(EDIT_LABEL.blendMode, ({ target }) =>
        createSetPropertyIntent(
          target,
          PROPERTY_TARGET.appearance.blendMode,
          value,
        ),
      ),
  };
}
