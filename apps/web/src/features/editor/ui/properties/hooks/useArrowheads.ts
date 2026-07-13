import { EDIT_LABEL } from '@/features/editor/core/constants';
import { useSceneStore, useSceneNodes } from '@/features/editor/core/stores/scene';
import { useImperativeEdit } from '@/features/editor/ui/properties/hooks/useImperativeEdit';
import { useNodeReader } from '@/features/editor/ui/properties/hooks/useNodeReader';
import type { ArrowheadComponent, NodeComponents } from '@repo/engine/nodes';

/**
 * Reactive arrowhead bindings for a selection. See `useAppearance` for the
 * `ids: readonly string[]` + `WithMixed` + atomic-fanout pattern.
 *
 * NOTE: this hook has NO continuous scrub — both fields are `<Select>` dropdowns
 * (`start` / `end` arrowhead shape). There is nothing to preview live, so every
 * write stays on the discrete `useImperativeEdit` fan-out (one atomic per pick).
 * It is deliberately NOT migrated to the `useEditSelection` gesture path — that
 * path exists to batch a DRAG into one undo entry, and a select has no drag.
 */
export function useArrowheads(ids: readonly string[]) {
  const updateComponent = useSceneStore((s) => s.updateComponent);
  const edit = useImperativeEdit(ids);
  const nodes = useSceneNodes(ids);
  const read = useNodeReader(ids, nodes);

  const write = (
    label: string,
    partial: Partial<NonNullable<NodeComponents['arrowheads']>>,
  ) => edit(label, (id) => updateComponent(id, 'arrowheads', partial));

  const exists = nodes.length > 0 && nodes.every((n) => !!n.components.arrowheads);

  return {
    exists,
    startArrowhead: read((n) => n.components.arrowheads?.startArrowhead ?? 'none'),
    endArrowhead: read((n) => n.components.arrowheads?.endArrowhead ?? 'none'),
    setStartArrowhead: (v: ArrowheadComponent['startArrowhead']) =>
      write(EDIT_LABEL.startArrowhead, { startArrowhead: v }),
    setEndArrowhead: (v: ArrowheadComponent['endArrowhead']) =>
      write(EDIT_LABEL.endArrowhead, { endArrowhead: v }),
  };
}
