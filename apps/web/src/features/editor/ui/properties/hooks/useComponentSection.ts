import { useSceneStore, requireGraph, useSceneNode } from '@/features/editor/core/stores/scene'
import type { BaseNode, ComponentPropertyDef } from '@repo/engine/nodes'
import { hasComponent } from '@repo/engine/nodes'
import type { SceneGraphLike } from '@repo/engine/scene'
import {
  deriveVariantAxes,
  findEnclosingComponentSet,
  getVariantsOf,
  isComponentSetVariant,
  resolveComponentPropertyValue,
  variantValuesFor,
} from '@repo/engine/scene'
import { addVariant } from '@/features/editor/core/operations/component-nodes/addVariant'
import { detachInstance } from '@/features/editor/core/operations/component-nodes/detachInstance'
import { setInstanceProperty } from '@/features/editor/core/operations/component-nodes/setInstanceProperty'
import { setComponentPropertyRef } from '@/features/editor/core/operations/component-nodes/setComponentPropertyRef'
import { renameComponentNode } from '@/features/editor/core/operations/component-nodes/renameComponentNode'
import { switchInstanceVariant } from '@/features/editor/core/operations/component-nodes/switchInstanceVariant'

function graphChildren(graph: SceneGraphLike, parentId: string): BaseNode[] {
  return graph.getChildIds(parentId)
    .map((id) => graph.getNode(id))
    .filter((n): n is BaseNode => !!n)
}

/** All typed property defs on a set (empty if none / not a set). */
function defsOf(setNode: BaseNode | null): ComponentPropertyDef[] {
  return setNode && hasComponent(setNode, 'componentPropertyDefs')
    ? setNode.components.componentPropertyDefs.definitions
    : []
}

/** Every componentSet in the document as `{ id, name }` — the swap-target pool. */
function allComponentSets(graph: SceneGraphLike): { id: string; name: string }[] {
  const out: { id: string; name: string }[] = []
  for (const n of graph.getAllNodes().values()) {
    if (hasComponent(n, 'componentSet')) out.push({ id: n.id, name: n.name })
  }
  return out
}

/**
 * Options for an instanceSwap picker: the def's `preferredValues` componentSets
 * first (the conventional order), then every other set, each as `{ value: setId, label }`.
 * Unknown ids are dropped.
 */
function swapOptionsFor(
  def: ComponentPropertyDef,
  sets: { id: string; name: string }[],
): { value: string; label: string }[] {
  const byId = new Map(sets.map((s) => [s.id, s.name]))
  const preferred = def.preferredValues ?? []
  const seen = new Set<string>()
  const options: { value: string; label: string }[] = []
  for (const id of preferred) {
    const name = byId.get(id)
    if (name !== undefined && !seen.has(id)) {
      options.push({ value: id, label: name })
      seen.add(id)
    }
  }
  for (const s of sets) {
    if (!seen.has(s.id)) options.push({ value: s.id, label: s.name })
  }
  return options
}

