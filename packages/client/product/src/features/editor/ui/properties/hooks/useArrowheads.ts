import { EDIT_LABEL } from '@/features/editor/core/constants';
import { useSceneNodes } from '@/features/editor/core/stores/scene';
import { useEditSelection } from '@/features/editor/ui/properties/hooks/useEditSelection';
import { useNodeReader } from '@/features/editor/ui/properties/hooks/useNodeReader';
import type { ArrowheadComponent } from '@repo/engine/nodes';
import { createSetPropertyIntent } from '@repo/engine/operations';

/**
 * Reactive arrowhead bindings for a selection. See `useAppearance` for the
 * `ids: readonly string[]` + `WithMixed` + atomic-fanout pattern.
 *
 * Both dropdowns submit exact property intents. A discrete selection change is
 * still one atomic action; the semantic path also keeps the same property policy
 * available to future instance-layer selections.
 */
export function useArrowheads(ids: readonly string[]) {
  const edit = useEditSelection(ids);
  const nodes = useSceneNodes(ids);
  const read = useNodeReader(ids, nodes);

  const exists =
    nodes.length > 0 && nodes.every((n) => !!n.components.arrowheads);

  return {
    exists,
    startArrowhead: read(
      (n) => n.components.arrowheads?.startArrowhead ?? 'none',
    ),
    endArrowhead: read((n) => n.components.arrowheads?.endArrowhead ?? 'none'),
    setStartArrowhead: (v: ArrowheadComponent['startArrowhead']) =>
      edit(EDIT_LABEL.startArrowhead, (id) =>
        createSetPropertyIntent(
          { kind: 'node', nodeId: id },
          {
            kind: 'component-field',
            component: 'arrowheads',
            path: ['startArrowhead'],
          },
          v,
        ),
      ),
    setEndArrowhead: (v: ArrowheadComponent['endArrowhead']) =>
      edit(EDIT_LABEL.endArrowhead, (id) =>
        createSetPropertyIntent(
          { kind: 'node', nodeId: id },
          {
            kind: 'component-field',
            component: 'arrowheads',
            path: ['endArrowhead'],
          },
          v,
        ),
      ),
  };
}
