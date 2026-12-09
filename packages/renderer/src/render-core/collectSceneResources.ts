import { createCanonicalByteArray } from '@repo/shared';
import {
  collectNativeSceneSelectedNodeIds,
  createNativeSceneResourceBundle,
  NATIVE_SCENE_RESOURCE_LIMITS,
  type NativeSceneNodeComponentsSnapshot,
  type NativeSceneResourceBundleV2,
  type NativeSceneSnapshotV4,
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
import { findReferences, forEachSource } from '@repo/engine/tokens';
import { referencedProgramIds } from '@repo/engine/programs';
import {
  createFrozenSceneResourceSource,
  type FrozenSceneResourceSourceV1,
  type FrozenSceneFontResourceV1,
  type FrozenSceneImageResourceV1,
  type SceneFontKeyV1,
} from './SceneResourceSource';

export type SceneResourceReferenceV1 =
  | { readonly kind: 'node'; readonly id: string }
  | { readonly kind: 'token'; readonly id: string }
  | { readonly kind: 'theme'; readonly id: string }
  | { readonly kind: 'theme-group'; readonly id: string };

export type SceneResourceCollectionDiagnosticV1 = {
  readonly kind: 'missing-resource';
  readonly resourceKind:
    | 'font'
    | 'image'
    | 'program'
    | 'token'
    | 'token-set'
    | 'theme'
    | 'theme-group';
  readonly resourceId: string;
  readonly referencedBy: SceneResourceReferenceV1;
};

export interface CollectedSceneResourcesV1 {
  readonly nodeIds: readonly string[];
  readonly resources: NativeSceneResourceBundleV2;
  readonly requiredResources: readonly CandidateRenderRequiredResourceV1[];
  readonly diagnostics: readonly SceneResourceCollectionDiagnosticV1[];
}

type SceneResourceTraversalPolicyV1 =
  | 'none'
  | 'image'
  | 'image-program'
  | 'program'
  | 'font-token'
  | 'component-reference'
  | 'token'
  | 'theme';

export const NATIVE_SCENE_RESOURCE_COMPONENT_POLICY_V1 = Object.freeze({
  transform: 'none',
  appearance: 'none',
  fills: 'image-program',
  strokes: 'image-program',
  effects: 'program',
  cornerRadius: 'none',
  cornerSmoothing: 'none',
  radialShape: 'none',
  children: 'none',
  layoutChild: 'none',
  constraints: 'none',
  layoutGrids: 'none',
  text: 'font-token',
  points: 'none',
  endpoints: 'none',
  image: 'image',
  path: 'none',
  exportSettings: 'none',
  behavior: 'none',
  componentSet: 'component-reference',
  componentVariant: 'component-reference',
  componentLayer: 'component-reference',
  instance: 'component-reference',
  instanceOverrides: 'component-reference',
  componentPropertyDefs: 'component-reference',
  componentPropertyRefs: 'component-reference',
  componentProperties: 'component-reference',
  valueSources: 'token',
  themeOverrides: 'theme',
} satisfies Readonly<
  Record<
    keyof NativeSceneNodeComponentsSnapshot,
    SceneResourceTraversalPolicyV1
  >
>);

interface FontReferenceGroupV1 extends SceneFontKeyV1 {
  readonly nodeIds: Set<string>;
}

interface TokenReferenceV1 {
  readonly path: string;
  readonly referencedBy: SceneResourceReferenceV1;
}

type FontReferenceIndexV1 = Map<
  string,
  Map<number, Map<SceneFontKeyV1['style'], FontReferenceGroupV1>>
>;
type ImageReferenceIndexV1 = Map<string, Set<string>>;
type ProgramReferenceIndexV1 = Map<string, Set<string>>;
type TokenReferenceIdentityIndexV1 = Map<
  string,
  Map<SceneResourceReferenceV1['kind'], Set<string>>
>;
type DiagnosticIdentityIndexV1 = Map<
  SceneResourceCollectionDiagnosticV1['resourceKind'],
  Map<string, Map<SceneResourceReferenceV1['kind'], Set<string>>>
>;
type TokenThemeOverrideIndexV1 = Map<string, Map<string, Set<string>>>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function getOrCreate<K, V>(map: Map<K, V>, key: K, create: () => V): V {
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
    let style: SceneFontKeyV1['style'] = DEFAULT_ITALIC ? 'italic' : 'normal';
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
        } else if (mark.type === 'fontStyle' && typeof markValue === 'string') {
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

function scanTextImages(
  value: unknown,
  nodeId: string,
  references: ImageReferenceIndexV1,
): void {
  if (!isRecord(value)) return;
  if (Array.isArray(value.marks)) {
    for (const mark of value.marks) {
      if (
        !isRecord(mark) ||
        mark.type !== 'fills' ||
        !isRecord(mark.attrs) ||
        !Array.isArray(mark.attrs.value)
      )
        continue;
      for (const fill of mark.attrs.value) {
        if (
          !isRecord(fill) ||
          !isRecord(fill.paint) ||
          fill.paint.type !== 'image' ||
          typeof fill.paint.imageHash !== 'string'
        )
          continue;
        addResourceReference(references, fill.paint.imageHash, nodeId);
      }
    }
  }
  if (Array.isArray(value.content))
    for (const child of value.content)
      scanTextImages(child, nodeId, references);
}

function scanTextTokenReferences(
  value: unknown,
  nodeId: string,
  references: TokenReferenceV1[],
  identities: TokenReferenceIdentityIndexV1,
): void {
  if (!isRecord(value)) return;
  if (Array.isArray(value.marks)) {
    for (const mark of value.marks) {
      if (!isRecord(mark) || !isRecord(mark.attrs)) continue;
      const tokenRef = mark.attrs.tokenRef;
      if (typeof tokenRef === 'string' && tokenRef.length > 0) {
        addTokenReference(references, identities, tokenRef, {
          kind: 'node',
          id: nodeId,
        });
      }
    }
  }
  if (Array.isArray(value.content)) {
    for (const child of value.content) {
      scanTextTokenReferences(child, nodeId, references, identities);
    }
  }
}

function addResourceReference(
  references: Map<string, Set<string>>,
  id: string,
  nodeId: string,
): void {
  if (id.length === 0) return;
  getOrCreate(references, id, () => new Set()).add(nodeId);
}

function addTokenReference(
  references: TokenReferenceV1[],
  identities: TokenReferenceIdentityIndexV1,
  path: string,
  referencedBy: SceneResourceReferenceV1,
): void {
  const byKind = getOrCreate(identities, path, () => new Map());
  const ids = getOrCreate(byKind, referencedBy.kind, () => new Set());
  if (ids.has(referencedBy.id)) return;
  ids.add(referencedBy.id);
  references.push({ path, referencedBy });
}

function scanNodeTokenSources(
  node: NativeSceneSnapshotV4['nodes'][number],
  references: TokenReferenceV1[],
  identities: TokenReferenceIdentityIndexV1,
): void {
  for (const entry of Object.values(
    node.components.valueSources?.sources ?? {},
  )) {
    const sources = [entry.source, entry.modifier?.value];
    if (entry.modifier?.type === 'mix') sources.push(entry.modifier.color);
    for (const source of sources) {
      if (source === undefined) continue;
      for (const path of findReferences(source)) {
        addTokenReference(references, identities, path, {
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

type NativeFontResourceV1 = NativeSceneResourceBundleV2['fonts'][number];
type NativeImageResourceV1 = NativeSceneResourceBundleV2['images'][number];
type SelectedFontResourceV1 = NativeFontResourceV1 | FrozenSceneFontResourceV1;
type SelectedImageResourceV1 =
  | NativeImageResourceV1
  | FrozenSceneImageResourceV1;
type CollectionOwnershipV1 = 'detached' | 'owned';

interface SceneResourceLookupV1 {
  getFont(key: SceneFontKeyV1): SelectedFontResourceV1 | undefined;
  getImage(id: string): SelectedImageResourceV1 | undefined;
  listFonts(): readonly SelectedFontResourceV1[];
}

function createOwnedSceneResourceLookup(
  bundle: NativeSceneResourceBundleV2,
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
    listFonts: () => bundle.fonts,
  };
}

function imageWidth(image: SelectedImageResourceV1): number {
  return 'declaredWidth' in image ? image.declaredWidth : image.width;
}

function imageHeight(image: SelectedImageResourceV1): number {
  return 'declaredHeight' in image ? image.declaredHeight : image.height;
}

function collectSceneResourcesWithOwnership(
  snapshot: NativeSceneSnapshotV4,
  bundle: NativeSceneResourceBundleV2,
  selection: CandidateRenderRootSelectionV1,
  ownership: CollectionOwnershipV1,
  binarySource?: FrozenSceneResourceSourceV1,
): CollectedSceneResourcesV1 {
  const nodeIds = collectNativeSceneSelectedNodeIds(
    snapshot,
    selection.rootIds,
  );
  const nodesById = new Map(snapshot.nodes.map((node) => [node.id, node]));
  const selectedNodes = nodeIds.map((id) => nodesById.get(id)!);
  const fontReferences: FontReferenceIndexV1 = new Map();
  const imageReferences: ImageReferenceIndexV1 = new Map();
  const programReferences: ProgramReferenceIndexV1 = new Map();
  const tokenReferences: TokenReferenceV1[] = [];
  const tokenReferenceIdentities: TokenReferenceIdentityIndexV1 = new Map();
  const modeOverrideReferences: TokenThemeOverrideIndexV1 = new Map();
  for (const node of selectedNodes) {
    if (node.components.text) {
      scanTextFonts(node.components.text.doc, node.id, fontReferences);
      scanTextImages(node.components.text.doc, node.id, imageReferences);
      scanTextTokenReferences(
        node.components.text.doc,
        node.id,
        tokenReferences,
        tokenReferenceIdentities,
      );
    }
    const imageId = node.components.image?.src;
    if (imageId) addResourceReference(imageReferences, imageId, node.id);
    for (const item of node.components.fills?.fills ?? []) {
      if (item.paint.type === 'image') {
        addResourceReference(imageReferences, item.paint.imageHash, node.id);
      }
    }
    for (const item of node.components.strokes?.strokes ?? []) {
      if (item.paint.type === 'image') {
        addResourceReference(imageReferences, item.paint.imageHash, node.id);
      }
    }
    for (const programId of referencedProgramIds([node])) {
      addResourceReference(programReferences, programId, node.id);
    }
    scanNodeTokenSources(node, tokenReferences, tokenReferenceIdentities);
    for (const [themeGroupId, themeId] of Object.entries(
      node.components.themeOverrides?.overrides ?? {},
    )) {
      const byMode = getOrCreate(
        modeOverrideReferences,
        themeGroupId,
        () => new Map(),
      );
      getOrCreate(byMode, themeId, () => new Set()).add(node.id);
    }
  }
  const source: SceneResourceLookupV1 =
    binarySource ??
    (ownership === 'owned'
      ? createOwnedSceneResourceLookup(bundle)
      : createFrozenSceneResourceSource(bundle));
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
  const physicalFonts = new Map<string, SelectedFontResourceV1>();
  const listedFonts = source.listFonts();
  // The owned wire bundle enumerates faces by id. Match its dependency order
  // independently of the order a frozen source uses to register those faces.
  const inputFonts = binarySource
    ? [...listedFonts].sort((a, b) => compareCodeUnits(a.id, b.id))
    : listedFonts;
  for (const resource of inputFonts) {
    if (
      fontReferences
        .get(resource.family)
        ?.get(resource.weight)
        ?.has(resource.style)
    ) {
      const key = JSON.stringify([
        resource.family,
        resource.weight,
        resource.style,
        resource.subsetTag ?? null,
      ]);
      const previous = physicalFonts.get(key);
      if (!previous || compareCodeUnits(resource.id, previous.id) < 0)
        physicalFonts.set(key, resource);
    }
    if (resource.isFallback && !fontsById.has(resource.id))
      fontsById.set(resource.id, resource);
  }
  for (const resource of physicalFonts.values())
    fontsById.set(resource.id, resource);
  const fonts = [...fontsById.values()];
  const imageResolutions = [...imageReferences.entries()]
    .sort(([left], [right]) => compareCodeUnits(left, right))
    .map(([id, nodeIds]) => ({ id, nodeIds, resource: source.getImage(id) }));
  const images: SelectedImageResourceV1[] = [];
  for (const { resource } of imageResolutions) {
    if (resource) images.push(resource);
  }
  const programsById = new Map(
    (bundle.programs ?? []).map((program) => [program.id, program] as const),
  );
  const programResolutions = [...programReferences.entries()]
    .sort(([left], [right]) => compareCodeUnits(left, right))
    .map(([id, nodeIds]) => ({ id, nodeIds, resource: programsById.get(id) }));
  const programs = programResolutions.flatMap(({ resource }) =>
    resource ? [resource] : [],
  );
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
        addDiagnostic(diagnostics, diagnosticIdentities, 'font', resourceId, {
          kind: 'node',
          id: nodeId,
        });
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
  for (const { id, nodeIds, resource } of programResolutions) {
    if (!resource) {
      for (const nodeId of nodeIds) {
        addDiagnostic(diagnostics, diagnosticIdentities, 'program', id, {
          kind: 'node',
          id: nodeId,
        });
      }
    }
  }
  const tokenSetById = new Map(
    bundle.tokenSets.map((set) => [set.id, set] as const),
  );
  const tokenThemeById = new Map(
    bundle.themes.map((mode) => [mode.id, mode] as const),
  );
  const tokenThemeGroupById = new Map(
    bundle.themeGroups.map(
      (collection) => [collection.id, collection] as const,
    ),
  );
  const tokenOwnerSetIdsByPath = new Map<string, Set<string>>();
  for (const set of bundle.tokenSets) {
    for (const path of Object.keys(set.tokens)) {
      getOrCreate(tokenOwnerSetIdsByPath, path, () => new Set()).add(set.id);
    }
  }
  const tokenThemeIdsBySetId = new Map<string, Set<string>>();
  for (const mode of bundle.themes) {
    for (const { tokenSetId } of mode.tokenSetStatuses) {
      getOrCreate(tokenThemeIdsBySetId, tokenSetId, () => new Set()).add(
        mode.id,
      );
    }
  }
  const tokenThemeGroupIdsByThemeId = new Map<string, Set<string>>();
  const tokenThemeIdsByGroupId = new Map<string, Set<string>>();
  for (const collection of bundle.themeGroups) {
    const collectionModeIds = getOrCreate(
      tokenThemeIdsByGroupId,
      collection.id,
      () => new Set(),
    );
    for (const themeId of collection.themeIds) {
      collectionModeIds.add(themeId);
      getOrCreate(tokenThemeGroupIdsByThemeId, themeId, () => new Set()).add(
        collection.id,
      );
    }
  }
  const selectedTokenSetIds = new Set<string>();
  const selectedTokenThemeIds = new Set<string>();
  const selectedTokenThemeGroupIds = new Set<string>();
  const pendingTokenSetIds: string[] = [];
  const pendingTokenThemeIds: string[] = [];
  const pendingTokenThemeGroupIds: string[] = [];
  const selectTokenSet = (setId: string): void => {
    if (selectedTokenSetIds.has(setId)) return;
    selectedTokenSetIds.add(setId);
    pendingTokenSetIds.push(setId);
  };
  const selectTokenTheme = (themeId: string): void => {
    if (selectedTokenThemeIds.has(themeId)) return;
    selectedTokenThemeIds.add(themeId);
    pendingTokenThemeIds.push(themeId);
  };
  const selectTokenThemeGroup = (themeGroupId: string): void => {
    if (selectedTokenThemeGroupIds.has(themeGroupId)) return;
    selectedTokenThemeGroupIds.add(themeGroupId);
    pendingTokenThemeGroupIds.push(themeGroupId);
  };

  for (const [themeGroupId, byMode] of modeOverrideReferences) {
    const collectionExists = tokenThemeGroupById.has(themeGroupId);
    if (collectionExists) selectTokenThemeGroup(themeGroupId);
    for (const [themeId, nodeIds] of byMode) {
      const modeExists = tokenThemeById.has(themeId);
      const modeBelongsToCollection =
        tokenThemeIdsByGroupId.get(themeGroupId)?.has(themeId) === true;
      if (modeExists) selectTokenTheme(themeId);
      for (const nodeId of nodeIds) {
        if (!collectionExists) {
          addDiagnostic(
            diagnostics,
            diagnosticIdentities,
            'theme-group',
            themeGroupId,
            { kind: 'node', id: nodeId },
          );
        }
        if (!modeExists || (collectionExists && !modeBelongsToCollection)) {
          addDiagnostic(diagnostics, diagnosticIdentities, 'theme', themeId, {
            kind: 'node',
            id: nodeId,
          });
        }
      }
    }
  }

  let tokenReferenceIndex = 0;
  let tokenSetIndex = 0;
  let tokenThemeIndex = 0;
  let tokenThemeGroupIndex = 0;
  while (
    tokenReferenceIndex < tokenReferences.length ||
    tokenSetIndex < pendingTokenSetIds.length ||
    tokenThemeIndex < pendingTokenThemeIds.length ||
    tokenThemeGroupIndex < pendingTokenThemeGroupIds.length
  ) {
    while (tokenReferenceIndex < tokenReferences.length) {
      const reference = tokenReferences[tokenReferenceIndex++]!;
      const ownerIds = tokenOwnerSetIdsByPath.get(reference.path);
      if (!ownerIds || ownerIds.size === 0) {
        addDiagnostic(
          diagnostics,
          diagnosticIdentities,
          'token',
          reference.path,
          reference.referencedBy,
        );
      }
      for (const ownerId of ownerIds ?? []) {
        selectTokenSet(ownerId);
      }
    }
    while (tokenSetIndex < pendingTokenSetIds.length) {
      const setId = pendingTokenSetIds[tokenSetIndex++]!;
      const set = tokenSetById.get(setId);
      if (set) {
        for (const [sourcePath, token] of Object.entries(set.tokens)) {
          forEachSource(token.value, (source) => {
            for (const dependencyPath of findReferences(source)) {
              addTokenReference(
                tokenReferences,
                tokenReferenceIdentities,
                dependencyPath,
                { kind: 'token', id: sourcePath },
              );
            }
          });
        }
      }
      for (const themeId of tokenThemeIdsBySetId.get(setId) ?? []) {
        selectTokenTheme(themeId);
      }
    }
    while (tokenThemeIndex < pendingTokenThemeIds.length) {
      const themeId = pendingTokenThemeIds[tokenThemeIndex++]!;
      const mode = tokenThemeById.get(themeId);
      if (!mode) continue;
      for (const { tokenSetId } of mode.tokenSetStatuses) {
        selectTokenSet(tokenSetId);
      }
      for (const themeGroupId of tokenThemeGroupIdsByThemeId.get(themeId) ??
        []) {
        selectTokenThemeGroup(themeGroupId);
      }
    }
    while (tokenThemeGroupIndex < pendingTokenThemeGroupIds.length) {
      const themeGroupId = pendingTokenThemeGroupIds[tokenThemeGroupIndex++]!;
      const collection = tokenThemeGroupById.get(themeGroupId);
      if (!collection) continue;
      for (const themeId of collection.themeIds) {
        selectTokenTheme(themeId);
      }
    }
  }
  const validTokenThemeIds = new Set<string>();
  for (const mode of bundle.themes) {
    if (!selectedTokenThemeIds.has(mode.id)) continue;
    let valid = true;
    for (const { tokenSetId } of mode.tokenSetStatuses) {
      if (!tokenSetById.has(tokenSetId)) {
        valid = false;
        addDiagnostic(
          diagnostics,
          diagnosticIdentities,
          'token-set',
          tokenSetId,
          { kind: 'theme', id: mode.id },
        );
      }
    }
    if (valid) validTokenThemeIds.add(mode.id);
  }
  const validTokenThemeGroupIds = new Set<string>();
  for (const collection of bundle.themeGroups) {
    if (!selectedTokenThemeGroupIds.has(collection.id)) continue;
    let valid = true;
    for (const themeId of collection.themeIds) {
      if (!validTokenThemeIds.has(themeId)) {
        valid = false;
        addDiagnostic(diagnostics, diagnosticIdentities, 'theme', themeId, {
          kind: 'theme-group',
          id: collection.id,
        });
      }
    }
    if (valid) validTokenThemeGroupIds.add(collection.id);
  }
  diagnostics.sort(compareDiagnostics);
  const tokenSets = bundle.tokenSets.filter(({ id }) =>
    selectedTokenSetIds.has(id),
  );
  const themes = bundle.themes.filter(({ id }) => validTokenThemeIds.has(id));
  const themeGroups = bundle.themeGroups.filter(({ id }) =>
    validTokenThemeGroupIds.has(id),
  );
  const activeThemes = bundle.activeThemes.filter(
    ({ themeGroupId, themeId }) =>
      validTokenThemeGroupIds.has(themeGroupId) &&
      validTokenThemeIds.has(themeId),
  );
  const tokenSetOrder = bundle.tokenSetOrder.filter((id) =>
    selectedTokenSetIds.has(id),
  );
  const tokenSetStatuses = Object.freeze(
    Object.fromEntries(
      tokenSetOrder.map((id) => [id, bundle.tokenSetStatuses[id]!] as const),
    ),
  );
  const resources: NativeSceneResourceBundleV2 =
    ownership === 'owned'
      ? Object.freeze({
          schemaVersion: 2,
          fonts: Object.freeze(
            [...(binarySource ? [] : (fonts as NativeFontResourceV1[]))].sort(
              (left, right) => compareCodeUnits(left.id, right.id),
            ),
          ),
          images: Object.freeze(
            [...(binarySource ? [] : (images as NativeImageResourceV1[]))].sort(
              (left, right) => compareCodeUnits(left.id, right.id),
            ),
          ),
          tokenSets: Object.freeze(tokenSets),
          tokenSetOrder: Object.freeze(tokenSetOrder),
          tokenSetStatuses,
          themes: Object.freeze(themes),
          themeGroups: Object.freeze(themeGroups),
          activeThemes: Object.freeze(activeThemes),
          ...(programs.length === 0
            ? {}
            : { programs: Object.freeze(programs) }),
        })
      : createNativeSceneResourceBundle({
          schemaVersion: 2,
          fonts: fonts.map((font) => ({
            id: font.id,
            family: font.family,
            weight: font.weight,
            style: font.style,
            ...(font.subsetTag === undefined
              ? {}
              : { subsetTag: font.subsetTag }),
            ...(font.isFallback ? { isFallback: true } : {}),
            bytes:
              font.bytes instanceof Uint8Array
                ? createCanonicalByteArray(
                    font.bytes,
                    NATIVE_SCENE_RESOURCE_LIMITS.maxEntryBytes,
                  )
                : Array.from(font.bytes),
            contentHash: font.contentHash,
          })),
          images: images.map((image) => ({
            id: image.id,
            mimeType: image.mimeType,
            width: imageWidth(image),
            height: imageHeight(image),
            bytes:
              image.bytes instanceof Uint8Array
                ? createCanonicalByteArray(
                    image.bytes,
                    NATIVE_SCENE_RESOURCE_LIMITS.maxEntryBytes,
                  )
                : Array.from(image.bytes),
            contentHash: image.contentHash,
          })),
          tokenSets,
          tokenSetOrder,
          tokenSetStatuses,
          themes,
          themeGroups,
          activeThemes,
          ...(programs.length === 0 ? {} : { programs }),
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
        ...(font.subsetTag === undefined ? {} : { subsetTag: font.subsetTag }),
        ...(font.isFallback ? { isFallback: true } : {}),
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
  snapshot: NativeSceneSnapshotV4,
  bundle: NativeSceneResourceBundleV2,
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
  snapshot: NativeSceneSnapshotV4,
  bundle: NativeSceneResourceBundleV2,
  selection: CandidateRenderRootSelectionV1,
  binarySource?: FrozenSceneResourceSourceV1,
): CollectedSceneResourcesV1 {
  return collectSceneResourcesWithOwnership(
    snapshot,
    bundle,
    selection,
    'owned',
    binarySource,
  );
}
