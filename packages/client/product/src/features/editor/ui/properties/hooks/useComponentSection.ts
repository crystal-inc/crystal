import { useWorkspaceOperation } from '@/features/editor/core/hooks/useWorkspaceOperation';
import { useMemo } from 'react';
import { useSceneGraph } from '@/features/editor/core/hooks';
import { collectSceneTargetDependencies } from '@/features/editor/core/engine/sceneDependencies';
import { useSceneDependencyRevision } from '@/features/editor/core/hooks/sceneDependencies';
import type { BaseNode, ComponentPropertyDef } from '@repo/engine/nodes';
import { devTrace } from '@repo/shared';
import { hasComponent } from '@repo/engine/nodes';
import {
  findEnclosingComponentSet,
  componentNodeAddressKey,
  resolveComponentPropertyValue,
  readVariantProperties,
  type VariantAxisId,
} from '@repo/engine/scene';
import {
  componentSetsAround,
  createSetPropertyIntent,
  createSwitchComponentIntent,
  createSwitchVariantIntent,
} from '@repo/engine/operations';
import { addVariant as addVariantRaw } from '@/features/editor/core/operations/component-nodes/addVariant';
import { setInstanceProperty as setInstancePropertyRaw } from '@/features/editor/core/operations/component-nodes/setInstanceProperty';
import { setComponentPropertyRef as setComponentPropertyRefRaw } from '@/features/editor/core/operations/component-nodes/setComponentPropertyRef';
import { renameComponentNode as renameComponentNodeRaw } from '@/features/editor/core/operations/component-nodes/renameComponentNode';
import { switchInstanceVariant as switchInstanceVariantRaw } from '@/features/editor/core/operations/component-nodes/switchInstanceVariant';
import { createVariantProperties as createVariantPropertiesRaw } from '@/features/editor/core/operations/component-nodes/createVariantProperties';
import { setVariantPropertyValue as setVariantPropertyValueRaw } from '@/features/editor/core/operations/component-nodes/variantProperties';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { findScenePage } from '@/features/editor/core/engine/scenePage';
import type { WorkspaceDoc } from '@repo/workspace';
import { componentSetsThatWouldCycle } from '@repo/workspace/operations';
import { useEditSelection } from './useEditSelection';
import type { PropertyPanelSelection } from '../propertyPanelRegistry';
import { PROPERTY_TARGET } from '../propertyTargets';

/** All typed property defs on a set (empty if none / not a set). */
/** A component kept on an internal page (a library) has no main component to open. */
function isInternalPageId(doc: WorkspaceDoc, pageId: string): boolean {
  return !doc.getUserPages().some((page) => page.id === pageId);
}

function defsOf(setNode: BaseNode | null): ComponentPropertyDef[] {
  return setNode && hasComponent(setNode, 'componentPropertyDefs')
    ? setNode.components.componentPropertyDefs.definitions
    : [];
}

/** A set's variant properties as its variants have them; none for no set. */
function variantPropertiesOf(
  set: BaseNode | null | undefined,
  variants: readonly BaseNode[],
) {
  const component = set?.components.componentSet;
  return readVariantProperties(
    component?.variantAxes ?? [],
    variants,
    component?.defaultVariantId ?? '',
  );
}

/**
 * Options for an instanceSwap picker: the def's `preferredValues` componentSets
 * first (the conventional order), then every other set. Values are stable,
 * page-qualified source identities so same-id sets on different pages remain
 * distinct.
 * Unknown ids are dropped.
 */
function swapOptionsFor(
  def: ComponentPropertyDef,
  sets: {
    address: { pageId: string; nodeId: string };
    name: string;
  }[],
): { value: string; label: string; componentSetId: string }[] {
  const byId = new Map<string, typeof sets>();
  for (const set of sets) {
    const matches = byId.get(set.address.nodeId);
    if (matches) matches.push(set);
    else byId.set(set.address.nodeId, [set]);
  }
  const preferred = def.preferredValues ?? [];
  const seen = new Set<string>();
  const options: { value: string; label: string; componentSetId: string }[] =
    [];
  for (const id of preferred) {
    for (const set of byId.get(id) ?? []) {
      const value = componentNodeAddressKey(set.address);
      if (!seen.has(value)) {
        options.push({
          value,
          label: set.name,
          componentSetId: set.address.nodeId,
        });
        seen.add(value);
      }
    }
  }
  for (const s of sets) {
    const value = componentNodeAddressKey(s.address);
    if (!seen.has(value)) {
      options.push({
        value,
        label: s.name,
        componentSetId: s.address.nodeId,
      });
      seen.add(value);
    }
  }
  return options;
}

