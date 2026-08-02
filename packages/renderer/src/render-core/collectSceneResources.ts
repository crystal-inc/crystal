import {
  createNativeSceneResourceBundle,
  decodeNativeSceneSnapshot,
  encodeNativeSceneSnapshot,
  type NativeSceneNodeComponentsSnapshot,
  type NativeSceneResourceBundleV1,
  type NativeSceneSnapshotV1,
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
  component: 'none',
  componentSet: 'component-reference',
  instance: 'component-reference',
  componentPropertyDefs: 'component-reference',
  componentPropertyRefs: 'component-reference',
  componentProperties: 'component-reference',
  valueSources: 'variable',
  variableModeOverrides: 'variable-mode',
} satisfies Readonly<
  Record<keyof NativeSceneNodeComponentsSnapshot, SceneResourceTraversalPolicyV1>
>);

interface FontReferenceV1 extends SceneFontKeyV1 {
  readonly nodeId: string;
}

interface VariableReferenceV1 {
  readonly path: string;
  readonly referencedBy: SceneResourceReferenceV1;
}

interface VariableModeOverrideReferenceV1 {
  readonly collectionId: string;
  readonly modeId: string;
  readonly nodeId: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function addFontReference(
  references: FontReferenceV1[],
  reference: FontReferenceV1,
): void {
  if (
    !references.some(
      (candidate) =>
        candidate.family === reference.family &&
        candidate.weight === reference.weight &&
        candidate.style === reference.style &&
        candidate.nodeId === reference.nodeId,
    )
  ) {
    references.push(reference);
  }
}

function scanTextFonts(
  value: unknown,
  nodeId: string,
  references: FontReferenceV1[],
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
    addFontReference(references, { family, weight, style, nodeId });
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
): void {
  if (!isRecord(value)) return;
  if (Array.isArray(value.marks)) {
    for (const mark of value.marks) {
      if (!isRecord(mark) || !isRecord(mark.attrs)) continue;
      const variableRef = mark.attrs.variableRef;
      if (typeof variableRef === 'string' && variableRef.length > 0) {
        addVariableReference(references, variableRef, {
          kind: 'node',
          id: nodeId,
        });
      }
    }
  }
  if (Array.isArray(value.content)) {
    for (const child of value.content) {
      scanTextVariableReferences(child, nodeId, references);
    }
  }
}

function addImageReference(
  references: Array<{ readonly id: string; readonly nodeId: string }>,
  id: string,
  nodeId: string,
): void {
  if (
    id.length > 0 &&
    !references.some(
      (candidate) => candidate.id === id && candidate.nodeId === nodeId,
    )
  ) {
    references.push({ id, nodeId });
  }
}

function addVariableReference(
  references: VariableReferenceV1[],
  path: string,
  referencedBy: SceneResourceReferenceV1,
): void {
  if (
    !references.some(
      (candidate) =>
        candidate.path === path &&
        candidate.referencedBy.kind === referencedBy.kind &&
        candidate.referencedBy.id === referencedBy.id,
    )
  ) {
    references.push({ path, referencedBy });
  }
}

function scanNodeVariableSources(
  node: NativeSceneSnapshotV1['nodes'][number],
  references: VariableReferenceV1[],
): void {
  for (const entry of Object.values(node.components.valueSources?.sources ?? {})) {
    const sources = [entry.source, entry.modifier?.value];
    if (entry.modifier?.type === 'mix') sources.push(entry.modifier.color);
    for (const source of sources) {
      if (source === undefined) continue;
      for (const path of findReferences(source)) {
        addVariableReference(references, path, { kind: 'node', id: node.id });
      }
    }
  }
}

function addDiagnostic(
  diagnostics: SceneResourceCollectionDiagnosticV1[],
  resourceKind: SceneResourceCollectionDiagnosticV1['resourceKind'],
  resourceId: string,
  referencedBy: SceneResourceReferenceV1,
): void {
  if (
    diagnostics.some(
      (candidate) =>
        candidate.kind === 'missing-resource' &&
        candidate.resourceKind === resourceKind &&
        candidate.resourceId === resourceId &&
        candidate.referencedBy.kind === referencedBy.kind &&
        candidate.referencedBy.id === referencedBy.id,
    )
  ) {
    return;
  }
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

function compareFontReferences(
  left: FontReferenceV1,
  right: FontReferenceV1,
): number {
  return (
    compareCodeUnits(left.family, right.family) ||
    left.weight - right.weight ||
    (left.style === right.style ? 0 : left.style === 'normal' ? -1 : 1) ||
    compareCodeUnits(left.nodeId, right.nodeId)
  );
}

function uniqueFontResources(
  references: readonly FontReferenceV1[],
  lookup: (key: SceneFontKeyV1) => FrozenSceneFontResourceV1 | undefined,
): FrozenSceneFontResourceV1[] {
  const resources: FrozenSceneFontResourceV1[] = [];
  for (const reference of references) {
    const resource = lookup(reference);
    if (resource && !resources.some(({ id }) => id === resource.id)) {
      resources.push(resource);
    }
  }
  return resources;
}

function uniqueImageResources(
  references: readonly { readonly id: string }[],
  lookup: (id: string) => FrozenSceneImageResourceV1 | undefined,
): FrozenSceneImageResourceV1[] {
  const resources: FrozenSceneImageResourceV1[] = [];
  for (const { id } of references) {
    const resource = lookup(id);
    if (resource && !resources.some((candidate) => candidate.id === id)) {
      resources.push(resource);
    }
  }
  return resources.sort((left, right) => compareCodeUnits(left.id, right.id));
}

export function collectSceneResources(
  snapshot: NativeSceneSnapshotV1,
  bundle: NativeSceneResourceBundleV1,
  selection: CandidateRenderRootSelectionV1,
): CollectedSceneResourcesV1 {
  const selectedSnapshot = encodeNativeSceneSnapshot(
    decodeNativeSceneSnapshot(snapshot),
    selection.rootIds,
  );
  const nodeIds = Object.freeze(
    [...new Set(selectedSnapshot.nodes.map(({ id }) => id))].sort((a, b) =>
      a < b ? -1 : a > b ? 1 : 0,
    ),
  );
  const fontReferences: FontReferenceV1[] = [];
  const imageReferences: Array<{ readonly id: string; readonly nodeId: string }> =
    [];
  const variableReferences: VariableReferenceV1[] = [];
  const modeOverrideReferences: VariableModeOverrideReferenceV1[] = [];
  for (const node of selectedSnapshot.nodes) {
    if (node.components.text) {
      scanTextFonts(node.components.text.doc, node.id, fontReferences);
      scanTextVariableReferences(
        node.components.text.doc,
        node.id,
        variableReferences,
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
    scanNodeVariableSources(node, variableReferences);
    for (const [collectionId, modeId] of Object.entries(
      node.components.variableModeOverrides?.overrides ?? {},
    )) {
      if (
        !modeOverrideReferences.some(
          (reference) =>
            reference.collectionId === collectionId &&
            reference.modeId === modeId &&
            reference.nodeId === node.id,
        )
      ) {
        modeOverrideReferences.push({ collectionId, modeId, nodeId: node.id });
      }
    }
  }
  fontReferences.sort(compareFontReferences);
  imageReferences.sort(
    (left, right) =>
      compareCodeUnits(left.id, right.id) ||
      compareCodeUnits(left.nodeId, right.nodeId),
  );
  const source = createFrozenSceneResourceSource(bundle);
  const fonts = uniqueFontResources(fontReferences, (key) =>
    source.getFont(key),
  );
  const images = uniqueImageResources(imageReferences, (id) =>
    source.getImage(id),
  );
  const diagnostics: SceneResourceCollectionDiagnosticV1[] = [];
  for (const reference of fontReferences) {
    if (!source.getFont(reference)) {
      addDiagnostic(
        diagnostics,
        'font',
        JSON.stringify([
          reference.family,
          reference.weight,
          reference.style,
        ]),
        { kind: 'node', id: reference.nodeId },
      );
    }
  }
  for (const reference of imageReferences) {
    if (!source.getImage(reference.id)) {
      addDiagnostic(diagnostics, 'image', reference.id, {
        kind: 'node',
        id: reference.nodeId,
      });
    }
  }
  const selectedVariableSetIds = new Set<string>();
  const scannedVariableSetIds = new Set<string>();
  const selectedVariableModeIds = new Set<string>();
  const selectedVariableCollectionIds = new Set<string>();
  const selectVariableSet = (setId: string): boolean => {
    const added = !selectedVariableSetIds.has(setId);
    selectedVariableSetIds.add(setId);
    if (scannedVariableSetIds.has(setId)) return added;
    const set = bundle.variableSets.find(({ id }) => id === setId);
    if (!set) return added;
    scannedVariableSetIds.add(setId);
    for (const [sourcePath, variable] of Object.entries(set.variables)) {
      forEachSource(variable.value, (source) => {
        for (const dependencyPath of findReferences(source)) {
          addVariableReference(variableReferences, dependencyPath, {
            kind: 'variable',
            id: sourcePath,
          });
        }
      });
    }
    return added;
  };

  for (const override of modeOverrideReferences) {
    if (
      bundle.variableCollections.some(
        ({ id }) => id === override.collectionId,
      )
    ) {
      selectedVariableCollectionIds.add(override.collectionId);
    } else {
      addDiagnostic(
        diagnostics,
        'variable-collection',
        override.collectionId,
        { kind: 'node', id: override.nodeId },
      );
    }
    if (bundle.variableModes.some(({ id }) => id === override.modeId)) {
      selectedVariableModeIds.add(override.modeId);
    } else {
      addDiagnostic(diagnostics, 'variable-mode', override.modeId, {
        kind: 'node',
        id: override.nodeId,
      });
    }
  }

  let variableReferenceIndex = 0;
  let changed = true;
  while (changed || variableReferenceIndex < variableReferences.length) {
    changed = false;
    while (variableReferenceIndex < variableReferences.length) {
      const reference = variableReferences[variableReferenceIndex++]!;
      const owners = bundle.variableSets.filter((set) =>
        Object.hasOwn(set.variables, reference.path),
      );
      if (owners.length === 0) {
        addDiagnostic(
          diagnostics,
          'variable',
          reference.path,
          reference.referencedBy,
        );
      }
      for (const owner of owners) {
        if (selectVariableSet(owner.id)) changed = true;
      }
    }

    for (const mode of bundle.variableModes) {
      if (
        mode.selectedSets.some(({ setId }) =>
          selectedVariableSetIds.has(setId),
        ) &&
        !selectedVariableModeIds.has(mode.id)
      ) {
        selectedVariableModeIds.add(mode.id);
        changed = true;
      }
    }
    for (const mode of bundle.variableModes) {
      if (!selectedVariableModeIds.has(mode.id)) continue;
      for (const { setId } of mode.selectedSets) {
        if (selectVariableSet(setId)) changed = true;
      }
      for (const collection of bundle.variableCollections) {
        if (
          collection.modeIds.includes(mode.id) &&
          !selectedVariableCollectionIds.has(collection.id)
        ) {
          selectedVariableCollectionIds.add(collection.id);
          changed = true;
        }
      }
    }
    for (const collection of bundle.variableCollections) {
      if (!selectedVariableCollectionIds.has(collection.id)) continue;
      for (const modeId of collection.modeIds) {
        if (!selectedVariableModeIds.has(modeId)) {
          selectedVariableModeIds.add(modeId);
          changed = true;
        }
      }
    }
  }
  const validVariableModeIds = new Set<string>();
  for (const mode of bundle.variableModes) {
    if (!selectedVariableModeIds.has(mode.id)) continue;
    let valid = true;
    for (const { setId } of mode.selectedSets) {
      if (!bundle.variableSets.some(({ id }) => id === setId)) {
        valid = false;
        addDiagnostic(diagnostics, 'variable-set', setId, {
          kind: 'variable-mode',
          id: mode.id,
        });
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
        addDiagnostic(diagnostics, 'variable-mode', modeId, {
          kind: 'variable-collection',
          id: collection.id,
        });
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
  const resources = createNativeSceneResourceBundle({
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
      width: image.declaredWidth,
      height: image.declaredHeight,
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
        declaredWidth: image.declaredWidth,
        declaredHeight: image.declaredHeight,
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
