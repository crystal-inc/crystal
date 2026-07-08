import { useSceneNode } from '@/features/editor/core/stores/scene'
import { hasComponent } from '@repo/engine/nodes'
import {
  addComponentProperty,
  editComponentProperty,
  deleteComponentProperty,
} from '@/features/editor/core/operations/component-nodes/componentPropertyDefs'

/**
 * Reactive read + write surface for a component set's TYPED property defs
 * (BOOLEAN today; text/instanceSwap ride CP-D/E). Variant axes are excluded —
 * those are derived from variant child names and managed via renames, not here.
 *
 * `useSceneNode(setId)` fires on the set's own changes (the defs blob lives on
 * the set), so the editor re-renders on add/edit/delete without extra wiring.
 */
export function useComponentProperties(setId: string) {
  const node = useSceneNode(setId)
  if (!node || !hasComponent(node, 'componentSet')) return null

  const defs = hasComponent(node, 'componentPropertyDefs')
    ? node.components.componentPropertyDefs.definitions
    : []
  const properties = defs.filter((d) => d.type !== 'variant')

  return {
    properties,
    addBoolean: (name: string, defaultValue: boolean) =>
      addComponentProperty({ setId, name, type: 'boolean', defaultValue }),
    editProperty: (defId: string, patch: { name?: string; defaultValue?: string | boolean }) =>
      editComponentProperty({ setId, defId, patch }),
    removeProperty: (defId: string) => deleteComponentProperty({ setId, defId }),
  }
}