export function useComponentSection(nodeId: string) {
  const node = useSceneNode(nodeId)

  // Extra signature subscription for changes that happen on OTHER nodes: the
  // set's child list, each variant's name, and the set's typed property defs
  // (drives the instance toggles + the child apply-control, which live on the
  // instance/child but read the SET's defs). Returns a string so Zustand
  // compares by value — re-renders only on real changes.
  useSceneStore((s) => {
    const g = s.graph
    if (!g) return ''
    const n = g.getNode(nodeId)
    if (!n) return ''
    let setNode: BaseNode | null = null
    if (hasComponent(n, 'instance')) {
      setNode = g.getNode(n.components.instance.mainComponentId) ?? null
    } else if (hasComponent(n, 'componentSet')) {
      setNode = n
    } else {
      // A plain child inside a component subtree → its enclosing set.
      setNode = findEnclosingComponentSet(n, (x) => g.getParent(x.id))?.set ?? null
    }
    if (!setNode || !hasComponent(setNode, 'children')) return ''
    const parts = [setNode.name]
    for (const v of getVariantsOf(setNode.id, (id) => graphChildren(g, id))) {
      parts.push(`${v.id}:${v.name}`)
    }
    for (const d of defsOf(setNode)) {
      parts.push(`def:${d.id}:${d.name}:${d.type}:${String(d.defaultValue)}`)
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

    // Typed BOOLEAN properties → a toggle per prop, resolved (instance value ⊕
    // def default) via the shared engine truth.
    const allDefs = defsOf(setNode ?? null)
    const booleans = allDefs
      .filter((d) => d.type === 'boolean')
      .map((def) => ({
        def: { id: def.id, name: def.name },
        value: resolveComponentPropertyValue(node, def.id, allDefs) === true,
      }))

    // CP-D — typed TEXT properties → a text input per prop, resolved (instance
    // value ⊕ def default) via the shared engine truth. Per-instance override.
    const texts = allDefs
      .filter((d) => d.type === 'text')
      .map((def) => {
        const resolved = resolveComponentPropertyValue(node, def.id, allDefs)
        return {
          def: { id: def.id, name: def.name },
          value: typeof resolved === 'string' ? resolved : '',
        }
      })

    // Is this instance a NESTED instance being AUTHORED inside a component
    // definition (an ancestor componentSet)? A placed instance on a page has no
    // enclosing set. CP-E splits the two: a nested instance offers "apply a swap
    // property" (bind its `mainComponent`); a placed instance offers the per-swap
    // component picker (choose the target).
    const enclosing = findEnclosingComponentSet(node, (n) => graph.getParent(n.id))
    const componentSets = allComponentSets(graph)

    // CP-E — INSTANCE_SWAP value pickers (placed instance): one component picker
    // per swap def, current value = resolved target set (instance value ⊕ default),
    // options = preferred sets first, then all sets.
    const swaps = !enclosing
      ? allDefs
          .filter((d) => d.type === 'instanceSwap')
          .map((def) => {
            const resolved = resolveComponentPropertyValue(node, def.id, allDefs)
            return {
              def: { id: def.id, name: def.name },
              value: typeof resolved === 'string' ? resolved : '',
              options: swapOptionsFor(def, componentSets),
            }
          })
      : []

    // CP-E — "Apply instance-swap property" (nested instance in a definition):
    // bind this nested instance's `mainComponent` to one of the enclosing set's
    // instanceSwap defs.
    const applySwapDefs = enclosing
      ? defsOf(enclosing.set)
          .filter((d) => d.type === 'instanceSwap')
          .map((d) => ({ id: d.id, name: d.name }))
      : []
    const mainComponentRef = hasComponent(node, 'componentPropertyRefs')
      ? node.components.componentPropertyRefs.mainComponent ?? null
      : null

    return {
      type: 'instance' as const,
      componentName: setNode?.name ?? 'Unknown',
      axes,
      booleans,
      texts,
      swaps,
      applySwapDefs,
      mainComponentRef,
      variants,
      activeVariantId,
      setAxis: (defId: string, value: string) =>
        setInstanceProperty({ instanceId: nodeId, defId, value }),
      setBoolean: (defId: string, value: boolean) =>
        setInstanceProperty({ instanceId: nodeId, defId, value }),
      setText: (defId: string, value: string) =>
        setInstanceProperty({ instanceId: nodeId, defId, value }),
      setSwap: (defId: string, value: string) =>
        setInstanceProperty({ instanceId: nodeId, defId, value }),
      bindMainComponent: (defId: string | null) =>
        setComponentPropertyRef({ nodeId, field: 'mainComponent', defId }),
      switchVariant: (variantId: string) =>
        switchInstanceVariant({ instanceId: nodeId, variantId }),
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
      setId: nodeId,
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

  // A plain child node inside a component subtree — offer to bind its
  // visibility to one of the enclosing set's BOOLEAN properties (the
  // "Apply boolean property" affordance).
  const enclosing = findEnclosingComponentSet(node, (n) => graph.getParent(n.id))
  if (enclosing) {
    const booleanDefs = defsOf(enclosing.set)
      .filter((d) => d.type === 'boolean')
      .map((d) => ({ id: d.id, name: d.name }))
    const visibleRef = hasComponent(node, 'componentPropertyRefs')
      ? node.components.componentPropertyRefs.visible ?? null
      : null

    // CP-D — "Apply text property" is offered ONLY on a TEXT child (characters
    // binds text CONTENT). A `text` component marks the node as a text node.
    const textDefs = hasComponent(node, 'text')
      ? defsOf(enclosing.set)
          .filter((d) => d.type === 'text')
          .map((d) => ({ id: d.id, name: d.name }))
      : []
    const charactersRef = hasComponent(node, 'componentPropertyRefs')
      ? node.components.componentPropertyRefs.characters ?? null
      : null

    return {
      type: 'child' as const,
      booleanDefs,
      visibleRef,
      textDefs,
      charactersRef,
      bindVisible: (defId: string | null) =>
        setComponentPropertyRef({ nodeId, field: 'visible', defId }),
      bindCharacters: (defId: string | null) =>
        setComponentPropertyRef({ nodeId, field: 'characters', defId }),
    }
  }

  return null
}
