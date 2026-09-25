import {
  decodeNativeSceneResourceBundle,
  hashCandidateResourceManifest,
  decodeNativeSceneSnapshot,
  encodeNativeSceneSnapshot,
  hashNativeSceneResourceBundle,
  hashNativeSceneResourceEntry,
  hashNativeSceneSnapshot,
  parseNativeSceneSnapshot,
  type CandidateResourceManifestV1,
  type NativeSceneResourceBundleV2,
  type NativeSceneSnapshotV4,
} from '@repo/engine/serialization';
import { canBindToken, type Token } from '@repo/engine/tokens';
import type { WorkspaceBinaryResourceBundle } from '../../doc/WorkspaceDoc';
import { validateNativeSnapshotResourceClosure } from '../../snapshots/createWorkspaceFromNativeSnapshot';
import { resourceShapeFromTokenSet } from '../../snapshots/tokenSetResourceShape';
import {
  CandidateSemanticError,
  type ApplyCandidateOperationsInput,
  type CandidateImmutableResourceContext,
  type PreparedCandidateImmutableResourceContext,
  type CreateCandidateImmutableResourceContextInput,
} from './candidateApplyTypes';
import type {
  CandidateCollectionItem,
  CandidateCollectionItemPatch,
  CandidateNodeInput,
  CandidateTextMark,
} from './candidateOperation';
import { tokenKey } from './candidateValidationHelpers';
import {
  createPreparedCandidateResourceBundle,
  disposePreparedCandidateResourceBundle,
  isPreparedCandidateResourceBundle,
  type PreparedCandidateResourceStoreV1,
} from './preparedCandidateResourceStore';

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

export function createPreparedCandidateImmutableResourceContext(input: {
  readonly snapshot: unknown;
  readonly manifest: unknown;
  readonly store: PreparedCandidateResourceStoreV1;
}): PreparedCandidateImmutableResourceContext {
  const snapshot = parseNativeSceneSnapshot(input.snapshot);
  const resources = createPreparedCandidateResourceBundle({
    manifest: input.manifest,
    store: input.store,
  });
  const decodedGraph = decodeNativeSceneSnapshot(snapshot);
  try {
    validateNativeSnapshotResourceClosure(decodedGraph, resources.manifest);
  } finally {
    decodedGraph.destroy();
  }
  return Object.freeze({
    snapshot,
    snapshotHash: hashNativeSceneSnapshot(snapshot),
    resources,
    resourceBundleHash: hashCandidateResourceManifest(resources.manifest),
  });
}

export function disposePreparedCandidateImmutableResourceContext(
  context: PreparedCandidateImmutableResourceContext,
): void {
  disposePreparedCandidateResourceBundle(context.resources);
}

export interface ValidatedImmutableContext {
  readonly nodeIds: ReadonlySet<string>;
  readonly nodesById: ReadonlyMap<
    string,
    NativeSceneSnapshotV4['nodes'][number]
  >;
  readonly tokenSetIds: ReadonlySet<string>;
  readonly tokenPaths: readonly {
    readonly setId: string;
    readonly path: string;
  }[];
  readonly tokenPathKeys: ReadonlySet<string>;
  readonly tokensByKey: ReadonlyMap<string, Token>;
  readonly themeGroupIds: ReadonlySet<string>;
  readonly themeIds: ReadonlySet<string>;
  readonly fontFamilies: ReadonlySet<string>;
  readonly imageIds: ReadonlySet<string>;
  /**
   * Frozen fonts and images the target document does not hold yet, which the
   * mutation that validated this context must write before its operations.
   * Always empty unless the caller allowed introduction.
   */
  readonly introducedBinaryResources: WorkspaceBinaryResourceBundle;
}

export interface ValidateImmutableContextOptions {
  readonly requireLiveSnapshotMatch: boolean;
  /**
   * An accepted candidate brings its own authorized fonts and images into the
   * document it is committed to: a fresh draft holds none of the resources its
   * text and image nodes need. An ABSENT entry is then introduced by the same
   * transaction; an entry the document already holds with different contents
   * is still a frozen-definition violation.
   */
  readonly introduceAbsentBinaryResources?: boolean;
}

