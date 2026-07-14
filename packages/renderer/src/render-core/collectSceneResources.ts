import {
  createNativeSceneResourceBundle,
  type NativeSceneFontResourceV1,
  type NativeSceneNodeSnapshot,
  type NativeSceneResourceBundleV1,
  type NativeSceneSnapshotV1,
} from '@repo/engine/serialization';
import {
  DEFAULT_FONT_FAMILY,
  DEFAULT_FONT_WEIGHT,
  DEFAULT_ITALIC,
} from '@repo/engine/nodes';
import { findReferences, forEachSource, type AnyVariableValue } from '@repo/engine/variables';
import type { SceneRasterizerDiagnostic } from './SceneRasterizer';

export interface CollectedSceneResources {
  readonly nodeIds: readonly string[];
  readonly resources: NativeSceneResourceBundleV1;
  readonly diagnostics: readonly SceneRasterizerDiagnostic[];
}

interface FontTuple { family: string; weight: number; italic: boolean }

function fontKey(tuple: FontTuple): string {
  return `${tuple.family}\u0000${tuple.weight}\u0000${tuple.italic ? 1 : 0}`;
}

function collectFonts(value: unknown, inherited: FontTuple, out: Map<string, FontTuple>): void {
  if (!value || typeof value !== 'object') return;
  const node = value as Record<string, unknown>;
  let tuple = inherited;
  if (node.type === 'text') {
    tuple = { ...inherited };
    for (const rawMark of Array.isArray(node.marks) ? node.marks : []) {
      const mark = rawMark as Record<string, unknown>;
      const attrs = mark.attrs as Record<string, unknown> | undefined;
      const markValue = attrs?.value;
      if (mark.type === 'fontFamily' && typeof markValue === 'string' && markValue.length > 0) tuple.family = markValue;
      if (mark.type === 'fontWeight' && typeof markValue === 'number') tuple.weight = markValue;
      if (mark.type === 'fontStyle') tuple.italic = markValue === 'italic';
    }
    out.set(fontKey(tuple), tuple);
  }
  for (const child of Array.isArray(node.content) ? node.content : []) collectFonts(child, tuple, out);
}

function definitionsOf(node: NativeSceneNodeSnapshot | undefined) {
  return node?.components.componentPropertyDefs?.definitions ?? [];
}

function isComponent(node: NativeSceneNodeSnapshot): boolean {
  return node.components.component?.isComponent === true;
}

