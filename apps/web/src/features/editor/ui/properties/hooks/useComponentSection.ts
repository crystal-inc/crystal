import { useSceneStore, requireGraph, useSceneNode } from '@/features/editor/core/stores/scene'
import type { BaseNode } from '@repo/engine/nodes'
import { hasComponent } from '@repo/engine/nodes'
import type { SceneGraphLike } from '@repo/engine/scene'
import { getVariantsOf } from '@repo/engine/scene'
import { addVariant } from '@/features/editor/core/operations/component-nodes/addVariant'
import { detachInstance } from '@/features/editor/core/operations/component-nodes/detachInstance'

function graphChildren(graph: SceneGraphLike, parentId: string): BaseNode[] {
  return graph.getChildIds(parentId)
    .map((id) => graph.getNode(id))
    .filter((n): n is BaseNode => !!n)
}

export function useComponentSection(nodeId: string) {
  const updateComponent = useSceneStore((s) => s.updateComponent)
  const updateNode = useSceneStore((s) => s.updateNode)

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

    const variants = setNode
      ? getVariantsOf(setNode.id, (id) => graphChildren(graph, id)).map((n) => ({ id: n.id, name: n.name }))
      : []

    return {
      type: 'instance' as const,
      componentName: setNode?.name ?? 'Unknown',
      variants,
      activeVariantId,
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
      rename: (name: string) => updateNode(nodeId, { name }),
    }
  }

  if (hasComponent(node, 'component')) {
    const parentSet = graph.getParent(nodeId)
    const isVariant = parentSet && hasComponent(parentSet, 'componentSet')

    return {
      type: 'component' as const,
      variantName: node.name,
      parentSetId: isVariant ? parentSet.id : null,
      addVariant: isVariant ? () => addVariant({ setId: parentSet.id }) : null,
      rename: (name: string) => updateNode(nodeId, { name }),
    }
  }

  return null
}
