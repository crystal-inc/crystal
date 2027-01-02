/**
 * The layers an instance shows, as plain layers of its own: copies of its
 * component's, each with what the instance changes on it. An instance among them
 * takes along the changes meant for the layers it shows.
 */
import type { FigmaTreeNode } from './buildTree';
import {
  factorOf,
  isInstance,
  type ComponentScope,
  type FigmaComponents,
} from './figmaComponents';
import {
  mergeAssignments,
  mergeInstanceChanges,
  scaleResolved,
  statesBoxes,
  type InstanceChanges,
} from './instanceChanges';
import { layOutCopies } from './layOutCopies';
import type {
  FigmaComponentPropAssignment,
  FigmaNodeChange,
} from './parseFigFile';

export function writeOutInstance(
  components: FigmaComponents,
  instance: FigmaTreeNode,
): FigmaTreeNode[] {
  const scope = components.scopeOf(instance);
  if (!scope) return [];
  const copies = scope.component.children.map((layer) =>
    copyLayer(components, scope, layer),
  );
  const { size } = instance.node;
  if (size && !statesBoxes(scope.levels[0]?.changes))
    layOutCopies(copies, scope.component.node, size, factorOf(scope));
  return copies;
}

/** `layer` with what the levels of `scope` make of it. */
export function copyLayer(
  components: FigmaComponents,
  scope: ComponentScope,
  layer: FigmaTreeNode,
): FigmaTreeNode {
  const inside = isInstance(layer)
    ? components.scopeInside(scope, layer)
    : undefined;
  // The guid names the component's layer, and its properties end with it.
  const {
    guid: _guid,
    componentPropRefs: _refs,
    ...node
  }: FigmaNodeChange = inside
    ? components.instanceShown(scope, layer, inside.component)
    : components.layerShown(scope, layer);
  if (inside) {
    const visible = components.propertyShown(scope, layer, 'VISIBLE');
    if (visible !== undefined) node.visible = visible as boolean;
  }

  const copy: FigmaTreeNode = {
    node,
    type: layer.type,
    children: layer.children.map((child) =>
      copyLayer(components, scope, child),
    ),
    copyOf: layer.copyOf ?? layer,
  };
  if (!inside) return copy;

  let changes: InstanceChanges | undefined;
  let assignments: readonly FigmaComponentPropAssignment[] = [];
  for (const level of inside.levels) {
    changes = mergeInstanceChanges(
      changes && scaleResolved(changes, level.factor),
      level.changes,
    );
    if (level.assignments)
      assignments = mergeAssignments(assignments, level.assignments);
  }
  node.symbolData = {
    symbolID: inside.component.node.guid,
    uniformScaleFactor: factorOf(inside),
  };
  node.componentPropAssignments = [...assignments];
  // All of it is in the changes, with what the instances around it make of it.
  node.derivedSymbolData = undefined;
  copy.changes = changes ?? {};
  return copy;
}
