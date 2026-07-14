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
      if (mark.type === 'fontFamily' && typeof markValue === 'string') tuple.family = markValue;
      if (mark.type === 'fontWeight' && typeof markValue === 'number') tuple.weight = markValue;
      if (mark.type === 'fontStyle') tuple.italic = markValue === 'italic';
    }
    out.set(fontKey(tuple), tuple);
  }
  for (const child of Array.isArray(node.content) ? node.content : []) collectFonts(child, tuple, out);
}

function referencedNodeIds(node: NativeSceneNodeSnapshot): string[] {
  const out = new Set<string>();
  const { instance, componentSet, componentPropertyDefs, componentProperties } = node.components;
  if (instance) { out.add(instance.mainComponentId); out.add(instance.activeVariantId); }
  if (componentSet) out.add(componentSet.defaultVariantId);
  for (const definition of componentPropertyDefs?.definitions ?? []) {
    if (definition.type !== 'instanceSwap') continue;
    out.add(definition.defaultValue as string);
    for (const id of definition.preferredValues ?? []) out.add(id);
  }
  for (const value of Object.values(componentProperties?.values ?? {}))
    if (typeof value === 'string') out.add(value);
  return [...out].sort();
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
    const match = /^\{([^{}]+)\}$/.exec(source.source);
    if (match?.[1]) out.add(match[1]);
  }
  return [...out];
}

function variableDependencies(source: string): string[] {
  const out = new Set<string>();
  for (const match of source.matchAll(/\{([^{}]+)\}/g)) if (match[1]) out.add(match[1]);
  return [...out];
}

/** Pure, registry-free discovery for the locked candidate-render snapshot. */
export function collectSceneResources(
  snapshot: NativeSceneSnapshotV1,
  bundle: NativeSceneResourceBundleV1,
  rootIds: readonly string[] = snapshot.rootIds,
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
    for (const reference of referencedNodeIds(item)) visit(reference);
  };
  for (const id of [...rootIds].sort()) visit(id);

  const fonts = new Map<string, FontTuple>();
  const images = new Set<string>();
  const variablePaths = new Set<string>();
  const overrideModes = new Map<string, string>();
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
      overrideModes.set(collectionId, modeId);
  }

  const diagnostics: SceneRasterizerDiagnostic[] = [];
  const selectedFonts: NativeSceneFontResourceV1[] = [];
  for (const tuple of [...fonts.values()].sort((a, b) => fontKey(a).localeCompare(fontKey(b)))) {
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
  const pendingPaths = [...variablePaths];
  const visitedPaths = new Set<string>();
  while (pendingPaths.length > 0) {
    const path = pendingPaths.shift()!;
    if (visitedPaths.has(path)) continue;
    visitedPaths.add(path);
    const sets = bundle.variableSets.filter((set) => Object.hasOwn(set.variables, path));
    if (sets.length === 0) {
      diagnostics.push({ code: 'missing-resource', resourceKind: 'variable', id: path });
      continue;
    }
    for (const set of sets) {
      selectedSetIds.add(set.id);
      const source = set.variables[path]?.value.source;
      if (source) pendingPaths.push(...variableDependencies(source));
    }
  }
  const selectedModeIds = new Set<string>(overrideModes.values());
  const selectedCollectionIds = new Set<string>(overrideModes.keys());
  let changed = true;
  while (changed) {
    changed = false;
    for (const mode of bundle.variableModes) {
      if (mode.selectedSets.some(({ setId }) => selectedSetIds.has(setId)) && !selectedModeIds.has(mode.id)) {
        selectedModeIds.add(mode.id);
        changed = true;
      }
      if (selectedModeIds.has(mode.id)) {
        for (const { setId } of mode.selectedSets) if (!selectedSetIds.has(setId)) {
          selectedSetIds.add(setId);
          changed = true;
        }
      }
    }
    for (const collection of bundle.variableCollections) {
      if (collection.modeIds.some((id) => selectedModeIds.has(id)) && !selectedCollectionIds.has(collection.id)) {
        selectedCollectionIds.add(collection.id);
        changed = true;
      }
      if (selectedCollectionIds.has(collection.id)) {
        for (const modeId of collection.modeIds) if (!selectedModeIds.has(modeId)) {
          selectedModeIds.add(modeId);
          changed = true;
        }
      }
    }
    for (const set of bundle.variableSets) {
      if (!selectedSetIds.has(set.id)) continue;
      for (const variable of Object.values(set.variables)) {
        const source = variable.value.source;
        if (typeof source !== 'string') continue;
        for (const path of variableDependencies(source)) {
          for (const owner of bundle.variableSets.filter((candidate) => Object.hasOwn(candidate.variables, path))) {
            if (!selectedSetIds.has(owner.id)) {
              selectedSetIds.add(owner.id);
              changed = true;
            }
          }
        }
      }
    }
  }
  const selectedSets = bundle.variableSets.filter(({ id }) => selectedSetIds.has(id));
  const selectedModes = bundle.variableModes.filter(({ id }) => selectedModeIds.has(id));
  const selectedCollections = bundle.variableCollections.filter(({ id }) => selectedCollectionIds.has(id));
  const selectedActive = bundle.activeVariableModes.filter(({ collectionId, modeId }) =>
    selectedCollectionIds.has(collectionId) && selectedModeIds.has(modeId),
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
