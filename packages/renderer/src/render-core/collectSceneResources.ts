import {
  collectNativeSceneSelectedNodeIds,
  createNativeSceneResourceBundle,
  type NativeSceneNodeComponentsSnapshot,
  type NativeSceneResourceBundleV1,
  type NativeSceneSnapshotV3,
} from '@repo/engine/serialization';
/*
 * Hierarchy and component dependency closure is owned by the native snapshot
 * codec. This collector only scans the selected codec-produced DTO.
 */
import type {
  CandidateRenderRequiredResourceV1,
  CandidateRenderRootSelectionV1,
} from './candidateRenderContracts';
import {
  DEFAULT_FONT_FAMILY,
  DEFAULT_FONT_WEIGHT,
  DEFAULT_ITALIC,
} from '@repo/engine/nodes';
import { findReferences, forEachSource } from '@repo/engine/variables';
import {
  createFrozenSceneResourceSource,
  type FrozenSceneFontResourceV1,
  type FrozenSceneImageResourceV1,
  type SceneFontKeyV1,
} from './SceneResourceSource';

export type SceneResourceReferenceV1 =
  | { readonly kind: 'node'; readonly id: string }
  | { readonly kind: 'variable'; readonly id: string }
  | { readonly kind: 'variable-mode'; readonly id: string }
  | { readonly kind: 'variable-collection'; readonly id: string };

export type SceneResourceCollectionDiagnosticV1 = {
  readonly kind: 'missing-resource';
  readonly resourceKind:
    | 'font'
    | 'image'
    | 'variable'
    | 'variable-set'
    | 'variable-mode'
    | 'variable-collection';
  readonly resourceId: string;
  readonly referencedBy: SceneResourceReferenceV1;
};

export interface CollectedSceneResourcesV1 {
  readonly nodeIds: readonly string[];
  readonly resources: NativeSceneResourceBundleV1;
  readonly requiredResources: readonly CandidateRenderRequiredResourceV1[];
  readonly diagnostics: readonly SceneResourceCollectionDiagnosticV1[];
}

type SceneResourceTraversalPolicyV1 =
  | 'none'
  | 'image'
  | 'font-variable'
  | 'component-reference'
  | 'variable'
  | 'variable-mode';

export const NATIVE_SCENE_RESOURCE_COMPONENT_POLICY_V1 = Object.freeze({
  transform: 'none',
  appearance: 'none',
  fills: 'image',
  strokes: 'image',
  effects: 'none',
  cornerRadius: 'none',
  cornerSmoothing: 'none',
  radialShape: 'none',
  children: 'none',
  layoutChild: 'none',
  constraints: 'none',
  layoutGrids: 'none',
  text: 'font-variable',
  points: 'none',
  arrowheads: 'none',
  image: 'image',
  path: 'none',
  exportSettings: 'none',
  componentSet: 'component-reference',
  componentVariant: 'component-reference',
  componentLayer: 'component-reference',
  instance: 'component-reference',
  instanceOverrides: 'component-reference',
  componentPropertyDefs: 'component-reference',
  componentPropertyRefs: 'component-reference',
  componentProperties: 'component-reference',
  valueSources: 'variable',
  variableModeOverrides: 'variable-mode',
} satisfies Readonly<
  Record<keyof NativeSceneNodeComponentsSnapshot, SceneResourceTraversalPolicyV1>
>);

interface FontReferenceGroupV1 extends SceneFontKeyV1 {
  readonly nodeIds: Set<string>;
}

interface VariableReferenceV1 {
  readonly path: string;
  readonly referencedBy: SceneResourceReferenceV1;
}

type FontReferenceIndexV1 = Map<
  string,
  Map<number, Map<SceneFontKeyV1['style'], FontReferenceGroupV1>>
>;
type ImageReferenceIndexV1 = Map<string, Set<string>>;
type VariableReferenceIdentityIndexV1 = Map<
  string,
  Map<SceneResourceReferenceV1['kind'], Set<string>>
>;
type DiagnosticIdentityIndexV1 = Map<
  SceneResourceCollectionDiagnosticV1['resourceKind'],
  Map<string, Map<SceneResourceReferenceV1['kind'], Set<string>>>
>;
type VariableModeOverrideIndexV1 = Map<
  string,
  Map<string, Set<string>>
>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function getOrCreate<K, V>(
  map: Map<K, V>,
  key: K,
  create: () => V,
): V {
  const existing = map.get(key);
  if (existing !== undefined) return existing;
  const created = create();
  map.set(key, created);
  return created;
}

