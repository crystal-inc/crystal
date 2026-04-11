import { useSceneStore } from '@/features/editor/core/stores/scene'
import { hasComponent } from '@repo/engine/nodes'
import { addVariant } from '@/features/editor/core/operations/component-nodes/addVariant'
import { detachInstance } from '@/features/editor/core/operations/component-nodes/detachInstance'

export function useComponentSection(nodeId: string) {
  const updateComponent = useSceneStore((s) => s.updateComponent)
  const updateNode = useSceneStore((s) => s.updateNode)

  // Subscribe to the node itself. Every `updateComponent`/`updateNode` on
  // this node produces a new node object (immutable spread in SceneGraph),
  // so Zustand's Object.is comparison sees a different reference and
  // re-renders. Same pattern as useFill/useText/useTransform.
  const node = useSceneStore((s) => s.graph.getNode(nodeId))

  // Extra signature subscription for variant list changes that happen on
  // OTHER nodes (the set's childrenIds, each variant's name). These don't
  // change `node` itself so we need a separate trigger. Returns a string
  // so Zustand compares by value via Object.is — re-renders only on real
  // changes, not on every mutation.
  useSceneStore((s) => {
    const n = s.graph.getNode(nodeId)
    if (!n) return ''
    let setNode = null
    if (hasComponent(n, 'instance')) {
      setNode = s.graph.getNode(n.components.instance.mainComponentId) ?? null
    } else if (hasComponent(n, 'componentSet')) {
      setNode = n
    }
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