export function validateImmutableContext(
  input: ApplyCandidateOperationsInput,
  options: ValidateImmutableContextOptions = {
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
  const store = input.workspace.tokenStore;
  let snapshot: NativeSceneSnapshotV4;
  let resources: NativeSceneResourceBundleV2 | CandidateResourceManifestV1;
  const prepared = isPreparedCandidateResourceBundle(input.resources.resources)
    ? input.resources.resources
    : null;
  try {
    snapshot = parseNativeSceneSnapshot(input.resources.snapshot);
    resources =
      prepared === null
        ? decodeNativeSceneResourceBundle(input.resources.resources)
        : prepared.manifest;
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
  const actualResourceHash =
    prepared === null
      ? hashNativeSceneResourceBundle(resources)
      : hashCandidateResourceManifest(prepared.manifest);
  if (input.resources.resourceBundleHash !== actualResourceHash) {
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

  const tokenSetIds = new Set(resources.tokenSets.map(({ id }) => id));
  const themeGroupIds = new Set(resources.themeGroups.map(({ id }) => id));
  const themeIds = new Set(resources.themes.map(({ id }) => id));
  const liveTokenSetOrder = store
    .getSetOrder()
    .filter((setId) => tokenSetIds.has(setId));
  if (
    liveTokenSetOrder.length !== resources.tokenSetOrder.length ||
    liveTokenSetOrder.some(
      (setId, index) => setId !== resources.tokenSetOrder[index],
    )
  ) {
    throw new CandidateSemanticError(
      'frozen-definition',
      null,
      'Immutable Token Set order has changed',
    );
  }
  for (const setId of resources.tokenSetOrder) {
    if (
      store.getManualTokenSetStatus(setId) !== resources.tokenSetStatuses[setId]
    ) {
      throw new CandidateSemanticError(
        'frozen-definition',
        null,
        `Immutable Token Set status for "${setId}" has changed`,
      );
    }
  }
  const tokenPaths: { setId: string; path: string }[] = [];
  const tokenPathKeys = new Set<string>();
  const tokensByKey = new Map<string, Token>();
  for (const set of resources.tokenSets) {
    const actual = store.getSet(set.id);
    if (!actual) {
      throw new CandidateSemanticError(
        'invalid-reference',
        null,
        `Immutable token set "${set.id}" does not exist`,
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
        `Immutable token set "${set.id}" has changed`,
      );
    }
    for (const [path, definition] of Object.entries(set.tokens)) {
      const key = tokenKey(set.id, path);
      tokenPathKeys.add(key);
      tokenPaths.push({ setId: set.id, path });
      tokensByKey.set(key, structuredClone(definition) as Token);
    }
  }
  for (const mode of resources.themes) {
    const actual = store.getTokenTheme(mode.id);
    if (
      !actual ||
      hashNativeSceneResourceEntry(
        'theme',
        omitUndefined({
          id: actual.id,
          name: actual.name,
          themeGroupId: actual.groupId,
          tokenSetStatuses: actual.sets.map(({ setId, status }) => ({
            tokenSetId: setId,
            status,
          })),
        }),
      ) !== mode.contentHash
    ) {
      throw new CandidateSemanticError(
        'frozen-definition',
        null,
        `Immutable token mode "${mode.id}" is missing or changed`,
      );
    }
  }
  for (const collection of resources.themeGroups) {
    const actual = store.getTokenThemeGroup(collection.id);
    if (
      !actual ||
      hashNativeSceneResourceEntry(
        'theme-group',
        omitUndefined({
          id: actual.id,
          name: actual.name,
          themeIds: actual.themeIds,
        }),
      ) !== collection.contentHash
    ) {
      throw new CandidateSemanticError(
        'frozen-definition',
        null,
        `Immutable token collection "${collection.id}" is missing or changed`,
      );
    }
  }
  for (const active of resources.activeThemes) {
    if (
      store.getActiveTokenThemes().get(active.themeGroupId) !== active.themeId
    ) {
      throw new CandidateSemanticError(
        'frozen-definition',
        null,
        `Immutable active mode for "${active.themeGroupId}" has changed`,
      );
    }
  }
  const preparedMismatch =
    prepared === null
      ? null
      : input.workspace.findPreparedCandidateResourceMismatch(prepared);
  if (preparedMismatch !== null) {
    throw new CandidateSemanticError(
      'frozen-definition',
      null,
      `Immutable ${preparedMismatch.kind} "${preparedMismatch.id}" is missing or changed`,
    );
  }
  const introducedFonts: WorkspaceBinaryResourceBundle['fonts'][number][] = [];
  const introducedImages: WorkspaceBinaryResourceBundle['images'][number][] = [];
  for (const font of prepared === null ? resources.fonts : []) {
    const actual = input.workspace.getFont(font.id);
    const expectedBytes = (font as NativeSceneResourceBundleV2['fonts'][number])
      .bytes;
    if (!actual && options.introduceAbsentBinaryResources === true) {
      introducedFonts.push({
        id: font.id,
        family: font.family,
        weight: font.weight,
        italic: font.style === 'italic',
        bytes: Uint8Array.from(expectedBytes),
      });
      continue;
    }
    if (
      !actual ||
      actual.family !== font.family ||
      actual.weight !== font.weight ||
      actual.italic !== (font.style === 'italic') ||
      !bytesEqual(actual.bytes, expectedBytes)
    ) {
      throw new CandidateSemanticError(
        'frozen-definition',
        null,
        `Immutable font "${font.id}" is missing or changed`,
      );
    }
  }
  for (const image of prepared === null ? resources.images : []) {
    const expectedBytes = (
      image as NativeSceneResourceBundleV2['images'][number]
    ).bytes;
    const actualImage = input.workspace.getImage(image.id);
    if (actualImage === null && options.introduceAbsentBinaryResources === true) {
      introducedImages.push({ id: image.id, bytes: Uint8Array.from(expectedBytes) });
      continue;
    }
    if (!bytesEqual(actualImage, expectedBytes)) {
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
    tokenSetIds,
    tokenPaths,
    tokenPathKeys,
    tokensByKey,
    themeGroupIds,
    themeIds,
    fontFamilies: new Set(resources.fonts.map(({ family }) => family)),
    imageIds: new Set(resources.images.map(({ id }) => id)),
    introducedBinaryResources: Object.freeze({
      fonts: Object.freeze(introducedFonts),
      images: Object.freeze(introducedImages),
    }),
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

export function canBindTokenToTextMark(
  token: Token,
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
      return canBindToken(token, { kind: 'text', field: mark.type });
    case 'color':
    case 'textDecorationColor':
      return token.type === 'color';
    // Free text, keyword styles and flags have no Token type in the model, so
    // nothing can be bound to them — only a literal reaches these marks.
    case 'fontStyle':
    case 'textDecorationStyle':
    case 'hyperlink':
    case 'textDecorationSkipInk':
      return false;
    case 'textDecorationOffset':
    case 'textDecorationThickness':
      return token.type === 'number';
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
  expected: Uint8Array | readonly number[],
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
