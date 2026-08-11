import { EDIT_LABEL } from '@/features/editor/core/constants';
import { useEditSelection } from '@/features/editor/ui/properties/hooks/useEditSelection';
import { useNodeReader } from '@/features/editor/ui/properties/hooks/useNodeReader';
import type { ArrowheadComponent } from '@repo/engine/nodes';
import { createSetPropertyIntent } from '@repo/engine/operations';
import type { ResolvedSceneTarget } from '@repo/engine/scene';
import { PROPERTY_TARGET } from '../propertyTargets';

/**
 * Reactive arrowhead bindings for a selection. See `useAppearance` for the
 * `ids: readonly string[]` + `WithMixed` + atomic-fanout pattern.
 *
 * Both dropdowns submit exact property intents. A discrete selection change is
 * still one atomic action; the semantic path also keeps the same property policy
 * available to future instance-layer selections.
 */
export function useArrowheads(targets: readonly ResolvedSceneTarget[]) {
  const edit = useEditSelection(targets);
  const nodes = targets.map(({ node }) => node);
  const read = useNodeReader(nodes);

  const exists =
    nodes.length > 0 && nodes.every((n) => !!n.components.arrowheads);

  return {
    exists,
    startArrowhead: read(
      (n) => n.components.arrowheads?.startArrowhead ?? 'none',
    ),
    endArrowhead: read((n) => n.components.arrowheads?.endArrowhead ?? 'none'),
    setStartArrowhead: (v: ArrowheadComponent['startArrowhead']) =>
      edit(EDIT_LABEL.startArrowhead, ({ target }) =>
        createSetPropertyIntent(target, PROPERTY_TARGET.arrowheads.start, v),
      ),
    setEndArrowhead: (v: ArrowheadComponent['endArrowhead']) =>
      edit(EDIT_LABEL.endArrowhead, ({ target }) =>
        createSetPropertyIntent(target, PROPERTY_TARGET.arrowheads.end, v),
      ),
  };
}