function addFontReference(
  references: FontReferenceIndexV1,
  key: SceneFontKeyV1,
  nodeId: string,
): void {
  const weights = getOrCreate(references, key.family, () => new Map());
  const styles = getOrCreate(weights, key.weight, () => new Map());
  const group = getOrCreate(styles, key.style, () => ({
    ...key,
    nodeIds: new Set<string>(),
  }));
  group.nodeIds.add(nodeId);
}

function scanTextFonts(
  value: unknown,
  nodeId: string,
  references: FontReferenceIndexV1,
): void {
  if (!isRecord(value)) return;
  if (value.type === 'text') {
    let family = DEFAULT_FONT_FAMILY;
    let weight = DEFAULT_FONT_WEIGHT;
    let style: SceneFontKeyV1['style'] = DEFAULT_ITALIC
      ? 'italic'
      : 'normal';
    if (Array.isArray(value.marks)) {
      for (const mark of value.marks) {
        if (!isRecord(mark) || !isRecord(mark.attrs)) continue;
        const markValue = mark.attrs.value;
        if (
          mark.type === 'fontFamily' &&
          typeof markValue === 'string' &&
          markValue.length > 0
        ) {
          family = markValue;
        } else if (
          mark.type === 'fontWeight' &&
          typeof markValue === 'number'
        ) {
          weight = markValue;
        } else if (
          mark.type === 'fontStyle' &&
          typeof markValue === 'string'
        ) {
          style = markValue === 'italic' ? 'italic' : 'normal';
        }
      }
    }
    addFontReference(references, { family, weight, style }, nodeId);
    return;
  }
  if (Array.isArray(value.content)) {
    for (const child of value.content) scanTextFonts(child, nodeId, references);
  }
}

function scanTextVariableReferences(
  value: unknown,
  nodeId: string,
  references: VariableReferenceV1[],
  identities: VariableReferenceIdentityIndexV1,
): void {
  if (!isRecord(value)) return;
  if (Array.isArray(value.marks)) {
    for (const mark of value.marks) {
      if (!isRecord(mark) || !isRecord(mark.attrs)) continue;
      const variableRef = mark.attrs.variableRef;
      if (typeof variableRef === 'string' && variableRef.length > 0) {
        addVariableReference(references, identities, variableRef, {
          kind: 'node',
          id: nodeId,
        });
      }
    }
  }
  if (Array.isArray(value.content)) {
    for (const child of value.content) {
      scanTextVariableReferences(child, nodeId, references, identities);
    }
  }
}

function addImageReference(
  references: ImageReferenceIndexV1,
  id: string,
  nodeId: string,
): void {
  if (id.length === 0) return;
  getOrCreate(references, id, () => new Set()).add(nodeId);
}

function addVariableReference(
  references: VariableReferenceV1[],
  identities: VariableReferenceIdentityIndexV1,
  path: string,
  referencedBy: SceneResourceReferenceV1,
): void {
  const byKind = getOrCreate(identities, path, () => new Map());
  const ids = getOrCreate(byKind, referencedBy.kind, () => new Set());
  if (ids.has(referencedBy.id)) return;
  ids.add(referencedBy.id);
  references.push({ path, referencedBy });
}

function scanNodeVariableSources(
  node: NativeSceneSnapshotV3['nodes'][number],
  references: VariableReferenceV1[],
  identities: VariableReferenceIdentityIndexV1,
): void {
  for (const entry of Object.values(node.components.valueSources?.sources ?? {})) {
    const sources = [entry.source, entry.modifier?.value];
    if (entry.modifier?.type === 'mix') sources.push(entry.modifier.color);
    for (const source of sources) {
      if (source === undefined) continue;
      for (const path of findReferences(source)) {
        addVariableReference(references, identities, path, {
          kind: 'node',
          id: node.id,
        });
      }
    }
  }
}

function addDiagnostic(
  diagnostics: SceneResourceCollectionDiagnosticV1[],
  identities: DiagnosticIdentityIndexV1,
  resourceKind: SceneResourceCollectionDiagnosticV1['resourceKind'],
  resourceId: string,
  referencedBy: SceneResourceReferenceV1,
): void {
  const byId = getOrCreate(identities, resourceKind, () => new Map());
  const byReferenceKind = getOrCreate(byId, resourceId, () => new Map());
  const referenceIds = getOrCreate(
    byReferenceKind,
    referencedBy.kind,
    () => new Set(),
  );
  if (referenceIds.has(referencedBy.id)) return;
  referenceIds.add(referencedBy.id);
  diagnostics.push({
    kind: 'missing-resource',
    resourceKind,
    resourceId,
    referencedBy,
  });
}

