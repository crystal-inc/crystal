import {
  useSceneGraph,
  useSceneWithVersion,
} from '@/features/editor/core/hooks';
import type { BaseNode, ComponentPropertyDef } from '@repo/engine/nodes';
import { hasComponent } from '@repo/engine/nodes';
import {
  findEnclosingComponentSet,
  resolveComponentPropertyValue,
  resolveVariantId,
  variantValuesFor,
} from '@repo/engine/scene';
import {
  createSetPropertyIntent,
  createSwitchVariantIntent,
} from '@repo/engine/operations';
import { addVariant } from '@/features/editor/core/operations/component-nodes/addVariant';
import { setInstanceProperty } from '@/features/editor/core/operations/component-nodes/setInstanceProperty';
import { setComponentPropertyRef } from '@/features/editor/core/operations/component-nodes/setComponentPropertyRef';
import { renameComponentNode } from '@/features/editor/core/operations/component-nodes/renameComponentNode';
import { switchInstanceVariant } from '@/features/editor/core/operations/component-nodes/switchInstanceVariant';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { findScenePage } from '@/features/editor/core/engine/scenePage';
import { useEditSelection } from './useEditSelection';
import type { PropertyPanelSelection } from '../propertyPanelRegistry';
import { PROPERTY_TARGET } from '../propertyTargets';

/** All typed property defs on a set (empty if none / not a set). */
function defsOf(setNode: BaseNode | null): ComponentPropertyDef[] {
  return setNode && hasComponent(setNode, 'componentPropertyDefs')
    ? setNode.components.componentPropertyDefs.definitions
    : [];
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
  const byId = new Map(sets.map((s) => [s.id, s.name]));
  const preferred = def.preferredValues ?? [];
  const seen = new Set<string>();
  const options: { value: string; label: string }[] = [];
  for (const id of preferred) {
    const name = byId.get(id);
    if (name !== undefined && !seen.has(id)) {
      options.push({ value: id, label: name });
      seen.add(id);
    }
  }
  for (const s of sets) {
    if (!seen.has(s.id)) options.push({ value: s.id, label: s.name });
  }
  return options;
}

