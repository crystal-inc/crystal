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

export interface SceneResourceCollectionMetrics {
  nodeDequeues: number;
  definitionOwnerLookups: number;
  variableOwnerLookups: number;
  dependencyDequeues: number;
  definitionOwnerCandidateSetBuilds?: number;
}

interface FontTuple { family: string; weight: number; italic: boolean }

function fontDiagnosticId(tuple: FontTuple): string {
  return `${tuple.family}\u0000${tuple.weight}\u0000${tuple.italic ? 1 : 0}`;
}

type FontTupleIndex<T> = Map<string, Map<number, Map<boolean, T>>>;

function getFontTuple<T>(index: FontTupleIndex<T>, tuple: FontTuple): T | undefined {
  return index.get(tuple.family)?.get(tuple.weight)?.get(tuple.italic);
}

function setFontTuple<T>(index: FontTupleIndex<T>, tuple: FontTuple, value: T): void {
  const weights = index.get(tuple.family) ?? new Map<number, Map<boolean, T>>();
  const styles = weights.get(tuple.weight) ?? new Map<boolean, T>();
  styles.set(tuple.italic, value);
  weights.set(tuple.weight, styles);
  index.set(tuple.family, weights);
}

function fontTupleValues<T>(index: FontTupleIndex<T>): T[] {
  return [...index.values()].flatMap((weights) =>
    [...weights.values()].flatMap((styles) => [...styles.values()]),
  );
}

function compareFontTuples(left: FontTuple, right: FontTuple): number {
  return compareCodeUnits(left.family, right.family) ||
    left.weight - right.weight ||
    Number(left.italic) - Number(right.italic);
}

function collectFonts(value: unknown, inherited: FontTuple, out: FontTupleIndex<FontTuple>): void {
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
    setFontTuple(out, tuple, tuple);
  }
  for (const child of Array.isArray(node.content) ? node.content : []) collectFonts(child, tuple, out);
}

function definitionsOf(node: NativeSceneNodeSnapshot | undefined) {
  return node?.components.componentPropertyDefs?.definitions ?? [];
}

function isComponent(node: NativeSceneNodeSnapshot): boolean {
  return node.components.component?.isComponent === true;
}

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function compareOptionalCodeUnits(left: string | undefined, right: string | undefined): number {
  if (left === right) return 0;
  if (left === undefined) return -1;
  if (right === undefined) return 1;
  return compareCodeUnits(left, right);
}

interface DefinitionOwnerCandidates {
  readonly owners: readonly NativeSceneNodeSnapshot[];
  readonly ownerIds: ReadonlySet<string>;
}

type DefinitionOwners = ReadonlyMap<string, DefinitionOwnerCandidates>;

function indexDefinitionOwners(
  nodes: readonly NativeSceneNodeSnapshot[],
  metrics?: SceneResourceCollectionMetrics,
): DefinitionOwners {
  const owners = new Map<string, NativeSceneNodeSnapshot[]>();
  for (const node of nodes) {
    if (!isComponent(node) && !node.components.componentSet) continue;
    for (const definition of definitionsOf(node)) {
      const entries = owners.get(definition.id) ?? [];
      entries.push(node);
      owners.set(definition.id, entries);
    }
  }
  const indexed = new Map<string, DefinitionOwnerCandidates>();
  for (const [definitionId, entries] of owners) {
    entries.sort((left, right) => compareCodeUnits(left.id, right.id));
    indexed.set(definitionId, {
      owners: entries,
      ownerIds: new Set(entries.map(({ id }) => id)),
    });
    if (metrics?.definitionOwnerCandidateSetBuilds !== undefined)
      metrics.definitionOwnerCandidateSetBuilds++;
  }
  return indexed;
}

