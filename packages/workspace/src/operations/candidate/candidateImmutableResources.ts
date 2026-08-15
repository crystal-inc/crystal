import {
  decodeNativeSceneResourceBundle,
  decodeNativeSceneSnapshot,
  encodeNativeSceneSnapshot,
  hashNativeSceneResourceBundle,
  hashNativeSceneResourceEntry,
  hashNativeSceneSnapshot,
  parseNativeSceneSnapshot,
  type NativeSceneResourceBundleV2,
  type NativeSceneSnapshotV4,
} from '@repo/engine/serialization';
import { canBindVariable, type Variable } from '@repo/engine/variables';
import { validateNativeSnapshotResourceClosure } from '../../snapshots/createWorkspaceFromNativeSnapshot';
import { resourceShapeFromTokenSet } from '../../snapshots/variableSetResourceShape';
import {
  CandidateSemanticError,
  type ApplyCandidateOperationsInput,
  type CandidateImmutableResourceContext,
  type CreateCandidateImmutableResourceContextInput,
} from './candidateApplyTypes';
import type {
  CandidateCollectionItem,
  CandidateCollectionItemPatch,
  CandidateNodeInput,
  CandidateTextMark,
} from './candidateOperation';
import { variableKey } from './candidateValidationHelpers';

export function createCandidateImmutableResourceContext(
  input: CreateCandidateImmutableResourceContextInput,
): CandidateImmutableResourceContext {
  const snapshot = parseNativeSceneSnapshot(input.snapshot);
  const resources = decodeNativeSceneResourceBundle(input.resources);
  const decodedGraph = decodeNativeSceneSnapshot(snapshot);
  try {
    validateNativeSnapshotResourceClosure(decodedGraph, resources);
  } finally {
    decodedGraph.destroy();
  }
  return Object.freeze({
    snapshot,
    snapshotHash: hashNativeSceneSnapshot(snapshot),
    resources,
    resourceBundleHash: hashNativeSceneResourceBundle(resources),
  });
}

export interface ValidatedImmutableContext {
  readonly nodeIds: ReadonlySet<string>;
  readonly nodesById: ReadonlyMap<
    string,
    NativeSceneSnapshotV4['nodes'][number]
  >;
  readonly variableSetIds: ReadonlySet<string>;
  readonly variablePaths: readonly {
    readonly setId: string;
    readonly path: string;
  }[];
  readonly variablePathKeys: ReadonlySet<string>;
  readonly variablesByKey: ReadonlyMap<string, Variable>;
  readonly variableCollectionIds: ReadonlySet<string>;
  readonly variableModeIds: ReadonlySet<string>;
  readonly fontFamilies: ReadonlySet<string>;
  readonly imageIds: ReadonlySet<string>;
}

