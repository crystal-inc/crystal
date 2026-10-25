import { EDIT_LABEL } from '@/features/editor/core/constants';
import { useEditSelection } from '@/features/editor/ui/properties/hooks/useEditSelection';
import { commonOrMixed } from '@/features/editor/core/utils/mixed';
import { endpointPropertyKey } from '../endpointPresentation';
import {
  canNodeTypeCarryComponent,
  createDefaultEndpoints,
  type EndpointComponent,
} from '@repo/engine/nodes';
import { createSetPropertyIntent } from '@repo/engine/operations';
import type { ResolvedSceneTarget } from '@repo/engine/scene';
import { PROPERTY_TARGET } from '../propertyTargets';

/** Visual endpoint bindings; writes resolve current geometry and commit atomically. */
export function useEndpoints(targets: readonly ResolvedSceneTarget[]) {
  const edit = useEditSelection(targets);
  const nodes = targets.map(({ node }) => node);
  const read = (end: keyof EndpointComponent) =>
    commonOrMixed(
      targets,
      (target) =>
        (target.node.components.endpoints ?? createDefaultEndpoints())[
          endpointPropertyKey(target, end)
        ],
    );

  const exists =
    nodes.length > 0 &&
    nodes.every((n) => canNodeTypeCarryComponent(n.type, 'endpoints'));

  return {
    exists,
    start: read('start'),
    end: read('end'),
    canSwap:
      exists &&
      nodes.some((node) => {
        const { start, end } =
          node.components.endpoints ?? createDefaultEndpoints();
        return start !== end;
      }),
    swap: () =>
      edit(EDIT_LABEL.swapEndpoints, ({ target, node }) => {
        const { start, end } =
          node.components.endpoints ?? createDefaultEndpoints();
        if (start === end) return undefined;
        return [
          createSetPropertyIntent(target, PROPERTY_TARGET.endpoints.start, end),
          createSetPropertyIntent(target, PROPERTY_TARGET.endpoints.end, start),
        ];
      }),
    setStart: (v: EndpointComponent['start']) =>
      edit(EDIT_LABEL.start, (resolved) =>
        createSetPropertyIntent(
          resolved.target,
          PROPERTY_TARGET.endpoints[endpointPropertyKey(resolved, 'start')],
          v,
        ),
      ),
    setEnd: (v: EndpointComponent['end']) =>
      edit(EDIT_LABEL.end, (resolved) =>
        createSetPropertyIntent(
          resolved.target,
          PROPERTY_TARGET.endpoints[endpointPropertyKey(resolved, 'end')],
          v,
        ),
      ),
  };
}
