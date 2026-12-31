import {
  componentSourceWouldCreateCycle,
  hasComponent,
  type ComponentPropertyRefsComponent,
} from '@repo/engine/nodes';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { ValueSourceWorkspace } from '../design-document/WorkspaceSceneView';
import type { WorkspaceMutationContext } from '../mutations';
import type { SetComponentPropertyRefInput } from './types';
import type { ValueSourcePropagationOptions } from './values/propagateValueSources';
import { settleComponentSourceWrites } from './values/componentSourceScope';

const REF_FIELDS = ['visible', 'characters', 'mainComponent'] as const;

export interface SetComponentPropertyRefOnPageInput extends SetComponentPropertyRefInput {
  readonly pageId: string;
}

/** `component-cycle`: the property's default would show the component inside itself. */
export type SetComponentPropertyRefOutcome =
  'applied' | 'node-not-found' | 'component-cycle';

/**
 * Bind (or unbind) a child's visibility / text / nested-instance target to a
 * component property. Unbinding keeps the node's other ref fields. A bound
 * nested instance renders what the property names, so the layers drawn
 * through it are settled in the same action.
 */
export function setComponentPropertyRef(
  doc: ValueSourceWorkspace,
  mutation: WorkspaceMutationContext,
  input: SetComponentPropertyRefOnPageInput,
  options: ValueSourcePropagationOptions = {},
): SetComponentPropertyRefOutcome {
  const graph = mutation.scene(input.pageId);
  const node = graph.getNode(input.nodeId);
  if (!node) return 'node-not-found';
  if (input.defId !== null) {
    if (
      input.field === 'mainComponent' &&
      boundDefaultWouldCreateCycle(doc, graph, input)
    )
      return 'component-cycle';
    graph.updateComponent(input.nodeId, 'componentPropertyRefs', {
      [input.field]: input.defId,
    });
  } else {
    if (!hasComponent(node, 'componentPropertyRefs')) return 'applied';
    const refs = node.components.componentPropertyRefs;
    const kept: ComponentPropertyRefsComponent = {};
    for (const field of REF_FIELDS) {
      const value = refs[field];
      if (value !== undefined && field !== input.field) kept[field] = value;
    }
    graph.removeComponent(input.nodeId, 'componentPropertyRefs');
    if (Object.keys(kept).length > 0)
      graph.updateComponent(input.nodeId, 'componentPropertyRefs', kept);
  }
  settleComponentSourceWrites(
    doc,
    mutation,
    [
      {
        pageId: input.pageId,
        nodeId: input.nodeId,
        component: 'componentPropertyRefs',
        before: node.components,
        after: graph.getNode(input.nodeId)?.components,
      },
    ],
    options,
  );
  return 'applied';
}

/** A bound slot shows the property's default wherever an instance sets no value. */
function boundDefaultWouldCreateCycle(
  doc: ValueSourceWorkspace,
  graph: Pick<SceneGraphLike, 'getAncestors'>,
  { pageId, nodeId, defId }: SetComponentPropertyRefOnPageInput,
): boolean {
  const enclosing = graph
    .getAncestors(nodeId)
    .filter((ancestor) => hasComponent(ancestor, 'componentSet'));
  const defaultValue = enclosing
    .flatMap((set) => set.components.componentPropertyDefs?.definitions ?? [])
    .find(
      ({ id, type }) => id === defId && type === 'instanceSwap',
    )?.defaultValue;
  return (
    typeof defaultValue === 'string' &&
    componentSourceWouldCreateCycle({
      enclosing: enclosing.map(({ id }) => ({ pageId, nodeId: id })),
      source: { pageId, nodeId: defaultValue },
      resolveComponentSet: (reference) =>
        doc.componentRegistry.resolveComponentSet(reference),
    })
  );
}
