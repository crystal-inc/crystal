import { useSceneStore } from '@/features/editor/core/stores/scene'
import { hasComponent } from '@repo/engine/nodes'
import { addVariant } from '@/features/editor/core/operations/component-nodes/addVariant'
import { detachInstance } from '@/features/editor/core/operations/component-nodes/detachInstance'

export function useComponentSection(nodeId: string) {
  const graph = useSceneStore((s) => s.graph)
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const version = useSceneStore((s) => s.version)
  const updateComponent = useSceneStore((s) => s.updateComponent)
  const updateNode = useSceneStore((s) => s.updateNode)

  const node = graph.getNode(nodeId)
  if (!node) return null

  const isInstance = hasComponent(node, 'instance')
  const isComponent = hasComponent(node, 'component')
  const isComponentSet = hasComponent(node, 'componentSet')

  if (!isInstance && !isComponent && !isComponentSet) return null

  if (isInstance) {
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

  if (isComponentSet) {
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

  // Component/variant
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
