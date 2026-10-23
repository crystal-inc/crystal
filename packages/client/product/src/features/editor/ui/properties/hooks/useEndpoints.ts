import { EDIT_LABEL } from '@/features/editor/core/constants';
import { useEditSelection } from '@/features/editor/ui/properties/hooks/useEditSelection';
import { useNodeReader } from '@/features/editor/ui/properties/hooks/useNodeReader';
import {
  canNodeTypeCarryComponent,
  type EndpointComponent,
} from '@repo/engine/nodes';
import { createSetPropertyIntent } from '@repo/engine/operations';
import type { ResolvedSceneTarget } from '@repo/engine/scene';
import { PROPERTY_TARGET } from '../propertyTargets';

/**
 * Reactive endpoint bindings for a selection. See `useAppearance` for the
 * `ids: readonly string[]` + `WithMixed` + atomic-fanout pattern.
 *
 * Both dropdowns submit exact property intents. A discrete selection change is
 * still one atomic action; the semantic path also keeps the same property policy
 * available to future instance-layer selections.
 */
export function useEndpoints(targets: readonly ResolvedSceneTarget[]) {
  const edit = useEditSelection(targets);
  const nodes = targets.map(({ node }) => node);
  const read = useNodeReader(nodes);

  const exists =
    nodes.length > 0 &&
    nodes.every((n) => canNodeTypeCarryComponent(n.type, 'endpoints'));

  return {
    exists,
    start: read((n) => n.components.endpoints?.start ?? 'none'),
    end: read((n) => n.components.endpoints?.end ?? 'none'),
    setStart: (v: EndpointComponent['start']) =>
      edit(EDIT_LABEL.start, ({ target }) =>
        createSetPropertyIntent(target, PROPERTY_TARGET.endpoints.start, v),
      ),
    setEnd: (v: EndpointComponent['end']) =>
      edit(EDIT_LABEL.end, ({ target }) =>
        createSetPropertyIntent(target, PROPERTY_TARGET.endpoints.end, v),
      ),
  };
}