export function validateImmutableContext(
  input: ApplyCandidateOperationsInput,
  options: { readonly requireLiveSnapshotMatch: boolean } = {
    requireLiveSnapshotMatch: true,
  },
): ValidatedImmutableContext {
  if (
    !input.resources ||
    typeof input.resources !== 'object' ||
    Array.isArray(input.resources)
  ) {
    throw new CandidateSemanticError(
      'invalid-operation',
      null,
      'resources must be an object',
    );
  }
  const resourceKeys = Object.keys(input.resources);
  const expectedResourceKeys = [
    'snapshot',
    'snapshotHash',
    'resources',
    'resourceBundleHash',
  ];
  if (
    resourceKeys.length !== expectedResourceKeys.length ||
    expectedResourceKeys.some((key) => !resourceKeys.includes(key))
  ) {
    throw new CandidateSemanticError(
      'invalid-operation',
      null,
      'resources must contain exactly snapshot, snapshotHash, resources, and resourceBundleHash',
    );
  }
  const graph = input.page.sceneGraph;
  const store = input.workspace.variableStore;
  let snapshot: NativeSceneSnapshotV4;
  let resources: NativeSceneResourceBundleV2;
  try {
    snapshot = parseNativeSceneSnapshot(input.resources.snapshot);
    resources = decodeNativeSceneResourceBundle(input.resources.resources);
  } catch (cause) {
    throw new CandidateSemanticError(
      'invalid-operation',
      null,
      cause instanceof Error ? cause.message : String(cause),
    );
  }
  if (input.resources.snapshotHash !== hashNativeSceneSnapshot(snapshot)) {
    throw new CandidateSemanticError(
      'invalid-operation',
      null,
      'Immutable snapshot hash mismatch',
    );
  }
  if (
    input.resources.resourceBundleHash !==
    hashNativeSceneResourceBundle(resources)
  ) {
    throw new CandidateSemanticError(
      'invalid-operation',
      null,
      'Immutable resource bundle hash mismatch',
    );
  }

  const nodeIds = new Set(snapshot.nodes.map(({ id }) => id));
  const nodesById = new Map(snapshot.nodes.map((node) => [node.id, node]));
  if (options.requireLiveSnapshotMatch && snapshot.rootIds.length > 0) {
    let actual: NativeSceneSnapshotV4;
    try {
      actual = encodeNativeSceneSnapshot(graph, snapshot.rootIds);
    } catch (cause) {
      throw new CandidateSemanticError(
        'invalid-reference',
        null,
        cause instanceof Error ? cause.message : String(cause),
      );
    }
    if (hashNativeSceneSnapshot(actual) !== input.resources.snapshotHash) {
      throw new CandidateSemanticError(
        'frozen-definition',
        null,
        'Workspace component definitions do not match the immutable snapshot',
      );
    }
  }

  const variableSetIds = new Set(resources.tokenSets.map(({ id }) => id));
  const variableCollectionIds = new Set(
    resources.themeGroups.map(({ id }) => id),
  );
  const variableModeIds = new Set(resources.themes.map(({ id }) => id));
  const liveTokenSetOrder = store
    .getSetOrder()
    .filter((setId) => variableSetIds.has(setId));
  if (
    liveTokenSetOrder.length !== resources.tokenSetOrder.length ||
    liveTokenSetOrder.some((setId, index) => setId !== resources.tokenSetOrder[index])
  ) {
    throw new CandidateSemanticError(
      'frozen-definition',
      null,
      'Immutable Token Set order has changed',
    );
  }
  for (const setId of resources.tokenSetOrder) {
    const liveStatus = store.getManualSetStatus(setId);
    const persistedLiveStatus = liveStatus === 'source' ? 'reference-only' : liveStatus;
    if (persistedLiveStatus !== resources.tokenSetStatuses[setId]) {
      throw new CandidateSemanticError(
        'frozen-definition',
        null,
        `Immutable Token Set status for "${setId}" has changed`,
      );
    }
  }
  const variablePaths: { setId: string; path: string }[] = [];
  const variablePathKeys = new Set<string>();
  const variablesByKey = new Map<string, Variable>();
  for (const set of resources.tokenSets) {
    const actual = store.getSet(set.id);
    if (!actual) {
      throw new CandidateSemanticError(
        'invalid-reference',
        null,
        `Immutable variable set "${set.id}" does not exist`,
      );
    }
    // The bundle's hash covers the PORTABLE set (path-keyed, identity-free);
    // the store holds the identity-keyed one. Project before hashing, or every
    // authorized set would read as "changed".
    if (
      hashNativeSceneResourceEntry(
        'token-set',
        omitUndefined(resourceShapeFromTokenSet(actual)),
      ) !== set.contentHash
    ) {
      throw new CandidateSemanticError(
        'frozen-definition',
        null,
        `Immutable variable set "${set.id}" has changed`,
      );
    }
    for (const [path, definition] of Object.entries(set.tokens)) {
      const key = variableKey(set.id, path);
      variablePathKeys.add(key);
      variablePaths.push({ setId: set.id, path });
      variablesByKey.set(key, structuredClone(definition) as Variable);
    }
  }
  for (const mode of resources.themes) {
    const actual = store.getVariableMode(mode.id);
    if (
      !actual ||
      hashNativeSceneResourceEntry('theme', omitUndefined({
        id: actual.id,
        name: actual.name,
        themeGroupName: actual.group,
        tokenSetStatuses: actual.selectedSets.map(({ setId, status }) => ({
          tokenSetId: setId,
          status: status === 'source' ? 'reference-only' : status,
        })),
      })) !==
        mode.contentHash
    ) {
      throw new CandidateSemanticError(
        'frozen-definition',
        null,
        `Immutable variable mode "${mode.id}" is missing or changed`,
      );
    }
  }
  for (const collection of resources.themeGroups) {
    const actual = store.getVariableCollection(collection.id);
    if (
      !actual ||
      hashNativeSceneResourceEntry(
        'theme-group',
        omitUndefined({
          id: actual.id,
          name: actual.name,
          themeIds: actual.modeIds,
        }),
      ) !== collection.contentHash
    ) {
      throw new CandidateSemanticError(
        'frozen-definition',
        null,
        `Immutable variable collection "${collection.id}" is missing or changed`,
      );
    }
  }
  for (const active of resources.activeThemes) {
    if (
      store.getActiveVariableModes().get(active.themeGroupId) !== active.themeId
    ) {
      throw new CandidateSemanticError(
        'frozen-definition',
        null,
        `Immutable active mode for "${active.themeGroupId}" has changed`,
      );
    }
  }
  for (const font of resources.fonts) {
    const actual = input.workspace.getFont(font.id);
    if (
      !actual ||
      actual.family !== font.family ||
      actual.weight !== font.weight ||
      actual.italic !== (font.style === 'italic') ||
      !bytesEqual(actual.bytes, font.bytes)
    ) {
      throw new CandidateSemanticError(
        'frozen-definition',
        null,
        `Immutable font "${font.id}" is missing or changed`,
      );
    }
  }
  for (const image of resources.images) {
    if (!bytesEqual(input.workspace.getImage(image.id), image.bytes)) {
      throw new CandidateSemanticError(
        'frozen-definition',
        null,
        `Immutable image "${image.id}" is missing or changed`,
      );
    }
  }
  return {
    nodeIds,
    nodesById,
    variableSetIds,
    variablePaths,
    variablePathKeys,
    variablesByKey,
    variableCollectionIds,
    variableModeIds,
    fontFamilies: new Set(resources.fonts.map(({ family }) => family)),
    imageIds: new Set(resources.images.map(({ id }) => id)),
  };
}