export function useComponentSection(selection: PropertyPanelSelection) {
  const addVariant = useWorkspaceOperation(addVariantRaw);
  const setInstanceProperty = useWorkspaceOperation(setInstancePropertyRaw);
  const setComponentPropertyRef = useWorkspaceOperation(
    setComponentPropertyRefRaw,
  );
  const renameComponentNode = useWorkspaceOperation(renameComponentNodeRaw);
  const switchInstanceVariant = useWorkspaceOperation(switchInstanceVariantRaw);
  const createVariantProperties = useWorkspaceOperation(
    createVariantPropertiesRaw,
  );
  const setVariantPropertyValue = useWorkspaceOperation(
    setVariantPropertyValueRaw,
  );
  const doc = useWorkspaceDoc();
  const graph = useSceneGraph();
  const edit = useEditSelection(selection.targets);
  const resolved =
    selection.targets.length === 1 ? selection.targets[0] : undefined;
  const address = resolved?.target;
  // The target's chain and source, every set's own record (an instance's swap
  // options) and the variants a set or variant lists beside it.
  const revision = useSceneDependencyRevision(
    doc,
    graph,
    selection.key,
    (dependencies, current) => {
      if (!address) return;
      collectSceneTargetDependencies(current, [address], dependencies);
      const node =
        address.kind === 'node'
          ? current.getNode(address.nodeId)
          : resolved?.node;
      // Only an instance lists every set (its swap options).
      if (node?.components.instance) dependencies.componentSetList = true;
      if (address.kind !== 'node') return;
      const setId = node?.components.componentSet
        ? node.id
        : node?.components.componentVariant
          ? node.parentId
          : null;
      if (setId === null || setId === undefined) return;
      dependencies.nodes.add(setId);
      dependencies.childLists.add(setId);
      for (const id of current.getChildIds(setId)) dependencies.nodes.add(id);
    },
    true,
  );
  // Reads bound to the revision, so a memoized read cannot outlive its scene.
  const getParent = useMemo(
    () => (id: string) => graph?.getParent(id) ?? null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [graph, revision],
  );
  const node = resolved?.node;

  if (!node || !resolved || !graph) return null;

  const pageId = findScenePage(doc, graph)?.id;
  const componentSets = doc.componentRegistry
    .getAllComponentSets()
    .flatMap(({ address, node: set }) =>
      hasComponent(set, 'componentSet')
        ? [
            {
              address,
              name: set.name,
              defaultVariantId: set.components.componentSet.defaultVariantId,
            },
          ]
        : [],
    );
  const nodeId =
    resolved.target.kind === 'node' ? resolved.target.nodeId : null;

  if (hasComponent(node, 'instance')) {
    const componentSetId = node.components.instance.componentSetId;
    const source = pageId
      ? doc.componentRegistry.resolveComponentSet({
          pageId,
          nodeId: componentSetId,
        })
      : undefined;
    const setNode = source?.node;
    const variantId = node.components.instance.variantId;
    const variantNodes = source
      ? doc.componentRegistry.getVariants(source.address)
      : [];
    const variants = variantNodes.map((variant) => ({
      id: variant.id,
      name: variant.name,
    }));

    // Variant axes are explicit persisted identity. Empty means the component
    // is intentionally axis-less and uses the flat variant selector.
    const {
      axes: axisDefs,
      valuesOf,
      variantFor,
    } = variantPropertiesOf(setNode, variantNodes);
    // The axis default stands in for a dangling variant reference.
    const activeValues = valuesOf(variantId) ?? {};

    const axes = axisDefs.map((def) => {
      return {
        def,
        value: activeValues[def.id] ?? def.defaultValue,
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

    // CP-D: typed TEXT properties → a text input per prop, resolved (instance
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

    // The components this instance, or a slot inside it, would show inside
    // themselves. The one it shows already is always listed.
    const refusedSets = (of: 'itself' | 'slots') =>
      pageId
        ? componentSetsThatWouldCycle(
            doc.componentRegistry,
            componentSetsAround({
              pageId,
              graph,
              components: doc.componentRegistry,
              resolved,
              of,
            }),
          )
        : new Set<string>();
    const swapDefs = enclosing
      ? []
      : allDefs.filter((def) => def.type === 'instanceSwap');
    const refusedInSlots =
      swapDefs.length > 0 ? refusedSets('slots') : new Set<string>();
    const refusedHere = refusedSets('itself');
    const shownSet = source ? componentNodeAddressKey(source.address) : '';

    // CP-E: INSTANCE_SWAP value pickers (placed instance): one component picker
    // per swap def, current value = resolved target set (instance value ⊕ default),
    // options = preferred sets first, then all other sets.
    const swaps = swapDefs.map((def) => {
      const resolved = resolveComponentPropertyValue(node, def.id, allDefs);
      const target =
        typeof resolved === 'string' && pageId
          ? doc.componentRegistry.resolveComponentSet({
              pageId,
              nodeId: resolved,
            })
          : undefined;
      const value = target ? componentNodeAddressKey(target.address) : '';
      return {
        def: { id: def.id, name: def.name },
        value,
        options: swapOptionsFor(def, componentSets).filter(
          (option) =>
            option.value === value || !refusedInSlots.has(option.value),
        ),
      };
    });

    const mainComponentRef = hasComponent(node, 'componentPropertyRefs')
      ? (node.components.componentPropertyRefs.mainComponent ?? null)
      : null;
    const isRefusedDefault = ({ defaultValue }: ComponentPropertyDef) => {
      const target =
        typeof defaultValue === 'string' && pageId
          ? doc.componentRegistry.resolveComponentSet({
              pageId,
              nodeId: defaultValue,
            })
          : undefined;
      return (
        target !== undefined &&
        refusedHere.has(componentNodeAddressKey(target.address))
      );
    };
    // CP-E: "Apply instance-swap property" (nested instance in a definition):
    // bind this nested instance's `mainComponent` to one of the enclosing set's
    // instanceSwap defs.
    const applySwapDefs = enclosing
      ? defsOf(enclosing.set)
          .filter(
            (d) =>
              d.type === 'instanceSwap' &&
              (d.id === mainComponentRef || !isRefusedDefault(d)),
          )
          .map((d) => ({ id: d.id, name: d.name }))
      : [];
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
    const setAxis = (axisId: VariantAxisId, value: string) => {
      if (nodeId !== null) {
        void setInstanceProperty({ instanceId: nodeId, defId: axisId, value });
        return;
      }
      setVirtualVariant(variantFor(variantId, { axisId, value }));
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
      const targetSet = componentSets.find(
        ({ address }) => componentNodeAddressKey(address) === componentSetId,
      );
      if (!targetSet?.defaultVariantId) return;
      edit('Swap component', ({ target }) =>
        createSwitchComponentIntent(target, {
          pageId: targetSet.address.pageId,
          componentSetId: targetSet.address.nodeId,
          variantId: targetSet.defaultVariantId,
        }),
      );
    };

    return {
      type: 'instance' as const,
      componentName: setNode?.name ?? 'Unknown',
      sourceOptions: componentSets
        .map(({ address, name }) => ({
          value: componentNodeAddressKey(address),
          label: name,
        }))
        .filter(({ value }) => value === shownSet || !refusedHere.has(value)),
      componentSetId: shownSet,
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
      setSwap: (defId: string, optionValue: string) => {
        const option = allDefs
          .filter((def) => def.id === defId && def.type === 'instanceSwap')
          .flatMap((def) => swapOptionsFor(def, componentSets))
          .find(({ value }) => value === optionValue);
        if (option) setTypedProperty(defId, option.componentSetId);
      },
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
      goToComponent:
        source && !isInternalPageId(doc, source.address.pageId)
          ? source.address
          : null,
    };
  }

  if (hasComponent(node, 'componentSet')) {
    if (nodeId === null) return null;
    const variantNodes = pageId
      ? doc.componentRegistry.getVariants({ pageId, nodeId })
      : [];
    const variants = variantNodes.map(({ id, name }) => ({ id, name }));
    const { axes } = variantPropertiesOf(node, variantNodes);

    return {
      type: 'componentSet' as const,
      componentName: node.name,
      setId: nodeId,
      variants,
      variantAxes: axes,
      createVariantProperties: () =>
        pageId ? createVariantProperties({ pageId, setId: nodeId }) : undefined,
      addVariant: () => addVariant({ setId: nodeId }),
      rename: (name: string) => renameComponentNode({ nodeId, name }),
    };
  }

  if (hasComponent(node, 'componentVariant')) {
    if (nodeId === null) return null;
    const parent = getParent(nodeId);
    const parentSet =
      parent && hasComponent(parent, 'componentSet') ? parent : null;
    devTrace('properties-panel.component-section', () => ({
      branch: 'variant',
      nodeId,
      parentId: parent?.id ?? null,
      parentIsSet: parentSet !== null,
      graphVersion: graph.getVersion(),
    }));

    const variantNodes =
      parentSet && pageId
        ? doc.componentRegistry.getVariants({ pageId, nodeId: parentSet.id })
        : [];
    const variants = variantNodes.map(({ id, name }) => ({ id, name }));

    const { axes, valuesOf } = variantPropertiesOf(parentSet, variantNodes);
    const own = valuesOf(nodeId) ?? {};

    return {
      type: 'component' as const,
      variantName: node.name,
      variantId: nodeId,
      variants,
      variantAxes: axes,
      values: own,
      // An instance's menus pick by values, so of two alike only one is reached.
      sharesValues:
        axes.length > 0 &&
        variantNodes.some(
          (variant) =>
            variant.id !== nodeId &&
            axes.every(({ id }) => valuesOf(variant.id)?.[id] === own[id]),
        ),
      setValue: (axisId: VariantAxisId, value: string) =>
        setVariantPropertyValue({ variantId: nodeId, axisId, value }),
      parentSetId: parentSet?.id ?? null,
      addVariant: parentSet ? () => addVariant({ setId: parentSet.id }) : null,
      rename: (name: string) => renameComponentNode({ nodeId, name }),
    };
  }

  // A plain child node inside a component subtree: offer to bind its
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

    // CP-D: "Apply text property" is offered ONLY on a TEXT child (characters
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