function compareDiagnostics(
  left: SceneResourceCollectionDiagnosticV1,
  right: SceneResourceCollectionDiagnosticV1,
): number {
  return (
    compareCodeUnits(left.kind, right.kind) ||
    compareCodeUnits(left.resourceKind, right.resourceKind) ||
    compareCodeUnits(left.resourceId, right.resourceId) ||
    compareCodeUnits(left.referencedBy.kind, right.referencedBy.kind) ||
    compareCodeUnits(left.referencedBy.id, right.referencedBy.id)
  );
}

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function compareFontReferenceGroups(
  left: FontReferenceGroupV1,
  right: FontReferenceGroupV1,
): number {
  return (
    compareCodeUnits(left.family, right.family) ||
    left.weight - right.weight ||
    (left.style === right.style ? 0 : left.style === 'normal' ? -1 : 1)
  );
}

function fontReferenceGroups(
  references: FontReferenceIndexV1,
): FontReferenceGroupV1[] {
  const groups: FontReferenceGroupV1[] = [];
  for (const weights of references.values()) {
    for (const styles of weights.values()) {
      for (const group of styles.values()) groups.push(group);
    }
  }
  return groups.sort(compareFontReferenceGroups);
}

type NativeFontResourceV1 = NativeSceneResourceBundleV1['fonts'][number];
type NativeImageResourceV1 = NativeSceneResourceBundleV1['images'][number];
type SelectedFontResourceV1 =
  | NativeFontResourceV1
  | FrozenSceneFontResourceV1;
type SelectedImageResourceV1 =
  | NativeImageResourceV1
  | FrozenSceneImageResourceV1;
type CollectionOwnershipV1 = 'detached' | 'owned';

interface SceneResourceLookupV1 {
  getFont(key: SceneFontKeyV1): SelectedFontResourceV1 | undefined;
  getImage(id: string): SelectedImageResourceV1 | undefined;
}

function createOwnedSceneResourceLookup(
  bundle: NativeSceneResourceBundleV1,
): SceneResourceLookupV1 {
  const fontsByFamily = new Map<
    string,
    Map<number, Map<SceneFontKeyV1['style'], NativeFontResourceV1>>
  >();
  for (const font of bundle.fonts) {
    const weights = getOrCreate(fontsByFamily, font.family, () => new Map());
    const styles = getOrCreate(weights, font.weight, () => new Map());
    const existing = styles.get(font.style);
    if (existing === undefined || compareCodeUnits(font.id, existing.id) < 0) {
      styles.set(font.style, font);
    }
  }
  const imagesById = new Map(bundle.images.map((image) => [image.id, image]));
  return {
    getFont: ({ family, weight, style }) =>
      fontsByFamily.get(family)?.get(weight)?.get(style),
    getImage: (id) => imagesById.get(id),
  };
}

function imageWidth(image: SelectedImageResourceV1): number {
  return 'declaredWidth' in image ? image.declaredWidth : image.width;
}

function imageHeight(image: SelectedImageResourceV1): number {
  return 'declaredHeight' in image ? image.declaredHeight : image.height;
}

