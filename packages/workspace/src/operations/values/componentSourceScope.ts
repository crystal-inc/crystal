/**
 * A write that changes which source a slot renders (a swap, a variant switch,
 * a swap property's value or default, a slot binding) moves the Token Theme
 * chain of every layer drawn through it, exactly as a Theme override does.
 * This module decides which writes do; callers hand it what they wrote.
 */
import type { PlannedEditIntent } from '@repo/engine/operations';
import type { InstancePropertyOverride, SceneGraphLike } from '@repo/engine/scene';
import type { NodeComponents } from '@repo/engine/nodes';
import type { PropertySourceResult } from '@repo/engine/tokens';
import type { ValueSourceWorkspace, WorkspaceSceneView } from '../../design-document/WorkspaceSceneView';
import type { WorkspaceMutationContext } from '../../mutations/WorkspaceMutationContext';
import {
  consumersInTokenThemeScope,
  propagateConsumerValueSources,
  type ValueSourcePropagationOptions,
} from './propagateValueSources';

/** Components whose value can pick the source a slot or instance renders. */
export const COMPONENT_SOURCE_COMPONENTS: ReadonlySet<string> = new Set([
  'instance',
  'componentProperties',
  'componentPropertyDefs',
  'componentPropertyRefs',
]);

/** One component written on one node, with the node's components around it. */
export interface ComponentSourceWrite {
  readonly pageId: string;
  readonly nodeId: string;
  readonly component: string;
  readonly before: NodeComponents | undefined;
  readonly after: NodeComponents | undefined;
}

/**
 * Whether a write changes what some slot renders, or the Theme an instance
 * layer is drawn under:
 * - a set's default variant (what a slot swapped to the set draws), never its axes;
 * - an instance's set or variant;
 * - a slot's `mainComponent` property binding, never its text or visibility ones;
 * - a swap property's default on a set;
 * - a property value that names a component set before or after (a swap);
 *   text and boolean values never do;
 * - an instance override of any of these, or of a layer's Theme.
 */
export function writesComponentSource(doc: WorkspaceSceneView, write: ComponentSourceWrite): boolean {
  const { before, after } = write;
  switch (write.component) {
    case 'componentSet':
      return before?.componentSet?.defaultVariantId !== after?.componentSet?.defaultVariantId;
    case 'instance':
      return (
        before?.instance?.componentSetId !== after?.instance?.componentSetId ||
        before?.instance?.variantId !== after?.instance?.variantId
      );
    case 'componentPropertyRefs':
      return before?.componentPropertyRefs?.mainComponent !== after?.componentPropertyRefs?.mainComponent;
    case 'componentPropertyDefs':
      return swapDefaults(before) !== swapDefaults(after);
    case 'componentProperties': {
      const was = before?.componentProperties?.values ?? {};
      const is = after?.componentProperties?.values ?? {};
      for (const id of new Set([...Object.keys(was), ...Object.keys(is)]))
        if (was[id] !== is[id] && (namesComponentSet(doc, was[id]) || namesComponentSet(doc, is[id]))) return true;
      return false;
    }
    case 'instanceOverrides':
      return sourceOverrides(doc, before) !== sourceOverrides(doc, after);
    default:
      return false;
  }
}

/** The nodes among `writes` whose rendered source changed. */
export function componentSourceScopeRoots(
  doc: WorkspaceSceneView,
  writes: Iterable<ComponentSourceWrite>,
): { pageId: string; nodeId: string }[] {
  const roots = new Map<string, { pageId: string; nodeId: string }>();
  for (const write of writes)
    if (writesComponentSource(doc, write))
      roots.set(`${write.pageId}\u0000${write.nodeId}`, { pageId: write.pageId, nodeId: write.nodeId });
  return [...roots.values()];
}

/**
 * The component writes a batch of planned edits makes, read against `graph`
 * BEFORE they are applied. A source switch always changes a source.
 */
