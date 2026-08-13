import type { WorkspaceDoc } from '@repo/workspace';
import type { PropertyTarget } from '@repo/engine/nodes';
import {
  instanceOverrideGroupKey,
  listInstancePropertyOverridesAtPath,
  listInstanceOverrideGroups,
  type InstanceOverrideGroup,
  type ResolvedSceneTarget,
  type SceneTarget,
} from '@repo/engine/scene';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useResolvedSceneTargets } from './useSelectedScene';

export interface InstanceOverrideRow {
  readonly key: string;
  readonly group: InstanceOverrideGroup;
  readonly label: string;
}

export interface InstanceOverrideRowsState {
  readonly rows: readonly InstanceOverrideRow[];
  readonly hasOverrides: boolean;
}

const COLLECTION_LABELS = {
  fills: 'Fill',
  strokes: 'Stroke',
  effects: 'Effects',
} as const;

function humanize(value: string): string {
  const words = value
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[-_]+/g, ' ')
    .trim()
    .toLowerCase();
  return words.length === 0
    ? 'Property'
    : words[0]!.toUpperCase() + words.slice(1);
}

function propertyLabel(property: PropertyTarget): string {
  switch (property.kind) {
    case 'node-field':
      return humanize(property.field);
    case 'component-field':
      return humanize(String(property.path.at(-1) ?? property.component));
    case 'collection-item-field':
      return `${humanize(property.component.slice(0, -1))} ${humanize(
        String('subField' in property ? property.subField : property.field),
      ).toLowerCase()}`;
    case 'text-field':
      return humanize(property.field);
  }
}

function componentPropertyLabel(
  doc: WorkspaceDoc,
  pageId: string,
  resolved: ResolvedSceneTarget,
  definitionId: string,
): string {
  const instance = resolved.node.components.instance;
  if (!instance) return humanize(definitionId);
  const componentSet = doc.componentIndex.resolveComponentSet({
    pageId,
    nodeId: instance.componentSetId,
  })?.node;
  const definition =
    componentSet?.components.componentPropertyDefs?.definitions.find(
      ({ id }) => id === definitionId,
    );
  return definition?.name ?? humanize(definitionId);
}

function groupLabel(
  doc: WorkspaceDoc,
  pageId: string,
  resolved: ResolvedSceneTarget,
  group: InstanceOverrideGroup,
): string {
  switch (group.kind) {
    case 'size':
      return 'Size';
    case 'collection':
      return COLLECTION_LABELS[group.collection];
    case 'component-property':
      return componentPropertyLabel(doc, pageId, resolved, group.definitionId);
    case 'property':
      return propertyLabel(group.property);
  }
}

/** Reactive Product rows for exact instance roots or logical descendants. */
export function useInstanceOverrideRows(
  sceneTargets: readonly SceneTarget[],
): InstanceOverrideRowsState {
  const doc = useWorkspaceDoc();
  const { targets, pageId } = useResolvedSceneTargets(sceneTargets);
  if (!pageId) return { rows: [], hasOverrides: false };

  const rows = new Map<string, InstanceOverrideRow>();
  let hasOverrides = false;
  for (const resolved of targets) {
    const overrides =
      resolved.rootInstance?.components.instanceOverrides?.properties;
    if (!overrides) continue;
    if (
      listInstancePropertyOverridesAtPath(
        overrides,
        resolved.layerPath,
        'subtree',
      ).length > 0
    ) {
      hasOverrides = true;
    }
    for (const group of listInstanceOverrideGroups(
      overrides,
      resolved.layerPath,
    )) {
      const key = instanceOverrideGroupKey(group);
      if (!rows.has(key)) {
        rows.set(key, {
          key,
          group,
          label: groupLabel(doc, pageId, resolved, group),
        });
      }
    }
  }
  return { rows: [...rows.values()], hasOverrides };
}