function definitionOwnerOf(
  start: NativeSceneNodeSnapshot,
  definitionId: string,
  byId: ReadonlyMap<string, NativeSceneNodeSnapshot>,
): NativeSceneNodeSnapshot | undefined {
  let current: NativeSceneNodeSnapshot | undefined = start;
  while (current) {
    if (
      (isComponent(current) || !!current.components.componentSet) &&
      definitionsOf(current).some(({ id }) => id === definitionId)
    )
      return current;
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  const detached = [...byId.values()].filter(
    (candidate) =>
      (isComponent(candidate) || !!candidate.components.componentSet) &&
      definitionsOf(candidate).some(({ id }) => id === definitionId),
  );
  return detached.length === 1 ? detached[0] : undefined;
}

function referencedNodeIds(
  node: NativeSceneNodeSnapshot,
  byId: ReadonlyMap<string, NativeSceneNodeSnapshot>,
): string[] {
  const out = new Set<string>();
  const { instance, componentSet, componentPropertyDefs, componentProperties, componentPropertyRefs } = node.components;
  if (instance) { out.add(instance.mainComponentId); out.add(instance.activeVariantId); }
  if (componentSet) out.add(componentSet.defaultVariantId);
  for (const definition of componentPropertyDefs?.definitions ?? []) {
    if (definition.type !== 'instanceSwap') continue;
    out.add(definition.defaultValue as string);
    for (const id of definition.preferredValues ?? []) out.add(id);
  }
  for (const definitionId of Object.values(componentPropertyRefs ?? {})) {
    const owner = definitionOwnerOf(node, definitionId, byId);
    if (owner && owner.id !== node.id) out.add(owner.id);
  }
  if (instance && componentProperties) {
    const main = byId.get(instance.mainComponentId);
    const owner = main?.components.componentPropertyDefs ? main : main?.parentId ? byId.get(main.parentId) : undefined;
    for (const definition of definitionsOf(owner)) {
      if (definition.type !== 'instanceSwap') continue;
      const target = componentProperties.values[definition.id] ?? definition.defaultValue;
      if (typeof target === 'string') out.add(target);
    }
  }
  return [...out];
}

function imageRefs(node: NativeSceneNodeSnapshot): string[] {
  const out = new Set<string>();
  if (node.components.image?.src) out.add(node.components.image.src);
  for (const item of [
    ...(node.components.fills?.fills ?? []),
    ...(node.components.strokes?.strokes ?? []),
  ]) if (item.paint.type === 'image') out.add(item.paint.imageHash);
  return [...out];
}

function variableRefs(node: NativeSceneNodeSnapshot): string[] {
  const out = new Set<string>();
  for (const source of Object.values(node.components.valueSources?.sources ?? {})) {
    for (const path of findReferences(source.source)) out.add(path);
  }
  return [...out];
}

function variableDependencies(value: unknown): string[] {
  const out = new Set<string>();
  forEachSource(value as AnyVariableValue, (source) => {
    for (const path of findReferences(source)) out.add(path);
  });
  return [...out];
}

/** Pure, registry-free discovery for the locked candidate-render snapshot. */
export function collectSceneResources(
  snapshot: NativeSceneSnapshotV1,
  bundle: NativeSceneResourceBundleV1,
): CollectedSceneResources {
  const byId = new Map(snapshot.nodes.map((item) => [item.id, item]));
  const children = new Map<string, string[]>();
  for (const item of snapshot.nodes) if (item.parentId) {
    const ids = children.get(item.parentId) ?? [];
    ids.push(item.id);
    children.set(item.parentId, ids);
  }
  for (const ids of children.values()) ids.sort();
  const ordered: string[] = [];
  const seen = new Set<string>();
  const visit = (id: string): void => {
    if (seen.has(id)) return;
    const item = byId.get(id);
    if (!item) return;
    seen.add(id);
    ordered.push(id);
    for (const child of children.get(id) ?? []) visit(child);
    for (const reference of referencedNodeIds(item, byId)) visit(reference);
  };
  for (const id of [...snapshot.rootIds].sort()) visit(id);

  const fonts = new Map<string, FontTuple>();
  const images = new Set<string>();
  const variablePaths = new Set<string>();
  const overrideModes: { collectionId: string; modeId: string; nodeId: string }[] = [];
  for (const id of ordered) {
    const item = byId.get(id)!;
    if (item.components.text)
      collectFonts(item.components.text.doc, {
        family: DEFAULT_FONT_FAMILY,
        weight: DEFAULT_FONT_WEIGHT,
        italic: DEFAULT_ITALIC,
      }, fonts);
    imageRefs(item).forEach((image) => images.add(image));
    variableRefs(item).forEach((path) => variablePaths.add(path));
    for (const [collectionId, modeId] of Object.entries(item.components.variableModeOverrides?.overrides ?? {}))
      overrideModes.push({ collectionId, modeId, nodeId: item.id });
  }

  const diagnostics: SceneRasterizerDiagnostic[] = [];
  const selectedFonts: NativeSceneFontResourceV1[] = [];
  for (const tuple of [...fonts.values()].sort((a, b) =>
    fontKey(a) < fontKey(b) ? -1 : fontKey(a) > fontKey(b) ? 1 : 0,
  )) {
    const matches = bundle.fonts.filter((font) =>
      font.family === tuple.family && font.weight === tuple.weight && (font.style === 'italic') === tuple.italic,
    );
    if (matches.length === 0) diagnostics.push({ code: 'missing-resource', resourceKind: 'font', id: fontKey(tuple) });
    else selectedFonts.push(matches[0]!);
  }
  const selectedImages = bundle.images.filter(({ id }) => images.has(id));
  for (const id of [...images].sort())
    if (!bundle.images.some((image) => image.id === id))
      diagnostics.push({ code: 'missing-resource', resourceKind: 'image', id });

  const selectedSetIds = new Set<string>();
  const selectedModeIds = new Set<string>();
  const selectedCollectionIds = new Set<string>();
  const modeById = new Map(bundle.variableModes.map((mode) => [mode.id, mode]));
  const collectionById = new Map(bundle.variableCollections.map((collection) => [collection.id, collection]));
  const setById = new Map(bundle.variableSets.map((set) => [set.id, set]));
  const addMissing = (
    resourceKind: 'variable' | 'variable-set' | 'variable-mode' | 'variable-collection',
    id: string,
    referencedBy?: string,
  ): void => {
    if (!diagnostics.some((item) =>
      item.code === 'missing-resource' && item.resourceKind === resourceKind && item.id === id,
    )) diagnostics.push({ code: 'missing-resource', resourceKind, id, referencedBy });
  };
  for (const { collectionId, modeId, nodeId } of overrideModes) {
    const collection = collectionById.get(collectionId);
    if (!collection) addMissing('variable-collection', collectionId, nodeId);
    else {
      selectedCollectionIds.add(collectionId);
      if (!collection.modeIds.includes(modeId)) addMissing('variable-mode', modeId, nodeId);
    }
    if (!modeById.has(modeId)) {
      if (collection?.modeIds.includes(modeId)) addMissing('variable-mode', modeId, nodeId);
    } else selectedModeIds.add(modeId);
  }

  const pendingPaths = [...variablePaths];
  const visitedPaths = new Set<string>();
  let changed = true;
  while (changed || pendingPaths.length > 0) {
    changed = false;
    while (pendingPaths.length > 0) {
      const path = pendingPaths.shift()!;
      if (visitedPaths.has(path)) continue;
      visitedPaths.add(path);
      const owners = bundle.variableSets.filter((set) => Object.hasOwn(set.variables, path));
      if (owners.length === 0) {
        addMissing('variable', path);
        continue;
      }
      for (const owner of owners) {
        if (selectedSetIds.has(owner.id)) continue;
        selectedSetIds.add(owner.id);
        for (const variable of Object.values(owner.variables))
          pendingPaths.push(...variableDependencies(variable.value));
        changed = true;
      }
    }
    for (const mode of bundle.variableModes) {
      if (mode.selectedSets.some(({ setId }) => selectedSetIds.has(setId)) && !selectedModeIds.has(mode.id)) {
        selectedModeIds.add(mode.id);
        changed = true;
      }
      if (selectedModeIds.has(mode.id)) {
        for (const { setId } of mode.selectedSets) {
          if (!setById.has(setId)) addMissing('variable-set', setId, mode.id);
          else if (!selectedSetIds.has(setId)) {
            selectedSetIds.add(setId);
            for (const variable of Object.values(setById.get(setId)!.variables))
              pendingPaths.push(...variableDependencies(variable.value));
            changed = true;
          }
        }
      }
    }
    for (const collection of bundle.variableCollections) {
      if (collection.modeIds.some((id) => selectedModeIds.has(id)) && !selectedCollectionIds.has(collection.id)) {
        selectedCollectionIds.add(collection.id);
        changed = true;
      }
      if (selectedCollectionIds.has(collection.id)) {
        for (const modeId of collection.modeIds) {
          if (!modeById.has(modeId)) addMissing('variable-mode', modeId, collection.id);
          else if (!selectedModeIds.has(modeId)) {
            selectedModeIds.add(modeId);
            changed = true;
          }
        }
      }
    }
  }
  const selectedSets = bundle.variableSets.filter(({ id }) => selectedSetIds.has(id));
  const selectedModes = bundle.variableModes.filter(
    (mode) => selectedModeIds.has(mode.id) && mode.selectedSets.every(({ setId }) => setById.has(setId)),
  );
  const validModeIds = new Set(selectedModes.map(({ id }) => id));
  const selectedCollections = bundle.variableCollections.filter(
    (collection) => selectedCollectionIds.has(collection.id) && collection.modeIds.every((id) => validModeIds.has(id)),
  );
  const validCollectionIds = new Set(selectedCollections.map(({ id }) => id));
  const selectedActive = bundle.activeVariableModes.filter(
    ({ collectionId, modeId }) => validCollectionIds.has(collectionId) && validModeIds.has(modeId),
  );

  return {
    nodeIds: ordered,
    resources: createNativeSceneResourceBundle({
      schemaVersion: 1,
      fonts: selectedFonts,
      images: selectedImages,
      variableSets: selectedSets,
      variableModes: selectedModes,
      variableCollections: selectedCollections,
      activeVariableModes: selectedActive,
    }),
    diagnostics,
  };
}