function collectSceneResourcesWithOwnership(
  snapshot: NativeSceneSnapshotV3,
  bundle: NativeSceneResourceBundleV1,
  selection: CandidateRenderRootSelectionV1,
  ownership: CollectionOwnershipV1,
): CollectedSceneResourcesV1 {
  const nodeIds = collectNativeSceneSelectedNodeIds(
    snapshot,
    selection.rootIds,
  );
  const nodesById = new Map(snapshot.nodes.map((node) => [node.id, node]));
  const selectedNodes = nodeIds.map((id) => nodesById.get(id)!);
  const fontReferences: FontReferenceIndexV1 = new Map();
  const imageReferences: ImageReferenceIndexV1 = new Map();
  const variableReferences: VariableReferenceV1[] = [];
  const variableReferenceIdentities: VariableReferenceIdentityIndexV1 =
    new Map();
  const modeOverrideReferences: VariableModeOverrideIndexV1 = new Map();
  for (const node of selectedNodes) {
    if (node.components.text) {
      scanTextFonts(node.components.text.doc, node.id, fontReferences);
      scanTextVariableReferences(
        node.components.text.doc,
        node.id,
        variableReferences,
        variableReferenceIdentities,
      );
    }
    const imageId = node.components.image?.src;
    if (imageId) addImageReference(imageReferences, imageId, node.id);
    for (const item of node.components.fills?.fills ?? []) {
      if (item.paint.type === 'image') {
        addImageReference(imageReferences, item.paint.imageHash, node.id);
      }
    }
    for (const item of node.components.strokes?.strokes ?? []) {
      if (item.paint.type === 'image') {
        addImageReference(imageReferences, item.paint.imageHash, node.id);
      }
    }
    scanNodeVariableSources(
      node,
      variableReferences,
      variableReferenceIdentities,
    );
    for (const [collectionId, modeId] of Object.entries(
      node.components.variableModeOverrides?.overrides ?? {},
    )) {
      const byMode = getOrCreate(
        modeOverrideReferences,
        collectionId,
        () => new Map(),
      );
      getOrCreate(byMode, modeId, () => new Set()).add(node.id);
    }
  }
  const source: SceneResourceLookupV1 =
    ownership === 'owned'
      ? createOwnedSceneResourceLookup(bundle)
      : createFrozenSceneResourceSource(bundle);
  const fontResolutions = fontReferenceGroups(fontReferences).map((group) => ({
    group,
    resource: source.getFont(group),
  }));
  const fontsById = new Map<string, SelectedFontResourceV1>();
  for (const { resource } of fontResolutions) {
    if (resource && !fontsById.has(resource.id)) {
      fontsById.set(resource.id, resource);
    }
  }
  const fonts = [...fontsById.values()];
  const imageResolutions = [...imageReferences.entries()]
    .sort(([left], [right]) => compareCodeUnits(left, right))
    .map(([id, nodeIds]) => ({ id, nodeIds, resource: source.getImage(id) }));
  const images: SelectedImageResourceV1[] = [];
  for (const { resource } of imageResolutions) {
    if (resource) images.push(resource);
  }
  const diagnostics: SceneResourceCollectionDiagnosticV1[] = [];
  const diagnosticIdentities: DiagnosticIdentityIndexV1 = new Map();
  for (const { group, resource } of fontResolutions) {
    if (!resource) {
      const resourceId = JSON.stringify([
        group.family,
        group.weight,
        group.style,
      ]);
      for (const nodeId of group.nodeIds) {
        addDiagnostic(
          diagnostics,
          diagnosticIdentities,
          'font',
          resourceId,
          { kind: 'node', id: nodeId },
        );
      }
    }
  }
  for (const { id, nodeIds, resource } of imageResolutions) {
    if (!resource) {
      for (const nodeId of nodeIds) {
        addDiagnostic(diagnostics, diagnosticIdentities, 'image', id, {
          kind: 'node',
          id: nodeId,
        });
      }
    }
  }
  const variableSetById = new Map(
    bundle.variableSets.map((set) => [set.id, set] as const),
  );
  const variableModeById = new Map(
    bundle.variableModes.map((mode) => [mode.id, mode] as const),
  );
  const variableCollectionById = new Map(
    bundle.variableCollections.map(
      (collection) => [collection.id, collection] as const,
    ),
  );
  const variableOwnerSetIdsByPath = new Map<string, Set<string>>();
  for (const set of bundle.variableSets) {
    for (const path of Object.keys(set.variables)) {
      getOrCreate(variableOwnerSetIdsByPath, path, () => new Set()).add(
        set.id,
      );
    }
  }
  const variableModeIdsBySetId = new Map<string, Set<string>>();
  for (const mode of bundle.variableModes) {
    for (const { setId } of mode.selectedSets) {
      getOrCreate(variableModeIdsBySetId, setId, () => new Set()).add(mode.id);
    }
  }
  const variableCollectionIdsByModeId = new Map<string, Set<string>>();
  const variableModeIdsByCollectionId = new Map<string, Set<string>>();
  for (const collection of bundle.variableCollections) {
    const collectionModeIds = getOrCreate(
      variableModeIdsByCollectionId,
      collection.id,
      () => new Set(),
    );
    for (const modeId of collection.modeIds) {
      collectionModeIds.add(modeId);
      getOrCreate(variableCollectionIdsByModeId, modeId, () => new Set()).add(
        collection.id,
      );
    }
  }
  const selectedVariableSetIds = new Set<string>();
  const selectedVariableModeIds = new Set<string>();
  const selectedVariableCollectionIds = new Set<string>();
  const pendingVariableSetIds: string[] = [];
  const pendingVariableModeIds: string[] = [];
  const pendingVariableCollectionIds: string[] = [];
  const selectVariableSet = (setId: string): void => {
    if (selectedVariableSetIds.has(setId)) return;
    selectedVariableSetIds.add(setId);
    pendingVariableSetIds.push(setId);
  };
  const selectVariableMode = (modeId: string): void => {
    if (selectedVariableModeIds.has(modeId)) return;
    selectedVariableModeIds.add(modeId);
    pendingVariableModeIds.push(modeId);
  };
  const selectVariableCollection = (collectionId: string): void => {
    if (selectedVariableCollectionIds.has(collectionId)) return;
    selectedVariableCollectionIds.add(collectionId);
    pendingVariableCollectionIds.push(collectionId);
  };

  for (const [collectionId, byMode] of modeOverrideReferences) {
    const collectionExists = variableCollectionById.has(collectionId);
    if (collectionExists) selectVariableCollection(collectionId);
    for (const [modeId, nodeIds] of byMode) {
      const modeExists = variableModeById.has(modeId);
      const modeBelongsToCollection =
        variableModeIdsByCollectionId.get(collectionId)?.has(modeId) === true;
      if (modeExists) selectVariableMode(modeId);
      for (const nodeId of nodeIds) {
        if (!collectionExists) {
          addDiagnostic(
            diagnostics,
            diagnosticIdentities,
            'variable-collection',
            collectionId,
            { kind: 'node', id: nodeId },
          );
        }
        if (!modeExists || (collectionExists && !modeBelongsToCollection)) {
          addDiagnostic(
            diagnostics,
            diagnosticIdentities,
            'variable-mode',
            modeId,
            { kind: 'node', id: nodeId },
          );
        }
      }
    }
  }

  let variableReferenceIndex = 0;
  let variableSetIndex = 0;
  let variableModeIndex = 0;
  let variableCollectionIndex = 0;
  while (
    variableReferenceIndex < variableReferences.length ||
    variableSetIndex < pendingVariableSetIds.length ||
    variableModeIndex < pendingVariableModeIds.length ||
    variableCollectionIndex < pendingVariableCollectionIds.length
  ) {
    while (variableReferenceIndex < variableReferences.length) {
      const reference = variableReferences[variableReferenceIndex++]!;
      const ownerIds = variableOwnerSetIdsByPath.get(reference.path);
      if (!ownerIds || ownerIds.size === 0) {
        addDiagnostic(
          diagnostics,
          diagnosticIdentities,
          'variable',
          reference.path,
          reference.referencedBy,
        );
      }
      for (const ownerId of ownerIds ?? []) {
        selectVariableSet(ownerId);
      }
    }
    while (variableSetIndex < pendingVariableSetIds.length) {
      const setId = pendingVariableSetIds[variableSetIndex++]!;
      const set = variableSetById.get(setId);
      if (set) {
        for (const [sourcePath, variable] of Object.entries(set.variables)) {
          forEachSource(variable.value, (source) => {
            for (const dependencyPath of findReferences(source)) {
              addVariableReference(
                variableReferences,
                variableReferenceIdentities,
                dependencyPath,
                { kind: 'variable', id: sourcePath },
              );
            }
          });
        }
      }
      for (const modeId of variableModeIdsBySetId.get(setId) ?? []) {
        selectVariableMode(modeId);
      }
    }
    while (variableModeIndex < pendingVariableModeIds.length) {
      const modeId = pendingVariableModeIds[variableModeIndex++]!;
      const mode = variableModeById.get(modeId);
      if (!mode) continue;
      for (const { setId } of mode.selectedSets) {
        selectVariableSet(setId);
      }
      for (const collectionId of
        variableCollectionIdsByModeId.get(modeId) ?? []) {
        selectVariableCollection(collectionId);
      }
    }
    while (variableCollectionIndex < pendingVariableCollectionIds.length) {
      const collectionId =
        pendingVariableCollectionIds[variableCollectionIndex++]!;
      const collection = variableCollectionById.get(collectionId);
      if (!collection) continue;
      for (const modeId of collection.modeIds) {
        selectVariableMode(modeId);
      }
    }
  }
  const validVariableModeIds = new Set<string>();
  for (const mode of bundle.variableModes) {
    if (!selectedVariableModeIds.has(mode.id)) continue;
    let valid = true;
    for (const { setId } of mode.selectedSets) {
      if (!variableSetById.has(setId)) {
        valid = false;
        addDiagnostic(
          diagnostics,
          diagnosticIdentities,
          'variable-set',
          setId,
          { kind: 'variable-mode', id: mode.id },
        );
      }
    }
    if (valid) validVariableModeIds.add(mode.id);
  }
  const validVariableCollectionIds = new Set<string>();
  for (const collection of bundle.variableCollections) {
    if (!selectedVariableCollectionIds.has(collection.id)) continue;
    let valid = true;
    for (const modeId of collection.modeIds) {
      if (!validVariableModeIds.has(modeId)) {
        valid = false;
        addDiagnostic(
          diagnostics,
          diagnosticIdentities,
          'variable-mode',
          modeId,
          { kind: 'variable-collection', id: collection.id },
        );
      }
    }
    if (valid) validVariableCollectionIds.add(collection.id);
  }
  diagnostics.sort(compareDiagnostics);
  const variableSets = bundle.variableSets.filter(({ id }) =>
    selectedVariableSetIds.has(id),
  );
  const variableModes = bundle.variableModes.filter(({ id }) =>
    validVariableModeIds.has(id),
  );
  const variableCollections = bundle.variableCollections.filter(({ id }) =>
    validVariableCollectionIds.has(id),
  );
  const activeVariableModes = bundle.activeVariableModes.filter(
    ({ collectionId, modeId }) =>
      validVariableCollectionIds.has(collectionId) &&
      validVariableModeIds.has(modeId),
  );
  const resources: NativeSceneResourceBundleV1 =
    ownership === 'owned'
      ? Object.freeze({
          schemaVersion: 1,
          fonts: Object.freeze(
            [...(fonts as NativeFontResourceV1[])].sort((left, right) =>
              compareCodeUnits(left.id, right.id),
            ),
          ),
          images: Object.freeze(
            [...(images as NativeImageResourceV1[])].sort((left, right) =>
              compareCodeUnits(left.id, right.id),
            ),
          ),
          variableSets: Object.freeze(variableSets),
          variableModes: Object.freeze(variableModes),
          variableCollections: Object.freeze(variableCollections),
          activeVariableModes: Object.freeze(activeVariableModes),
        })
      : createNativeSceneResourceBundle({
          schemaVersion: 1,
          fonts: fonts.map((font) => ({
            id: font.id,
            family: font.family,
            weight: font.weight,
            style: font.style,
            bytes: Array.from(font.bytes),
            contentHash: font.contentHash,
          })),
          images: images.map((image) => ({
            id: image.id,
            mimeType: image.mimeType,
            width: imageWidth(image),
            height: imageHeight(image),
            bytes: Array.from(image.bytes),
            contentHash: image.contentHash,
          })),
          variableSets,
          variableModes,
          variableCollections,
          activeVariableModes,
        });

  const requiredResources = Object.freeze([
    ...fonts.map((font) =>
      Object.freeze({
        kind: 'font' as const,
        id: font.id,
        contentHash: font.contentHash,
        byteLength: font.bytes.length,
        family: font.family,
        weight: font.weight,
        style: font.style,
      }),
    ),
    ...images.map((image) =>
      Object.freeze({
        kind: 'image' as const,
        id: image.id,
        contentHash: image.contentHash,
        byteLength: image.bytes.length,
        mimeType: image.mimeType,
        declaredWidth: imageWidth(image),
        declaredHeight: imageHeight(image),
      }),
    ),
  ]);

  return Object.freeze({
    nodeIds,
    resources,
    requiredResources,
    diagnostics: Object.freeze(
      diagnostics.map((diagnostic) =>
        Object.freeze({
          ...diagnostic,
          referencedBy: Object.freeze({ ...diagnostic.referencedBy }),
        }),
      ),
    ),
  });
}

export function collectSceneResources(
  snapshot: NativeSceneSnapshotV3,
  bundle: NativeSceneResourceBundleV1,
  selection: CandidateRenderRootSelectionV1,
): CollectedSceneResourcesV1 {
  return collectSceneResourcesWithOwnership(
    snapshot,
    bundle,
    selection,
    'detached',
  );
}

/** Internal path for a bundle freshly owned and deep-frozen by the native codec. */
export function collectOwnedSceneResources(
  snapshot: NativeSceneSnapshotV3,
  bundle: NativeSceneResourceBundleV1,
  selection: CandidateRenderRootSelectionV1,
): CollectedSceneResourcesV1 {
  return collectSceneResourcesWithOwnership(
    snapshot,
    bundle,
    selection,
    'owned',
  );
}