export function useComponentSection(selection: PropertyPanelSelection) {
  const doc = useWorkspaceDoc();
  const graph = useSceneGraph();
  const { getParent } = useSceneWithVersion();
  const edit = useEditSelection(selection.targets);
  const resolved =
    selection.targets.length === 1 ? selection.targets[0] : undefined;
  const node = resolved?.node;

  if (!node || !resolved || !graph) return null;

  const pageId = findScenePage(doc, graph)?.id;
  const componentSets = pageId
    ? [...doc.componentRegistry.getComponentSetIds(pageId)].flatMap((id) => {
        const set = doc.componentRegistry.getComponentSet({
          pageId,
          nodeId: id,
        });
        return set
          ? [
              {
                id: set.id,
                name: set.name,
                defaultVariantId: hasComponent(set, 'componentSet')
                  ? set.components.componentSet.defaultVariantId
                  : '',
              },
            ]
          : [];
      })
    : [];
  const nodeId =
    resolved.target.kind === 'node' ? resolved.target.nodeId : null;

  if (hasComponent(node, 'instance')) {
    const componentSetId = node.components.instance.componentSetId;
    const setNode = pageId
      ? doc.componentRegistry.getComponentSet({
          pageId,
          nodeId: componentSetId,
        })
      : undefined;
    const variantId = node.components.instance.variantId;
    const variantNodes = pageId
      ? doc.componentRegistry.getVariants({
          pageId,
          nodeId: componentSetId,
        })
      : [];
    const variants = variantNodes.map((variant) => ({
      id: variant.id,
      name: variant.name,
    }));

    // Variant axes are explicit persisted identity. Empty means the component
    // is intentionally axis-less and uses the flat variant selector.
    const axisDefs =
      setNode && hasComponent(setNode, 'componentSet')
        ? setNode.components.componentSet.variantAxes
        : [];

    // Current per-axis value comes from the active variant's explicit
    // coordinates, with the axis default as a dangling-reference fallback.
    const activeVariant = pageId
      ? doc.componentRegistry.getVariant({
          pageId,
          componentSetId,
          variantId,
        })
      : undefined;
    const activeCoords = activeVariant
      ? variantValuesFor(activeVariant, axisDefs)
      : {};

    const axes = axisDefs.map((def) => {
      return {
        def,
        value: activeCoords[def.id] ?? def.defaultValue,
        options: def.values.map((v) => ({ value: v, label: v })),
      };
    });

    // Typed BOOLEAN properties → a toggle per prop, resolved (instance value ⊕
    // def default) via the shared engine truth.
    const allDefs = defsOf(setNode ?? null);
    const booleans = allDefs
      .filter((d) => d.type === 'boolean')
      .map((def) => ({
        def: { id: def.id, name: def.name },
        value: resolveComponentPropertyValue(node, def.id, allDefs) === true,
      }));

    // CP-D — typed TEXT properties → a text input per prop, resolved (instance
    // value ⊕ def default) via the shared engine truth. Per-instance override.
    const texts = allDefs
      .filter((d) => d.type === 'text')
      .map((def) => {
        const resolved = resolveComponentPropertyValue(node, def.id, allDefs);
        return {
          def: { id: def.id, name: def.name },
          value: typeof resolved === 'string' ? resolved : '',
        };
      });

    // Is this instance a NESTED instance being AUTHORED inside a component
    // definition (an ancestor componentSet)? A placed instance on a page has no
    // enclosing set. CP-E splits the two: a nested instance offers "apply a swap
    // property" (bind its `mainComponent`); a placed instance offers the per-swap
    // component picker (choose the target).
    const virtualInstance = resolved.target.kind === 'instance-layer';
    const enclosing = virtualInstance
      ? null
      : findEnclosingComponentSet(node, (n) => getParent(n.id));

    // CP-E — INSTANCE_SWAP value pickers (placed instance): one component picker
    // per swap def, current value = resolved target set (instance value ⊕ default),
    // options = preferred sets first, then all sets.
    const swaps = !enclosing
      ? allDefs
          .filter((d) => d.type === 'instanceSwap')
          .map((def) => {
            const resolved = resolveComponentPropertyValue(
              node,
              def.id,
              allDefs,
            );
            return {
              def: { id: def.id, name: def.name },
              value: typeof resolved === 'string' ? resolved : '',
              options: swapOptionsFor(def, componentSets),
            };
          })
      : [];

    // CP-E — "Apply instance-swap property" (nested instance in a definition):
    // bind this nested instance's `mainComponent` to one of the enclosing set's
    // instanceSwap defs.
    const applySwapDefs = enclosing
      ? defsOf(enclosing.set)
          .filter((d) => d.type === 'instanceSwap')
          .map((d) => ({ id: d.id, name: d.name }))
      : [];
    const mainComponentRef = hasComponent(node, 'componentPropertyRefs')
      ? (node.components.componentPropertyRefs.mainComponent ?? null)
      : null;
    const setTypedProperty = (defId: string, value: string | boolean) => {
      const property = PROPERTY_TARGET.componentProperties.value(defId);
      edit('Set component property', ({ target }) =>
        createSetPropertyIntent(target, property, value),
      );
    };
    const setVirtualVariant = (nextVariantId: string) =>
      edit('Switch variant', ({ target }) =>
        createSwitchVariantIntent(target, nextVariantId),
      );
    const setAxis = (defId: string, value: string) => {
      if (nodeId !== null) {
        void setInstanceProperty({ instanceId: nodeId, defId, value });
        return;
      }
      if (!setNode || !hasComponent(setNode, 'componentSet')) return;
      const nextVariantId = resolveVariantId(
        axisDefs,
        { ...activeCoords, [defId]: value },
        variantNodes,
        setNode.components.componentSet.defaultVariantId || variantId,
      );
      setVirtualVariant(nextVariantId);
    };
    const switchVariant = (nextVariantId: string) => {
      if (nodeId !== null) {
        void switchInstanceVariant({
          instanceId: nodeId,
          variantId: nextVariantId,
        });
        return;
      }
      setVirtualVariant(nextVariantId);
    };
    const swapSource = (componentSetId: string) => {
      const targetSet = componentSets.find(({ id }) => id === componentSetId);
      if (!targetSet?.defaultVariantId) return;
      edit('Swap component', ({ target }) => [
        createSetPropertyIntent(
          target,
          PROPERTY_TARGET.instance.componentSetId,
          targetSet.id,
        ),
        createSetPropertyIntent(
          target,
          PROPERTY_TARGET.instance.variantId,
          targetSet.defaultVariantId,
        ),
      ]);
    };

    return {
      type: 'instance' as const,
      componentName: setNode?.name ?? 'Unknown',
      sourceOptions: virtualInstance
        ? componentSets.map(({ id, name }) => ({ value: id, label: name }))
        : [],
      componentSetId: node.components.instance.componentSetId,
      axes,
      booleans,
      texts,
      swaps,
      applySwapDefs,
      mainComponentRef,
      variants,
      variantId,
      setAxis,
      setBoolean: setTypedProperty,
      setText: setTypedProperty,
      setSwap: setTypedProperty,
      swapSource,
      bindMainComponent: (defId: string | null) =>
        nodeId === null
          ? undefined
          : setComponentPropertyRef({
              nodeId,
              field: 'mainComponent',
              defId,
            }),
      switchVariant,
      goToComponent: setNode?.id ?? null,
    };
  }

  if (hasComponent(node, 'componentSet')) {
    if (nodeId === null) return null;
    const variants = pageId
      ? doc.componentRegistry
          .getVariants({ pageId, nodeId })
          .map((variant) => ({ id: variant.id, name: variant.name }))
      : [];

    return {
      type: 'componentSet' as const,
      componentName: node.name,
      setId: nodeId,
      variants,
      addVariant: () => addVariant({ setId: nodeId }),
      rename: (name: string) => renameComponentNode({ nodeId, name }),
    };
  }

  if (hasComponent(node, 'componentVariant')) {
    if (nodeId === null) return null;
    const parent = getParent(nodeId);
    const parentSet =
      parent && hasComponent(parent, 'componentSet') ? parent : null;

    return {
      type: 'component' as const,
      variantName: node.name,
      parentSetId: parentSet?.id ?? null,
      addVariant: parentSet ? () => addVariant({ setId: parentSet.id }) : null,
      rename: (name: string) => renameComponentNode({ nodeId, name }),
    };
  }

  // A plain child node inside a component subtree — offer to bind its
  // visibility to one of the enclosing set's BOOLEAN properties (the
  // "Apply boolean property" affordance).
  const enclosing =
    nodeId === null
      ? null
      : findEnclosingComponentSet(node, (n) => getParent(n.id));
  if (nodeId !== null && enclosing) {
    const booleanDefs = defsOf(enclosing.set)
      .filter((d) => d.type === 'boolean')
      .map((d) => ({ id: d.id, name: d.name }));
    const visibleRef = hasComponent(node, 'componentPropertyRefs')
      ? (node.components.componentPropertyRefs.visible ?? null)
      : null;

    // CP-D — "Apply text property" is offered ONLY on a TEXT child (characters
    // binds text CONTENT). A `text` component marks the node as a text node.
    const textDefs = hasComponent(node, 'text')
      ? defsOf(enclosing.set)
          .filter((d) => d.type === 'text')
          .map((d) => ({ id: d.id, name: d.name }))
      : [];
    const charactersRef = hasComponent(node, 'componentPropertyRefs')
      ? (node.components.componentPropertyRefs.characters ?? null)
      : null;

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
    };
  }

  return null;
}