export function validateNodeResourceReferences(
  node: CandidateNodeInput,
  resources: ValidatedImmutableContext,
  operationIndex: number,
): void {
  if (node.components.image) {
    requireAuthorizedImage(
      node.components.image.src,
      resources,
      operationIndex,
    );
  }
  for (const fill of node.components.fills?.fills ?? []) {
    validateCollectionResourceReference(fill, resources, operationIndex);
  }
  for (const stroke of node.components.strokes?.strokes ?? []) {
    validateCollectionResourceReference(stroke, resources, operationIndex);
  }
}

export function canBindVariableToTextMark(
  variable: Variable,
  mark: CandidateTextMark,
): boolean {
  switch (mark.type) {
    case 'fontSize':
    case 'fontFamily':
    case 'fontWeight':
    case 'lineHeight':
    case 'letterSpacing':
    case 'textCase':
    case 'textDecoration':
      return canBindVariable(variable, { kind: 'text', field: mark.type });
    case 'color':
    case 'textDecorationColor':
      return variable.type === 'color';
    case 'fontStyle':
    case 'textDecorationStyle':
    case 'hyperlink':
      return variable.type === 'string';
    case 'textDecorationOffset':
    case 'textDecorationThickness':
      return variable.type === 'number';
    case 'textDecorationSkipInk':
      return variable.type === 'boolean';
  }
}

export function validateCollectionResourceReference(
  value:
    | CandidateCollectionItem['value']
    | CandidateCollectionItemPatch['value'],
  resources: ValidatedImmutableContext,
  operationIndex: number,
): void {
  if ('paint' in value && value.paint.type === 'image') {
    requireAuthorizedImage(value.paint.imageHash, resources, operationIndex);
  }
}

export function requireAuthorizedImage(
  id: string,
  resources: ValidatedImmutableContext,
  operationIndex: number,
): void {
  if (!resources.imageIds.has(id)) {
    throw new CandidateSemanticError(
      'invalid-reference',
      operationIndex,
      `Image "${id}" is not an authorized immutable resource`,
    );
  }
}

function bytesEqual(
  actual: Uint8Array | null,
  expected: readonly number[],
): boolean {
  return (
    actual !== null &&
    actual.length === expected.length &&
    actual.every((value, index) => value === expected[index])
  );
}

function omitUndefined<T extends object>(value: T): object;
function omitUndefined(value: unknown): unknown;
function omitUndefined(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(omitUndefined);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, child]) => child !== undefined)
      .map(([key, child]) => [key, omitUndefined(child)]),
  );
}