export function componentSourceWritesOfPlans(
  pageId: string,
  graph: SceneGraphLike,
  plans: readonly PlannedEditIntent[],
): ComponentSourceWrite[] {
  const writes: ComponentSourceWrite[] = [];
  for (const { property, write, effectiveNode } of plans) {
    if (write.kind === 'instance-source-switch') {
      const before = graph.getNode(write.rootInstanceId)?.components;
      if (!before) continue;
      const instance = before.instance && {
        ...before.instance,
        componentSetId: write.rootComponentSetId ?? before.instance.componentSetId,
        variantId: write.rootVariantId ?? before.instance.variantId,
      };
      const after = { ...before, ...(instance ? { instance } : {}), instanceOverrides: { properties: [...write.overrides] } };
      for (const component of ['instance', 'instanceOverrides'])
        writes.push({ pageId, nodeId: write.rootInstanceId, component, before, after });
      continue;
    }
    if (property.kind !== 'component-field' || !COMPONENT_SOURCE_COMPONENTS.has(property.component)) continue;
    if (write.kind === 'instance-property-override') {
      const before = graph.getNode(write.instanceId)?.components;
      const after = before && { ...before, instanceOverrides: { properties: [...write.properties] } };
      writes.push({ pageId, nodeId: write.instanceId, component: 'instanceOverrides', before, after });
    } else if (write.kind === 'node-property') {
      writes.push({
        pageId,
        nodeId: write.nodeId,
        component: property.component,
        before: graph.getNode(write.nodeId)?.components,
        after: effectiveNode.components,
      });
    }
  }
  return writes;
}

/** Re-resolve every consumer drawn through `roots`, whose source changed in this action. */
export function settleComponentSourceScope(
  doc: ValueSourceWorkspace,
  mutation: WorkspaceMutationContext,
  roots: readonly { readonly pageId: string; readonly nodeId: string }[],
  options: ValueSourcePropagationOptions = {},
): readonly PropertySourceResult[] {
  if (roots.length === 0) return [];
  return propagateConsumerValueSources(doc, mutation, consumersInTokenThemeScope(doc, roots), options);
}

/** Settle the layers drawn through those of `writes` that changed a source; nothing for the rest. */
export function settleComponentSourceWrites(
  doc: ValueSourceWorkspace,
  mutation: WorkspaceMutationContext,
  writes: Iterable<ComponentSourceWrite>,
  options: ValueSourcePropagationOptions = {},
): readonly PropertySourceResult[] {
  return settleComponentSourceScope(doc, mutation, componentSourceScopeRoots(doc, writes), options);
}

function swapDefaults(components: NodeComponents | undefined): string {
  const defaults: [string, unknown][] = [];
  for (const def of components?.componentPropertyDefs?.definitions ?? [])
    if (def.type === 'instanceSwap') defaults.push([def.id, def.defaultValue]);
  return JSON.stringify(defaults.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/** The overrides of `components` that pick a slot's source or a layer's Theme, canonically. */
function sourceOverrides(doc: WorkspaceSceneView, components: NodeComponents | undefined): string {
  const entries: string[] = [];
  for (const override of components?.instanceOverrides?.properties ?? [])
    if (isSourceOverride(doc, override)) entries.push(JSON.stringify([override.layerPath, override.property, override.value]));
  return JSON.stringify(entries.sort());
}

function isSourceOverride(doc: WorkspaceSceneView, { property, value }: InstancePropertyOverride): boolean {
  if (property.kind !== 'component-field') return false;
  switch (property.component) {
    case 'themeOverrides':
    case 'instance':
    case 'componentSet':
      return true;
    case 'componentPropertyRefs':
      return property.path[0] === undefined || property.path[0] === 'mainComponent';
    case 'componentProperties':
      return value.kind !== 'value' || namesComponentSet(doc, value.value) ||
        (value.value !== null && typeof value.value === 'object' &&
          Object.values(value.value).some((entry) => namesComponentSet(doc, entry)));
    default:
      return false;
  }
}

/** A swap value names a component set; a text value naming one too is read as a swap (a miss, not an error). */
function namesComponentSet(doc: WorkspaceSceneView, value: unknown): boolean {
  if (typeof value !== 'string') return false;
  for (const page of doc.getPages()) if (page.sceneGraph.getNode(value)?.components.componentSet) return true;
  return false;
}
