import { useMemo } from 'react'
import { useSceneStore } from '@/features/editor/core/stores/scene'
import { hasComponent } from '@repo/engine/nodes'
import { addVariant } from '@/features/editor/core/operations/component-nodes/addVariant'
import { detachInstance } from '@/features/editor/core/operations/component-nodes/detachInstance'

export function useComponentSection(nodeId: string) {
  const updateComponent = useSceneStore((s) => s.updateComponent)
  const updateNode = useSceneStore((s) => s.updateNode)

  // Per-node version for this node's own changes
  const nodeVersion = useSceneStore((s) => s.getNodeVersion(nodeId))

  const node = useMemo(
    () => useSceneStore.getState().graph.getNode(nodeId),
    [nodeId, nodeVersion],
  )

  // Extra signature subscription for variant list changes that happen on
  // OTHER nodes (the set's childrenIds, each variant's name). Returns a
  // string so Zustand compares by value — re-renders only on real changes.
  useSceneStore((s) => {
    const n = s.graph.getNode(nodeId)
    if (!n) return ''
    const setNode = hasComponent(n, 'instance')
      ? s.graph.getNode(n.components.instance.mainComponentId) ?? null
      : hasComponent(n, 'componentSet') ? n : null
    if (!setNode || !hasComponent(setNode, 'children')) return ''
    const parts = [setNode.name]
    for (const id of setNode.components.children.childrenIds) {
      const v = s.graph.getNode(id)
      if (v && hasComponent(v, 'component')) parts.push(`${v.id}:${v.name}`)
    }
    return parts.join('|')
  })

  const graph = useSceneStore((s) => s.graph)

  if (!node) return null

  if (hasComponent(node, 'instance')) {
    const setNode = graph.getNode(node.components.instance.mainComponentId)
    const activeVariantId = node.components.instance.activeVariantId

    const variants = (setNode?.components.children?.childrenIds ?? [])
      .map((id) => graph.getNode(id))
      .filter((n) => n && hasComponent(n, 'component'))
      .map((n) => ({ id: n!.id, name: n!.name }))

    return {
      type: 'instance' as const,
      componentName: setNode?.name ?? 'Unknown',
      variants,
      activeVariantId,
      switchVariant: (variantId: string) =>
        updateComponent(nodeId, 'instance', { activeVariantId: variantId }),
      detach: () => detachInstance(nodeId),
      goToComponent: setNode?.id ?? null,
    }
  }

  if (hasComponent(node, 'componentSet')) {
    const variants = (node.components.children?.childrenIds ?? [])
      .map((id) => graph.getNode(id))
      .filter((n) => n && hasComponent(n, 'component'))
      .map((n) => ({ id: n!.id, name: n!.name }))

    return {
      type: 'componentSet' as const,
      componentName: node.name,
      variants,
      addVariant: () => addVariant(nodeId),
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
      addVariant: isVariant ? () => addVariant(parentSet.id) : null,
      rename: (name: string) => updateNode(nodeId, { name }),
    }
  }

  return null
}
