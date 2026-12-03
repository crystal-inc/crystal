/**
 * A write that changes which source a slot renders (a swap, a variant switch,
 * a property value or default, a slot binding) moves the Token Theme chain of
 * every layer drawn through it, exactly as a Theme override does.
 */
import type { PlannedEditIntent } from '@repo/engine/operations';
import type { NodeComponents } from '@repo/engine/nodes';
import type { PropertySourceResult } from '@repo/engine/tokens';
import type { ValueSourceWorkspace } from '../../design-document/WorkspaceSceneView';
import type { WorkspaceMutationContext } from '../../mutations/WorkspaceMutationContext';
import {
  consumersInTokenThemeScope,
  propagateConsumerValueSources,
  type ValueSourcePropagationOptions,
} from './propagateValueSources';

/** Components whose value picks the source a slot or instance renders. */
export const COMPONENT_SOURCE_COMPONENTS: ReadonlySet<string> = new Set([
  'instance',
  'componentProperties',
  'componentPropertyDefs',
  'componentPropertyRefs',
]);

/**
 * Whether writing component `key` from `before` to `after` changes what some
 * slot renders. Of a set's own component only its default variant does: it is
 * what a slot swapped to the set draws; its axes are names.
 */
export function writesComponentSource(
  key: string,
  before: NodeComponents,
  after: NodeComponents,
): boolean {
  if (key === 'componentSet') return before.componentSet?.defaultVariantId !== after.componentSet?.defaultVariantId;
  return COMPONENT_SOURCE_COMPONENTS.has(key);
}

/** The nodes whose rendered source a batch of planned edits can change. */
export function componentSourceScopeRoots(plans: readonly PlannedEditIntent[]): string[] {
  const roots = new Set<string>();
  for (const { property, write } of plans) {
    if (write.kind === 'instance-source-switch') roots.add(write.rootInstanceId);
    else if (property.kind === 'component-field' && COMPONENT_SOURCE_COMPONENTS.has(property.component))
      roots.add(write.kind === 'instance-property-override' ? write.instanceId : write.nodeId);
  }
  return [...roots];
}

/** Re-resolve every consumer drawn through `roots` after their source changed in this action. */
export function settleComponentSourceScope(
  doc: ValueSourceWorkspace,
  mutation: WorkspaceMutationContext,
  roots: readonly { readonly pageId: string; readonly nodeId: string }[],
  options: ValueSourcePropagationOptions = {},
): readonly PropertySourceResult[] {
  if (roots.length === 0) return [];
  return propagateConsumerValueSources(doc, mutation, consumersInTokenThemeScope(doc, roots), options);
}
