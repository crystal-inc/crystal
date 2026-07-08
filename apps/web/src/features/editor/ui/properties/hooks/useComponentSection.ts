import { useSceneStore, requireGraph, useSceneNode } from '@/features/editor/core/stores/scene'
import type { BaseNode } from '@repo/engine/nodes'
import { hasComponent } from '@repo/engine/nodes'
import type { SceneGraphLike } from '@repo/engine/scene'
import { deriveVariantAxes, getVariantsOf, isComponentSetVariant, variantValuesFor } from '@repo/engine/scene'
import { addVariant } from '@/features/editor/core/operations/component-nodes/addVariant'
import { detachInstance } from '@/features/editor/core/operations/component-nodes/detachInstance'
import { setInstanceProperty } from '@/features/editor/core/operations/component-nodes/setInstanceProperty'
import { renameComponentNode } from '@/features/editor/core/operations/component-nodes/renameComponentNode'

function graphChildren(graph: SceneGraphLike, parentId: string): BaseNode[] {
  return graph.getChildIds(parentId)
    .map((id) => graph.getNode(id))
    .filter((n): n is BaseNode => !!n)
}

export function useComponentSection(nodeId: string) {
  const updateComponent = useSceneStore((s) => s.updateComponent)

  const node = useSceneNode(nodeId)

  // Extra signature subscription for variant list changes that happen on
  // OTHER nodes (the set's child list, each variant's name). Returns a
  // string so Zustand compares by value — re-renders only on real changes.
  useSceneStore((s) => {
    const g = s.graph
    if (!g) return ''
    const n = g.getNode(nodeId)
    if (!n) return ''
    const setNode = hasComponent(n, 'instance')
      ? g.getNode(n.components.instance.mainComponentId) ?? null
      : hasComponent(n, 'componentSet') ? n : null
    if (!setNode || !hasComponent(setNode, 'children')) return ''
    const parts = [setNode.name]
    for (const v of getVariantsOf(setNode.id, (id) => graphChildren(g, id))) {
      parts.push(`${v.id}:${v.name}`)
    }
    return parts.join('|')
  })

  if (!node) return null

  const graph = requireGraph()

  if (hasComponent(node, 'instance')) {
    const setNode = graph.getNode(node.components.instance.mainComponentId)
    const activeVariantId = node.components.instance.activeVariantId
    const values = hasComponent(node, 'componentProperties')
      ? node.components.componentProperties.values
      : {}

    const variants = setNode
      ? getVariantsOf(setNode.id, (id) => graphChildren(graph, id)).map((n) => ({ id: n.id, name: n.name }))
      : []

    // VARIANT axes derived LIVE from the variant child names — the source of
    // truth. Empty for opaque / imported sets (=-free names) → the flat variant
    // selector fallback preserves today's behavior.
    const axisDefs = setNode && hasComponent(setNode, 'componentSet')
      ? deriveVariantAxes(
          setNode.id,
          (id) => graphChildren(graph, id),
          setNode.components.componentSet.defaultVariantId,
        )
      : []

    // Current per-axis value: the instance's stored value, else the active
    // variant's own coordinate (so the dropdowns reflect the rendered variant
    // before the user touches them), else the def default.
    const activeVariant = activeVariantId ? graph.getNode(activeVariantId) : null
    const activeCoords = activeVariant ? variantValuesFor(activeVariant, axisDefs) : {}

    const axes = axisDefs.map((def) => {
      const stored = values[def.id]
      return {
        def,
        value:
          (typeof stored === 'string' ? stored : undefined) ??
          activeCoords[def.id] ??
          String(def.defaultValue),
        options: (def.variantOptions ?? []).map((v) => ({ value: v, label: v })),
      }
    })

    return {
      type: 'instance' as const,
      componentName: setNode?.name ?? 'Unknown',
      axes,
      variants,
      activeVariantId,
      setAxis: (defId: string, value: string) =>
        setInstanceProperty({ instanceId: nodeId, defId, value }),
      switchVariant: (variantId: string) =>
        updateComponent(nodeId, 'instance', { activeVariantId: variantId }),
      detach: () => detachInstance({ instanceId: nodeId }),
      goToComponent: setNode?.id ?? null,
    }
  }

  if (hasComponent(node, 'componentSet')) {
    const variants = getVariantsOf(nodeId, (id) => graphChildren(graph, id))
      .map((n) => ({ id: n.id, name: n.name }))

    return {
      type: 'componentSet' as const,
      componentName: node.name,
      variants,
      addVariant: () => addVariant({ setId: nodeId }),
      rename: (name: string) => renameComponentNode({ nodeId, name }),
    }
  }

  if (hasComponent(node, 'component')) {
    const parentSet = isComponentSetVariant(graph, node) ? graph.getParent(nodeId) : null

    return {
      type: 'component' as const,
      variantName: node.name,
      parentSetId: parentSet?.id ?? null,
      addVariant: parentSet ? () => addVariant({ setId: parentSet.id }) : null,
      rename: (name: string) => renameComponentNode({ nodeId, name }),
    }
  }

  return null
}
