import type { BaseNode } from '../nodes/types';
import { editPathSubPaths, type PathEdit } from '../paths/editing';
import {
  createSetStructureIntent,
  type SetStructureIntent,
} from './editIntents';

const PATH_SUBPATHS = {
  kind: 'component-field',
  component: 'path',
  path: ['subPaths'],
} as const;

export type PlannedContourEdit =
  | { readonly kind: 'unsupported' }
  | { readonly kind: 'empty' }
  | {
      readonly kind: 'edit';
      readonly intent: SetStructureIntent<typeof PATH_SUBPATHS>;
    };

/**
 * Turn a point edit into the one document intent used by the canvas and panel.
 * Writing currently needs authored path data. Parametric geometry remains
 * untouched until same-ID conversion and structural preview can preserve its
 * appearance.
 */
export function planContourEdit(
  node: BaseNode,
  edit: PathEdit,
): PlannedContourEdit {
  if (node.type !== 'path' || !node.components.path) {
    return { kind: 'unsupported' };
  }

  const subPaths = editPathSubPaths(node.components.path.subPaths, edit);
  if (subPaths.length === 0) return { kind: 'empty' };

  return {
    kind: 'edit',
    intent: createSetStructureIntent(
      { kind: 'node', nodeId: node.id },
      PATH_SUBPATHS,
      subPaths,
    ),
  };
}