function definitionOwnerOf(
  start: NativeSceneNodeSnapshot,
  definitionId: string,
  byId: ReadonlyMap<string, NativeSceneNodeSnapshot>,
  ownersByDefinition: DefinitionOwners,
): NativeSceneNodeSnapshot | undefined {
  const candidates = ownersByDefinition.get(definitionId);
  if (!candidates) return undefined;
  if (candidates.owners.length === 1) return candidates.owners[0];
  let current: NativeSceneNodeSnapshot | undefined = start;
  while (current) {
    if (candidates.ownerIds.has(current.id)) return current;
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  return undefined;
}

function referencedNodeIds(
  node: NativeSceneNodeSnapshot,
  byId: ReadonlyMap<string, NativeSceneNodeSnapshot>,
  ownersByDefinition: DefinitionOwners,
  metrics?: SceneResourceCollectionMetrics,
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
  for (const definitionId of Object.values(componentPropertyRefs ?? {}).sort(compareCodeUnits)) {
    if (metrics) metrics.definitionOwnerLookups++;
    const owner = definitionOwnerOf(node, definitionId, byId, ownersByDefinition);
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
  return [...out].sort(compareCodeUnits);
}

function imageRefs(node: NativeSceneNodeSnapshot): string[] {
  const out = new Set<string>();
  if (node.components.image?.src) out.add(node.components.image.src);
  for (const item of [
    ...(node.components.fills?.fills ?? []),
    ...(node.components.strokes?.strokes ?? []),
  ]) if (item.paint.type === 'image') out.add(item.paint.imageHash);
  return [...out].sort(compareCodeUnits);
}

function collectTextVariableRefs(value: unknown, out: Set<string>): void {
  if (!value || typeof value !== 'object') return;
  const item = value as Record<string, unknown>;
  for (const rawMark of Array.isArray(item.marks) ? item.marks : []) {
    const mark = rawMark as Record<string, unknown>;
    const attrs = mark.attrs as Record<string, unknown> | undefined;
    if (typeof attrs?.variableRef === 'string' && attrs.variableRef.length > 0)
      out.add(attrs.variableRef);
  }
  for (const child of Array.isArray(item.content) ? item.content : [])
    collectTextVariableRefs(child, out);
}

function variableRefs(node: NativeSceneNodeSnapshot): string[] {
  const out = new Set<string>();
  const sources = node.components.valueSources?.sources ?? {};
  for (const [, source] of Object.entries(sources).sort(([left], [right]) => compareCodeUnits(left, right)))
    forEachSource(source as AnyVariableValue, (candidate) => {
      for (const path of findReferences(candidate)) out.add(path);
    });
  if (node.components.text) collectTextVariableRefs(node.components.text.doc, out);
  return [...out].sort(compareCodeUnits);
}

function variableDependencies(value: unknown): string[] {
  const out = new Set<string>();
  forEachSource(value as AnyVariableValue, (source) => {
    for (const path of findReferences(source)) out.add(path);
  });
  return [...out].sort(compareCodeUnits);
}

/** Pure, registry-free discovery for the locked candidate-render snapshot. */
export function collectSceneResources(
  snapshot: NativeSceneSnapshotV1,
  bundle: NativeSceneResourceBundleV1,
  metrics?: SceneResourceCollectionMetrics,
): CollectedSceneResources {
  const byId = new Map(snapshot.nodes.map((item) => [item.id, item]));
  const ownersByDefinition = indexDefinitionOwners(snapshot.nodes, metrics);
  const children = new Map<string, string[]>();
  for (const item of snapshot.nodes) if (item.parentId) {
    const ids = children.get(item.parentId) ?? [];
    ids.push(item.id);
    children.set(item.parentId, ids);
  }
  for (const ids of children.values()) ids.sort(compareCodeUnits);
  const ordered: string[] = [];
  const queuedNodeIds = new Set<string>();
  const pendingNodeIds = [...snapshot.rootIds].sort(compareCodeUnits).reverse();
  for (const id of pendingNodeIds) queuedNodeIds.add(id);
  while (pendingNodeIds.length > 0) {
    const id = pendingNodeIds.pop()!;
    if (metrics) metrics.nodeDequeues++;
    const item = byId.get(id);
    if (!item) continue;
    ordered.push(id);
    const dependencies = [
      ...(children.get(id) ?? []),
      ...referencedNodeIds(item, byId, ownersByDefinition, metrics),
    ];
    const uniqueDependencies = [...new Set(dependencies)].sort(compareCodeUnits);
    for (let index = uniqueDependencies.length - 1; index >= 0; index--) {
      const dependency = uniqueDependencies[index]!;
      if (queuedNodeIds.has(dependency)) continue;
      queuedNodeIds.add(dependency);
      pendingNodeIds.push(dependency);
    }
  }

  const fonts: FontTupleIndex<FontTuple> = new Map();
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
    for (const image of imageRefs(item)) images.add(image);
    for (const path of variableRefs(item)) variablePaths.add(path);
    for (const [collectionId, modeId] of Object.entries(
      item.components.variableModeOverrides?.overrides ?? {},
    ).sort(([left], [right]) => compareCodeUnits(left, right)))
      overrideModes.push({ collectionId, modeId, nodeId: item.id });
  }
  overrideModes.sort((left, right) =>
    compareCodeUnits(left.collectionId, right.collectionId) ||
    compareCodeUnits(left.modeId, right.modeId) ||
    compareCodeUnits(left.nodeId, right.nodeId),
  );

  const diagnostics: SceneRasterizerDiagnostic[] = [];
  const diagnosticSortFields = new Map<SceneRasterizerDiagnostic, readonly (string | undefined)[]>();
  const pushDiagnostic = (
    diagnostic: SceneRasterizerDiagnostic,
    sortFields: readonly (string | undefined)[],
  ): void => {
    diagnostics.push(diagnostic);
    diagnosticSortFields.set(diagnostic, sortFields);
  };
  const diagnosticKeys = new Map<string, Map<string, Set<string | undefined>>>();
  const addMissing = (
    resourceKind: 'variable' | 'variable-set' | 'variable-mode' | 'variable-collection',
    id: string,
    referencedBy?: string,
  ): void => {
    const byId = diagnosticKeys.get(resourceKind) ?? new Map<string, Set<string | undefined>>();
    const references = byId.get(id) ?? new Set<string | undefined>();
    if (references.has(referencedBy)) return;
    references.add(referencedBy);
    byId.set(id, references);
    diagnosticKeys.set(resourceKind, byId);
    const diagnostic = { code: 'missing-resource', resourceKind, id, referencedBy } as const;
    pushDiagnostic(diagnostic, [diagnostic.code, resourceKind, id, referencedBy]);
  };
  const selectedFonts: NativeSceneFontResourceV1[] = [];
  const fontsByTuple: FontTupleIndex<NativeSceneFontResourceV1[]> = new Map();
  for (const font of bundle.fonts) {
    const tuple = {
      family: font.family,
      weight: font.weight,
      italic: font.style === 'italic',
    };
    const entries = getFontTuple(fontsByTuple, tuple) ?? [];
    entries.push(font);
    setFontTuple(fontsByTuple, tuple, entries);
  }
  for (const entries of fontTupleValues(fontsByTuple))
    entries.sort((left, right) => compareCodeUnits(left.id, right.id));
  for (const tuple of fontTupleValues(fonts).sort(compareFontTuples)) {
    const matches = getFontTuple(fontsByTuple, tuple) ?? [];
    if (matches.length === 0) {
      const diagnostic = {
        code: 'missing-resource',
        resourceKind: 'font',
        id: fontDiagnosticId(tuple),
      } as const;
      pushDiagnostic(diagnostic, [
        diagnostic.code,
        diagnostic.resourceKind,
        tuple.family,
        String(tuple.weight),
        tuple.italic ? '1' : '0',
      ]);
    }
    else selectedFonts.push(matches[0]!);
  }
  const imagesById = new Map(bundle.images.map((image) => [image.id, image]));
  const selectedImages = [...images].sort(compareCodeUnits).flatMap((id) => {
    const image = imagesById.get(id);
    return image ? [image] : [];
  });
  for (const id of [...images].sort(compareCodeUnits))
    if (!imagesById.has(id)) {
      const diagnostic = { code: 'missing-resource', resourceKind: 'image', id } as const;
      pushDiagnostic(diagnostic, [diagnostic.code, diagnostic.resourceKind, id]);
    }

  const selectedSetIds = new Set<string>();
  const selectedModeIds = new Set<string>();
  const selectedCollectionIds = new Set<string>();
  const modeById = new Map(bundle.variableModes.map((mode) => [mode.id, mode]));
  const collectionById = new Map(bundle.variableCollections.map((collection) => [collection.id, collection]));
  const setById = new Map(bundle.variableSets.map((set) => [set.id, set]));
  const variableOwnersByPath = new Map<string, string[]>();
  for (const set of [...bundle.variableSets].sort((left, right) => compareCodeUnits(left.id, right.id))) {
    for (const path of Object.keys(set.variables).sort(compareCodeUnits)) {
      const owners = variableOwnersByPath.get(path) ?? [];
      owners.push(set.id);
      variableOwnersByPath.set(path, owners);
    }
  }
  const modeIdsBySetId = new Map<string, string[]>();
  for (const mode of [...bundle.variableModes].sort((left, right) => compareCodeUnits(left.id, right.id))) {
    for (const { setId } of mode.selectedSets) {
      const ids = modeIdsBySetId.get(setId) ?? [];
      ids.push(mode.id);
      modeIdsBySetId.set(setId, ids);
    }
  }
  const collectionIdsByModeId = new Map<string, string[]>();
  for (const collection of [...bundle.variableCollections].sort((left, right) => compareCodeUnits(left.id, right.id))) {
    for (const modeId of collection.modeIds) {
      const ids = collectionIdsByModeId.get(modeId) ?? [];
      ids.push(collection.id);
      collectionIdsByModeId.set(modeId, ids);
    }
  }
  for (const ids of modeIdsBySetId.values()) ids.sort(compareCodeUnits);
  for (const ids of collectionIdsByModeId.values()) ids.sort(compareCodeUnits);

  const pendingPaths: string[] = [];
  const queuedPaths = new Set<string>();
  const pendingSetIds: string[] = [];
  const pendingModeIds: string[] = [];
  const pendingCollectionIds: string[] = [];
  let pathCursor = 0;
  let setCursor = 0;
  let modeCursor = 0;
  let collectionCursor = 0;
  const enqueuePath = (path: string): void => {
    if (queuedPaths.has(path)) return;
    queuedPaths.add(path);
    pendingPaths.push(path);
  };
  const selectSet = (id: string): void => {
    if (selectedSetIds.has(id)) return;
    selectedSetIds.add(id);
    pendingSetIds.push(id);
  };
  const selectMode = (id: string): void => {
    if (selectedModeIds.has(id)) return;
    selectedModeIds.add(id);
    pendingModeIds.push(id);
  };
  const selectCollection = (id: string): void => {
    if (selectedCollectionIds.has(id)) return;
    selectedCollectionIds.add(id);
    pendingCollectionIds.push(id);
  };
  for (const path of [...variablePaths].sort(compareCodeUnits)) enqueuePath(path);
  for (const { collectionId, modeId, nodeId } of overrideModes) {
    const collection = collectionById.get(collectionId);
    if (!collection) addMissing('variable-collection', collectionId, nodeId);
    else {
      selectCollection(collectionId);
      if (!collection.modeIds.includes(modeId)) addMissing('variable-mode', modeId, nodeId);
    }
    if (!modeById.has(modeId)) {
      if (collection?.modeIds.includes(modeId)) addMissing('variable-mode', modeId, nodeId);
    } else selectMode(modeId);
  }

  while (
    pathCursor < pendingPaths.length ||
    setCursor < pendingSetIds.length ||
    modeCursor < pendingModeIds.length ||
    collectionCursor < pendingCollectionIds.length
  ) {
    while (pathCursor < pendingPaths.length) {
      const path = pendingPaths[pathCursor++]!;
      if (metrics) {
        metrics.dependencyDequeues++;
        metrics.variableOwnerLookups++;
      }
      const owners = variableOwnersByPath.get(path) ?? [];
      if (owners.length === 0) {
        addMissing('variable', path);
        continue;
      }
      for (const ownerId of owners) selectSet(ownerId);
    }
    while (setCursor < pendingSetIds.length) {
      const setId = pendingSetIds[setCursor++]!;
      if (metrics) metrics.dependencyDequeues++;
      const set = setById.get(setId);
      if (!set) continue;
      for (const [, variable] of Object.entries(set.variables).sort(([left], [right]) => compareCodeUnits(left, right)))
        for (const dependency of variableDependencies(variable.value)) enqueuePath(dependency);
      for (const modeId of modeIdsBySetId.get(setId) ?? []) selectMode(modeId);
    }
    while (modeCursor < pendingModeIds.length) {
      const modeId = pendingModeIds[modeCursor++]!;
      if (metrics) metrics.dependencyDequeues++;
      const mode = modeById.get(modeId);
      if (!mode) continue;
      for (const { setId } of [...mode.selectedSets].sort((left, right) => compareCodeUnits(left.setId, right.setId))) {
        if (!setById.has(setId)) addMissing('variable-set', setId, mode.id);
        else selectSet(setId);
      }
      for (const collectionId of collectionIdsByModeId.get(modeId) ?? [])
        selectCollection(collectionId);
    }
    while (collectionCursor < pendingCollectionIds.length) {
      const collectionId = pendingCollectionIds[collectionCursor++]!;
      if (metrics) metrics.dependencyDequeues++;
      const collection = collectionById.get(collectionId);
      if (!collection) continue;
      for (const modeId of [...collection.modeIds].sort(compareCodeUnits)) {
        if (!modeById.has(modeId)) addMissing('variable-mode', modeId, collection.id);
        else selectMode(modeId);
      }
    }
  }
  const selectedSets = bundle.variableSets.filter(({ id }) => selectedSetIds.has(id))
    .sort((left, right) => compareCodeUnits(left.id, right.id));
  const selectedModes = bundle.variableModes.filter(
    (mode) => selectedModeIds.has(mode.id) && mode.selectedSets.every(({ setId }) => setById.has(setId)),
  ).sort((left, right) => compareCodeUnits(left.id, right.id));
  const validModeIds = new Set(selectedModes.map(({ id }) => id));
  const selectedCollections = bundle.variableCollections.filter(
    (collection) => selectedCollectionIds.has(collection.id) && collection.modeIds.every((id) => validModeIds.has(id)),
  ).sort((left, right) => compareCodeUnits(left.id, right.id));
  const validCollectionIds = new Set(selectedCollections.map(({ id }) => id));
  const selectedActive = bundle.activeVariableModes.filter(
    ({ collectionId, modeId }) => validCollectionIds.has(collectionId) && validModeIds.has(modeId),
  ).sort((left, right) =>
    compareCodeUnits(left.collectionId, right.collectionId) ||
    compareCodeUnits(left.modeId, right.modeId),
  );

  diagnostics.sort((left, right) => {
    const leftFields = diagnosticSortFields.get(left) ?? [left.code];
    const rightFields = diagnosticSortFields.get(right) ?? [right.code];
    const length = Math.max(leftFields.length, rightFields.length);
    for (let index = 0; index < length; index++) {
      const comparison = compareOptionalCodeUnits(leftFields[index], rightFields[index]);
      if (comparison !== 0) return comparison;
    }
    return 0;
  });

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
