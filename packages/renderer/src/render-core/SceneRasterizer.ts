import {
  assertRasterBundleBudget,
  isRasterByteSource,
  selectRasterByteSource,
  type FrozenSceneResourceSourceV1,
} from './SceneResourceSource';
import { devTrace, devTraceId, isCanonicalByteArray } from '@repo/shared';
import type { ExportReport } from '@repo/engine/export';
import type { Bounds } from '@repo/engine/geometry';
import type { TransformComponent } from '@repo/engine/nodes';
import type {
  NativeSceneResourceDecodeLimitDetails,
  NativeSceneResourceBundleV2,
  NativeSceneSnapshotV4,
} from '@repo/engine/serialization';
import {
  decodeNativeSceneResourceBundle,
  hashNativeSceneSnapshot,
  NATIVE_SCENE_RESOURCE_LIMITS,
  NATIVE_SCENE_SNAPSHOT_LIMITS,
  parseNativeSceneSnapshot,
} from '@repo/engine/serialization';
import type {
  CandidateRasterizerFailureV1,
  CandidateRenderDegradationV1,
  CandidateRenderDiagnosticV1,
  CandidateRendererIdentityV1,
  CandidateRenderRequiredResourceV1,
  CandidateRenderRootSelectionV1,
  CanonicalMaterializationForRenderV1,
} from './candidateRenderContracts';
import {
  collectOwnedSceneResources,
  type SceneResourceCollectionDiagnosticV1,
} from './collectSceneResources';
import {
  CANDIDATE_RENDER_LIMITS,
  isCandidateOutputBytesWithinLimits,
  isCandidateResourceBudgetWithinLimits,
  isCandidateRootCountWithinLimits,
  isCandidateScaleWithinLimits,
  isCandidateScaledDimensionWithinLimits,
  isCandidateScaledPixelCountWithinLimits,
  isCandidateWallTimeWithinLimits,
} from './candidateRenderLimits';
import {
  isAbortSignalAborted,
  isGenuineAbortSignal,
} from './abortSignalBoundary';

export type SceneRasterizerBackgroundV1 =
  | { readonly kind: 'transparent' }
  | { readonly kind: 'solid'; readonly rgba: number };

export interface SceneRasterizerViewportV1 {
  readonly scale: number;
  readonly width: number;
  readonly height: number;
  readonly contentsOnly: boolean;
  readonly background: SceneRasterizerBackgroundV1;
  readonly maxOutputBytes: number;
}

export interface SceneRasterizerSelectionFitV1 {
  readonly kind: 'fit-selection';
  readonly maxEdgePx: number;
  readonly maxScale: number;
}

/** Final canonical layout and framing, before translating the picture to its origin. */
export interface SceneRasterizerSelectionFrameV1 {
  readonly bounds: Bounds;
  readonly scale: number;
  readonly roots: readonly { readonly id: string; readonly bounds: Bounds }[];
  readonly geometry: readonly {
    readonly id: string;
    readonly transform: Readonly<TransformComponent>;
  }[];
}

/** Request-scoped, numeric-only diagnostics. Never part of rendering authority. */
export interface SceneRasterizerPhaseEventV1 {
  readonly stage:
    | 'preflight'
    | 'snapshot'
    | 'session'
    | 'resources'
    | 'geometry'
    | 'apply'
    | 'settle'
    | 'export'
    | 'png'
    | 'disposal';
  readonly state: 'started' | 'completed' | 'failed' | 'cancelled';
  readonly elapsedMs: number;
  readonly invocationMs?: number;
  readonly awaitedMs?: number;
  readonly execution?: 'sync' | 'async';
  readonly itemCount?: number;
  readonly byteCount?: number;
  readonly pixelCount?: number;
  readonly budgetMs?: number;
  readonly remainingMs?: number;
}

export interface SceneRasterizerRequestV1 {
  readonly materialization: CanonicalMaterializationForRenderV1;
  readonly selection?: CandidateRenderRootSelectionV1;
  /** Retain snapshot ancestors and siblings for canonical layout; selection may name descendants.
   * All snapshot resources participate in readiness, while only selected subtrees are exported.
   */
  readonly layoutContext?: 'snapshot';
  readonly viewport: SceneRasterizerViewportV1;
  /** Fit the selected roots after canonical geometry; omission retains the explicit viewport. */
  readonly framing?: SceneRasterizerSelectionFitV1;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
  readonly onPhase?: (event: SceneRasterizerPhaseEventV1) => void;
}

export type SceneRasterizerBoundaryFailureV1 =
  | {
      readonly kind: 'invalid-input';
      readonly field: string;
      readonly message: string;
    }
  | {
      readonly kind: 'snapshot-hash-mismatch';
      readonly expected: string;
      readonly actual: string;
    }
  | { readonly kind: 'cancelled'; readonly message: string }
  | CandidateRasterizerFailureV1;

export interface PreparedSceneRasterizerRequestV1 {
  readonly snapshot: NativeSceneSnapshotV4;
  readonly resources: NativeSceneResourceBundleV2;
  readonly selectedResources: NativeSceneResourceBundleV2;
  readonly binarySource?: FrozenSceneResourceSourceV1;
  readonly snapshotHash: string;
  readonly selection: CandidateRenderRootSelectionV1;
  readonly viewport: SceneRasterizerViewportV1;
  readonly framing?: SceneRasterizerSelectionFitV1;
  readonly timeoutMs: number;
  readonly signal?: AbortSignal;
  readonly onPhase?: (event: SceneRasterizerPhaseEventV1) => void;
  readonly nodeIds: readonly string[];
  readonly requiredResources: readonly CandidateRenderRequiredResourceV1[];
  readonly collectionDiagnostics: readonly SceneResourceCollectionDiagnosticV1[];
}

export type PreflightSceneRasterizerResultV1 =
  | { readonly ok: true; readonly value: PreparedSceneRasterizerRequestV1 }
  | { readonly ok: false; readonly error: SceneRasterizerBoundaryFailureV1 };

export interface SceneRasterizerArtifactV1 {
  readonly sourceSnapshotHash: string;
  readonly rootIds: readonly string[];
  readonly pngBytes: Uint8Array;
  readonly sha256: string;
  readonly width: number;
  readonly height: number;
  readonly renderer: CandidateRendererIdentityV1;
  readonly framing?: SceneRasterizerSelectionFrameV1;
  readonly diagnostics: readonly CandidateRenderDiagnosticV1[];
  readonly degradations: readonly CandidateRenderDegradationV1[];
}

export type SceneRasterizerResultV1 =
  | { readonly ok: true; readonly artifact: SceneRasterizerArtifactV1 }
  | {
      readonly ok: false;
      readonly failures: readonly SceneRasterizerBoundaryFailureV1[];
    };

/** A rasterizer call that did not finish, whatever it was asked to produce. */
export type SceneRasterizerFailureV1 = Extract<
  SceneRasterizerResultV1,
  { ok: false }
>;

/**
 * The file a settled scene's one selected root is exported as: Crystal's own export formats
 * (`png` / `jpg` raster at the viewport's scale, `pdf` vector), never a look's fitted picture.
 */
export interface SceneRasterizerFileOutputV1 {
  readonly format: 'png' | 'jpg' | 'pdf';
  /** JPEG quality `1..=100`; ignored by the other formats. */
  readonly quality?: number;
}

export interface SceneRasterizerFileArtifactV1 {
  readonly sourceSnapshotHash: string;
  readonly rootId: string;
  readonly format: SceneRasterizerFileOutputV1['format'];
  readonly bytes: Uint8Array;
  readonly sha256: string;
  /** What the format could not express; `vector` outcomes are faithful. */
  readonly report: ExportReport;
  readonly renderer: CandidateRendererIdentityV1;
  readonly diagnostics: readonly CandidateRenderDiagnosticV1[];
  readonly degradations: readonly CandidateRenderDegradationV1[];
}

export type SceneRasterizerFileResultV1 =
  | { readonly ok: true; readonly file: SceneRasterizerFileArtifactV1 }
  | SceneRasterizerFailureV1;

const HASH_PATTERN = /^sha256:[a-f0-9]{64}$/;
const REQUEST_KEYS = new Set([
  'materialization',
  'selection',
  'viewport',
  'framing',
  'layoutContext',
  'timeoutMs',
  'signal',
  'onPhase',
]);
const MATERIALIZATION_KEYS = new Set(['snapshot', 'resources', 'snapshotHash']);
const VIEWPORT_KEYS = new Set([
  'scale',
  'width',
  'height',
  'contentsOnly',
  'background',
  'maxOutputBytes',
]);
const SELECTION_KEYS = new Set(['rootIds']);
const SNAPSHOT_KEYS = new Set(['schemaVersion', 'nodes', 'rootIds']);
const RESOURCE_BUNDLE_KEYS = new Set([
  'schemaVersion',
  'fonts',
  'images',
  'tokenSets',
  'tokenSetOrder',
  'tokenSetStatuses',
  'themes',
  'themeGroups',
  'activeThemes',
]);
/** `programs` is optional: a bundle without programs omits it (see `createNativeSceneResourceBundle`). */
const RESOURCE_BUNDLE_ALLOWED_KEYS = new Set([
  ...RESOURCE_BUNDLE_KEYS,
  'programs',
]);
const FONT_KEYS = new Set([
  'id',
  'family',
  'weight',
  'style',
  'bytes',
  'contentHash',
]);
/** A font entry may also carry the optional fields the native resource bundle defines. */
const FONT_ALLOWED_KEYS = new Set([...FONT_KEYS, 'subsetTag', 'isFallback']);
const IMAGE_KEYS = new Set([
  'id',
  'mimeType',
  'width',
  'height',
  'bytes',
  'contentHash',
]);

class SceneRasterizerInputError extends Error {
  readonly field: string;

  constructor(field: string, message: string) {
    super(message);
    this.field = field;
  }
}

function readRecord(
  value: unknown,
  allowedKeys: ReadonlySet<string>,
  requiredKeys: ReadonlySet<string>,
  field: string,
): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new SceneRasterizerInputError(field, `${field} must be an object`);
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new SceneRasterizerInputError(
      field,
      `${field} must have an ordinary object prototype`,
    );
  }
  const keys = Reflect.ownKeys(value);
  for (const key of keys) {
    if (typeof key !== 'string' || !allowedKeys.has(key)) {
      throw new SceneRasterizerInputError(
        field,
        `${field} contains an unknown field`,
      );
    }
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (
      descriptor === undefined ||
      !('value' in descriptor) ||
      descriptor.enumerable !== true
    ) {
      throw new SceneRasterizerInputError(
        `${field}.${key}`,
        `${field}.${key} must be an own enumerable data field`,
      );
    }
  }
  const record: Record<string, unknown> = {};
  for (const key of requiredKeys) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (
      descriptor === undefined ||
      !('value' in descriptor) ||
      descriptor.enumerable !== true
    ) {
      throw new SceneRasterizerInputError(
        `${field}.${key}`,
        `${field}.${key} is required as an own enumerable data field`,
      );
    }
  }
  for (const key of keys as string[]) {
    record[key] = Object.getOwnPropertyDescriptor(value, key)!.value;
  }
  return record;
}

function readArrayLength(value: unknown, field: string): number {
  if (!Array.isArray(value)) {
    throw new SceneRasterizerInputError(field, `${field} must be an array`);
  }
  if (Object.getPrototypeOf(value) !== Array.prototype) {
    throw new SceneRasterizerInputError(
      field,
      `${field} must have the ordinary array prototype`,
    );
  }
  const descriptor = Object.getOwnPropertyDescriptor(value, 'length');
  if (descriptor === undefined || !('value' in descriptor)) {
    throw new SceneRasterizerInputError(field, `${field} has no data length`);
  }
  return descriptor.value as number;
}

function inspectDenseDataArray(
  value: unknown,
  field: string,
  copyEntries: boolean,
): unknown[] | undefined {
  const length = readArrayLength(value, field);
  const keys = Reflect.ownKeys(value as object);
  if (keys.length !== length + 1) {
    throw new SceneRasterizerInputError(
      field,
      `${field} must be dense and contain no extra fields`,
    );
  }
  const result: unknown[] | undefined = copyEntries
    ? new Array(length)
    : undefined;
  for (let index = 0; index < length; index += 1) {
    const key = String(index);
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (
      descriptor === undefined ||
      !('value' in descriptor) ||
      descriptor.enumerable !== true
    ) {
      throw new SceneRasterizerInputError(
        `${field}[${index}]`,
        `${field} must contain only own enumerable data entries`,
      );
    }
    if (result) result[index] = descriptor.value;
  }
  return result;
}

function assertDenseDataArray(value: unknown, field: string): unknown[] {
  return inspectDenseDataArray(value, field, true)!;
}

function assertDenseDataArrayShape(value: unknown, field: string): void {
  if (isCanonicalByteArray(value)) return;
  inspectDenseDataArray(value, field, false);
}

function invalidResult(
  field: string,
  message: string,
): PreflightSceneRasterizerResultV1 {
  return Object.freeze({
    ok: false,
    error: Object.freeze({ kind: 'invalid-input', field, message }),
  });
}

function failureResult(
  error: SceneRasterizerBoundaryFailureV1,
): PreflightSceneRasterizerResultV1 {
  return Object.freeze({ ok: false, error: Object.freeze(error) });
}

function resourceLimitResult(
  limit: Extract<
    CandidateRasterizerFailureV1,
    { readonly kind: 'resource-limit' }
  >['limit'],
  actual: number,
  maximum: number,
): PreflightSceneRasterizerResultV1 {
  return failureResult({ kind: 'resource-limit', limit, actual, maximum });
}

function finiteNumber(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new SceneRasterizerInputError(field, `${field} must be finite`);
  }
  return value;
}

function validateViewport(
  viewport: Record<string, unknown>,
  background: Record<string, unknown>,
): SceneRasterizerViewportV1 | PreflightSceneRasterizerResultV1 {
  const scale = finiteNumber(viewport.scale, 'request.viewport.scale');
  const width = finiteNumber(viewport.width, 'request.viewport.width');
  const height = finiteNumber(viewport.height, 'request.viewport.height');
  const maxOutputBytes = finiteNumber(
    viewport.maxOutputBytes,
    'request.viewport.maxOutputBytes',
  );
  if (typeof viewport.contentsOnly !== 'boolean') {
    throw new SceneRasterizerInputError(
      'request.viewport.contentsOnly',
      'request.viewport.contentsOnly must be boolean',
    );
  }
  if (!isCandidateScaleWithinLimits(scale)) {
    return resourceLimitResult(
      'scale',
      scale,
      CANDIDATE_RENDER_LIMITS.maxScale,
    );
  }
  if (
    !isCandidateScaledDimensionWithinLimits(width, scale) ||
    !isCandidateScaledDimensionWithinLimits(height, scale)
  ) {
    return resourceLimitResult(
      'dimension',
      Math.max(width * scale, height * scale),
      CANDIDATE_RENDER_LIMITS.maxDimension,
    );
  }
  if (!isCandidateScaledPixelCountWithinLimits(width, height, scale)) {
    return resourceLimitResult(
      'pixel-count',
      width * height * scale * scale,
      CANDIDATE_RENDER_LIMITS.maxPixels,
    );
  }
  if (!isCandidateOutputBytesWithinLimits(maxOutputBytes)) {
    return resourceLimitResult(
      'output-bytes',
      maxOutputBytes,
      CANDIDATE_RENDER_LIMITS.maxOutputBytes,
    );
  }

  let ownedBackground: SceneRasterizerBackgroundV1;
  if (background.kind === 'transparent') {
    if (Reflect.ownKeys(background).length !== 1) {
      throw new SceneRasterizerInputError(
        'request.viewport.background',
        'transparent background accepts only kind',
      );
    }
    ownedBackground = Object.freeze({ kind: 'transparent' });
  } else if (background.kind === 'solid') {
    const rgba = finiteNumber(
      background.rgba,
      'request.viewport.background.rgba',
    );
    if (!Number.isInteger(rgba) || rgba < 0 || rgba > 0xffff_ffff) {
      throw new SceneRasterizerInputError(
        'request.viewport.background.rgba',
        'request.viewport.background.rgba must be a uint32',
      );
    }
    ownedBackground = Object.freeze({ kind: 'solid', rgba });
  } else {
    throw new SceneRasterizerInputError(
      'request.viewport.background.kind',
      'request.viewport.background.kind is invalid',
    );
  }

  return Object.freeze({
    scale,
    width,
    height,
    contentsOnly: viewport.contentsOnly,
    background: ownedBackground,
    maxOutputBytes,
  });
}

export function preflightSceneRasterizerRequest(
  input: unknown,
  binarySource?: FrozenSceneResourceSourceV1,
): PreflightSceneRasterizerResultV1 {
  const traceId = devTraceId('raster-preflight');
  const traceStartedAt = performance.now();
  let phaseStartedAt = traceStartedAt;
  const tracePhase = (operation: string): void => {
    const at = performance.now();
    try {
      devTrace('design-agent.raster-preflight-phase', {
        requestId: traceId,
        operation,
        elapsedMs: at - phaseStartedAt,
        requestElapsedMs: at - traceStartedAt,
      });
    } catch {
      /* Diagnostics cannot fail preflight. */
    }
    phaseStartedAt = at;
  };
  try {
    const request = readRecord(
      input,
      REQUEST_KEYS,
      new Set(['materialization', 'viewport']),
      'request',
    );
    const materialization = readRecord(
      request.materialization,
      MATERIALIZATION_KEYS,
      MATERIALIZATION_KEYS,
      'request.materialization',
    );
    const viewport = readRecord(
      request.viewport,
      VIEWPORT_KEYS,
      VIEWPORT_KEYS,
      'request.viewport',
    );
    const backgroundKind = readRecord(
      viewport.background,
      new Set(['kind', 'rgba']),
      new Set(['kind']),
      'request.viewport.background',
    );
    const snapshot = readRecord(
      materialization.snapshot,
      SNAPSHOT_KEYS,
      SNAPSHOT_KEYS,
      'request.materialization.snapshot',
    );
    const resources = readRecord(
      materialization.resources,
      RESOURCE_BUNDLE_ALLOWED_KEYS,
      RESOURCE_BUNDLE_KEYS,
      'request.materialization.resources',
    );
    const selection =
      request.selection === undefined
        ? undefined
        : readRecord(
            request.selection,
            SELECTION_KEYS,
            SELECTION_KEYS,
            'request.selection',
          );

    const nodeCount = readArrayLength(
      snapshot.nodes,
      'request.materialization.snapshot.nodes',
    );
    const snapshotRootCount = readArrayLength(
      snapshot.rootIds,
      'request.materialization.snapshot.rootIds',
    );
    const selectionCount = selection
      ? readArrayLength(selection.rootIds, 'request.selection.rootIds')
      : snapshotRootCount;
    const resourceArrays = {
      fonts: readArrayLength(
        resources.fonts,
        'request.materialization.resources.fonts',
      ),
      images: readArrayLength(
        resources.images,
        'request.materialization.resources.images',
      ),
      tokenSets: readArrayLength(
        resources.tokenSets,
        'request.materialization.resources.tokenSets',
      ),
      themes: readArrayLength(
        resources.themes,
        'request.materialization.resources.themes',
      ),
      themeGroups: readArrayLength(
        resources.themeGroups,
        'request.materialization.resources.themeGroups',
      ),
      activeThemes: readArrayLength(
        resources.activeThemes,
        'request.materialization.resources.activeThemes',
      ),
      programs:
        resources.programs === undefined
          ? 0
          : readArrayLength(
              resources.programs,
              'request.materialization.resources.programs',
            ),
    };
    const onPhase = request.onPhase;
    if (onPhase !== undefined && typeof onPhase !== 'function')
      throw new SceneRasterizerInputError(
        'request.onPhase',
        'onPhase must be a function',
      );
    const signal = request.signal;
    if (signal !== undefined && !isGenuineAbortSignal(signal)) {
      throw new SceneRasterizerInputError(
        'request.signal',
        'request.signal must be a genuine AbortSignal',
      );
    }
    if (signal && isAbortSignalAborted(signal)) {
      return failureResult({
        kind: 'cancelled',
        message: 'Scene rasterizer request was already cancelled',
      });
    }

    if (
      typeof materialization.snapshotHash !== 'string' ||
      !HASH_PATTERN.test(materialization.snapshotHash)
    ) {
      throw new SceneRasterizerInputError(
        'request.materialization.snapshotHash',
        'snapshotHash must be a lowercase prefixed SHA-256 digest',
      );
    }

    if (nodeCount > CANDIDATE_RENDER_LIMITS.maxNodes) {
      return resourceLimitResult(
        'node-count',
        nodeCount,
        CANDIDATE_RENDER_LIMITS.maxNodes,
      );
    }
    if (!isCandidateRootCountWithinLimits(selectionCount)) {
      return resourceLimitResult(
        'root-count',
        selectionCount,
        CANDIDATE_RENDER_LIMITS.maxRoots,
      );
    }
    if (
      nodeCount > NATIVE_SCENE_SNAPSHOT_LIMITS.maxNodes ||
      snapshotRootCount > NATIVE_SCENE_SNAPSHOT_LIMITS.maxRoots
    ) {
      throw new SceneRasterizerInputError(
        'request.materialization.snapshot',
        'snapshot count exceeds the native codec envelope',
      );
    }
    const inputResourceCount = resourceArrays.fonts + resourceArrays.images;
    if (
      binarySource &&
      (!isRasterByteSource(binarySource) || inputResourceCount !== 0)
    ) {
      throw new SceneRasterizerInputError(
        'resources',
        'invalid in-process raster resource source',
      );
    }
    if (inputResourceCount > CANDIDATE_RENDER_LIMITS.maxResources) {
      return resourceLimitResult(
        'resource-count',
        inputResourceCount,
        CANDIDATE_RENDER_LIMITS.maxResources,
      );
    }
    if (
      resourceArrays.fonts > NATIVE_SCENE_RESOURCE_LIMITS.maxFonts ||
      resourceArrays.images > NATIVE_SCENE_RESOURCE_LIMITS.maxImages ||
      resourceArrays.tokenSets > NATIVE_SCENE_RESOURCE_LIMITS.maxTokenSets ||
      resourceArrays.themes > NATIVE_SCENE_RESOURCE_LIMITS.maxTokenThemes ||
      resourceArrays.themeGroups >
        NATIVE_SCENE_RESOURCE_LIMITS.maxTokenThemeGroups ||
      resourceArrays.activeThemes >
        NATIVE_SCENE_RESOURCE_LIMITS.maxActiveTokenThemes ||
      resourceArrays.programs > NATIVE_SCENE_RESOURCE_LIMITS.maxPrograms
    ) {
      throw new SceneRasterizerInputError(
        'request.materialization.resources',
        'resource count exceeds the native codec envelope',
      );
    }

    const timeoutMs =
      request.timeoutMs === undefined
        ? CANDIDATE_RENDER_LIMITS.defaultWallTimeMs
        : finiteNumber(request.timeoutMs, 'request.timeoutMs');
    if (!isCandidateWallTimeWithinLimits(timeoutMs)) {
      return resourceLimitResult(
        'wall-time',
        timeoutMs,
        CANDIDATE_RENDER_LIMITS.maxWallTimeMs,
      );
    }
    let framing: SceneRasterizerSelectionFitV1 | undefined;
    if (request.framing !== undefined) {
      const fields = new Set(['kind', 'maxEdgePx', 'maxScale']);
      const fit = readRecord(
        request.framing,
        fields,
        fields,
        'request.framing',
      );
      if (fit.kind !== 'fit-selection')
        throw new SceneRasterizerInputError(
          'request.framing.kind',
          'unknown framing policy',
        );
      const maxEdgePx = finiteNumber(
        fit.maxEdgePx,
        'request.framing.maxEdgePx',
      );
      const maxScale = finiteNumber(fit.maxScale, 'request.framing.maxScale');
      if (maxEdgePx <= 0 || maxEdgePx > CANDIDATE_RENDER_LIMITS.maxDimension)
        return resourceLimitResult(
          'dimension',
          maxEdgePx,
          CANDIDATE_RENDER_LIMITS.maxDimension,
        );
      if (!isCandidateScaleWithinLimits(maxScale))
        return resourceLimitResult(
          'scale',
          maxScale,
          CANDIDATE_RENDER_LIMITS.maxScale,
        );
      framing = Object.freeze({ kind: 'fit-selection', maxEdgePx, maxScale });
    }
    const layoutContext = request.layoutContext;
    if (layoutContext !== undefined && layoutContext !== 'snapshot')
      throw new SceneRasterizerInputError(
        'request.layoutContext',
        'unknown layout context policy',
      );
    const preparedViewport = validateViewport(viewport, backgroundKind);
    if ('ok' in preparedViewport) return preparedViewport;

    assertDenseDataArray(
      snapshot.nodes,
      'request.materialization.snapshot.nodes',
    );
    const rawSnapshotRoots = assertDenseDataArray(
      snapshot.rootIds,
      'request.materialization.snapshot.rootIds',
    );
    const rawSelectionRoots = selection
      ? assertDenseDataArray(selection.rootIds, 'request.selection.rootIds')
      : rawSnapshotRoots;
    const pageRootIds: string[] = [];
    const seenRoots = new Set<string>();
    for (const [index, rootId] of rawSelectionRoots.entries()) {
      if (typeof rootId !== 'string' || rootId.length === 0) {
        throw new SceneRasterizerInputError(
          `request.selection.rootIds[${index}]`,
          'selected root id must be a non-empty string',
        );
      }
      if (seenRoots.has(rootId)) {
        throw new SceneRasterizerInputError(
          'request.selection.rootIds',
          `duplicate selected root "${rootId}"`,
        );
      }
      seenRoots.add(rootId);
      pageRootIds.push(rootId);
    }

    const rawFonts = assertDenseDataArray(
      resources.fonts,
      'request.materialization.resources.fonts',
    );
    const rawImages = assertDenseDataArray(
      resources.images,
      'request.materialization.resources.images',
    );
    assertDenseDataArray(
      resources.tokenSets,
      'request.materialization.resources.tokenSets',
    );
    assertDenseDataArray(
      resources.themes,
      'request.materialization.resources.themes',
    );
    assertDenseDataArray(
      resources.themeGroups,
      'request.materialization.resources.themeGroups',
    );
    assertDenseDataArray(
      resources.activeThemes,
      'request.materialization.resources.activeThemes',
    );
    if (resources.programs !== undefined)
      assertDenseDataArray(
        resources.programs,
        'request.materialization.resources.programs',
      );
    let inputResourceBytes = 0;
    const rawBinaryEntries: Array<{
      readonly bytes: unknown;
      readonly field: string;
    }> = [];
    for (const [index, entry] of rawFonts.entries()) {
      const field = `request.materialization.resources.fonts[${index}]`;
      const record = readRecord(entry, FONT_ALLOWED_KEYS, FONT_KEYS, field);
      const byteLength = readArrayLength(record.bytes, `${field}.bytes`);
      if (byteLength > NATIVE_SCENE_RESOURCE_LIMITS.maxEntryBytes) {
        throw new SceneRasterizerInputError(
          `${field}.bytes`,
          `${field}.bytes exceeds the native entry limit`,
        );
      }
      if (
        inputResourceBytes >
        CANDIDATE_RENDER_LIMITS.maxInputResourceBytes - byteLength
      ) {
        return resourceLimitResult(
          'input-resource-bytes',
          inputResourceBytes + byteLength,
          CANDIDATE_RENDER_LIMITS.maxInputResourceBytes,
        );
      }
      inputResourceBytes += byteLength;
      rawBinaryEntries.push({ bytes: record.bytes, field: `${field}.bytes` });
    }
    for (const [index, entry] of rawImages.entries()) {
      const field = `request.materialization.resources.images[${index}]`;
      const record = readRecord(entry, IMAGE_KEYS, IMAGE_KEYS, field);
      const byteLength = readArrayLength(record.bytes, `${field}.bytes`);
      if (byteLength > NATIVE_SCENE_RESOURCE_LIMITS.maxEntryBytes) {
        throw new SceneRasterizerInputError(
          `${field}.bytes`,
          `${field}.bytes exceeds the native entry limit`,
        );
      }
      if (
        inputResourceBytes >
        CANDIDATE_RENDER_LIMITS.maxInputResourceBytes - byteLength
      ) {
        return resourceLimitResult(
          'input-resource-bytes',
          inputResourceBytes + byteLength,
          CANDIDATE_RENDER_LIMITS.maxInputResourceBytes,
        );
      }
      inputResourceBytes += byteLength;
      rawBinaryEntries.push({ bytes: record.bytes, field: `${field}.bytes` });
    }
    if (
      !isCandidateResourceBudgetWithinLimits(
        inputResourceCount,
        inputResourceBytes,
      )
    ) {
      return resourceLimitResult(
        'input-resource-bytes',
        inputResourceBytes,
        CANDIDATE_RENDER_LIMITS.maxInputResourceBytes,
      );
    }
    for (const entry of rawBinaryEntries) {
      assertDenseDataArrayShape(entry.bytes, entry.field);
    }

    tracePhase('input-shape');
    const parsedSnapshot = parseNativeSceneSnapshot(materialization.snapshot);
    tracePhase('snapshot-parse');
    let parsedResources: NativeSceneResourceBundleV2;
    const decodeLimitSentinel = Object.freeze({});
    let decodeLimit: NativeSceneResourceDecodeLimitDetails | undefined;
    try {
      parsedResources = decodeNativeSceneResourceBundle(
        materialization.resources,
        {
          maxBinaryResourceCount: CANDIDATE_RENDER_LIMITS.maxResources,
          maxBinaryResourceBytes: CANDIDATE_RENDER_LIMITS.maxInputResourceBytes,
          onLimitExceeded: (details) => {
            decodeLimit = details;
            throw decodeLimitSentinel;
          },
        },
      );
    } catch (error) {
      if (error === decodeLimitSentinel && decodeLimit !== undefined) {
        return resourceLimitResult(
          decodeLimit.limit === 'binary-resource-count'
            ? 'resource-count'
            : 'input-resource-bytes',
          decodeLimit.actual,
          decodeLimit.maximum,
        );
      }
      throw error;
    }
    if (binarySource) assertRasterBundleBudget(binarySource, parsedResources);
    tracePhase('resource-decode');
    if (parsedSnapshot.nodes.length > CANDIDATE_RENDER_LIMITS.maxNodes) {
      return resourceLimitResult(
        'node-count',
        parsedSnapshot.nodes.length,
        CANDIDATE_RENDER_LIMITS.maxNodes,
      );
    }
    const parsedResourceCount =
      parsedResources.fonts.length + parsedResources.images.length;
    if (parsedResourceCount > CANDIDATE_RENDER_LIMITS.maxResources) {
      return resourceLimitResult(
        'resource-count',
        parsedResourceCount,
        CANDIDATE_RENDER_LIMITS.maxResources,
      );
    }
    const parsedResourceBytes = [
      ...parsedResources.fonts,
      ...parsedResources.images,
    ].reduce((total, resource) => total + resource.bytes.length, 0);
    if (parsedResourceBytes > CANDIDATE_RENDER_LIMITS.maxInputResourceBytes) {
      return resourceLimitResult(
        'input-resource-bytes',
        parsedResourceBytes,
        CANDIDATE_RENDER_LIMITS.maxInputResourceBytes,
      );
    }
    const resolvedRootIds = selection
      ? pageRootIds
      : [...parsedSnapshot.rootIds];
    if (!isCandidateRootCountWithinLimits(resolvedRootIds.length)) {
      return resourceLimitResult(
        'root-count',
        resolvedRootIds.length,
        CANDIDATE_RENDER_LIMITS.maxRoots,
      );
    }
    const fontFaces = new Set<string>();
    for (const [index, font] of parsedResources.fonts.entries()) {
      const tuple = JSON.stringify([
        font.family,
        font.weight,
        font.style,
        font.subsetTag ?? null,
      ]);
      if (fontFaces.has(tuple)) {
        throw new SceneRasterizerInputError(
          `request.materialization.resources.fonts[${index}]`,
          'font resources must not repeat a family/weight/style/subset tuple',
        );
      }
      fontFaces.add(tuple);
    }
    const actualHash = hashNativeSceneSnapshot(parsedSnapshot);
    tracePhase('snapshot-hash');
    if (actualHash !== materialization.snapshotHash) {
      return failureResult({
        kind: 'snapshot-hash-mismatch',
        expected: materialization.snapshotHash,
        actual: actualHash,
      });
    }
    const snapshotRootIds = new Set(
      layoutContext === 'snapshot'
        ? parsedSnapshot.nodes.map((node) => node.id)
        : parsedSnapshot.rootIds,
    );
    for (const [index, rootId] of resolvedRootIds.entries()) {
      if (!snapshotRootIds.has(rootId)) {
        throw new SceneRasterizerInputError(
          `request.selection.rootIds[${index}]`,
          `selected root "${rootId}" is not a snapshot root`,
        );
      }
    }

    const ownedSelection = Object.freeze({
      rootIds: Object.freeze([...resolvedRootIds]),
    });
    const collected = collectOwnedSceneResources(
      parsedSnapshot,
      parsedResources,
      // Parent layout can depend on any sibling, including text and instances.
      // Admit all context resources under the same candidate session authority.
      layoutContext === 'snapshot'
        ? { rootIds: parsedSnapshot.rootIds }
        : ownedSelection,
      binarySource,
    );
    tracePhase('resource-collect');
    if (collected.nodeIds.length > CANDIDATE_RENDER_LIMITS.maxNodes) {
      return resourceLimitResult(
        'node-count',
        collected.nodeIds.length,
        CANDIDATE_RENDER_LIMITS.maxNodes,
      );
    }
    const selectedResourceBytes = collected.requiredResources.reduce(
      (total, resource) => total + resource.byteLength,
      0,
    );
    if (
      !isCandidateResourceBudgetWithinLimits(
        collected.requiredResources.length,
        selectedResourceBytes,
      )
    ) {
      if (
        collected.requiredResources.length >
        CANDIDATE_RENDER_LIMITS.maxResources
      ) {
        return resourceLimitResult(
          'resource-count',
          collected.requiredResources.length,
          CANDIDATE_RENDER_LIMITS.maxResources,
        );
      }
      return resourceLimitResult(
        'input-resource-bytes',
        selectedResourceBytes,
        CANDIDATE_RENDER_LIMITS.maxInputResourceBytes,
      );
    }

    const prepared = Object.freeze({
      snapshot: parsedSnapshot,
      resources: parsedResources,
      selectedResources: collected.resources,
      ...(binarySource
        ? {
            binarySource: selectRasterByteSource(
              binarySource,
              collected.requiredResources,
              collected.resources,
            ),
          }
        : {}),
      snapshotHash: actualHash,
      selection: ownedSelection,
      viewport: preparedViewport,
      ...(framing ? { framing } : {}),
      timeoutMs,
      ...(signal ? { signal } : {}),
      ...(onPhase
        ? { onPhase: onPhase as (event: SceneRasterizerPhaseEventV1) => void }
        : {}),
      nodeIds: collected.nodeIds,
      requiredResources: collected.requiredResources,
      collectionDiagnostics: collected.diagnostics,
    });
    return Object.freeze({ ok: true, value: prepared });
  } catch (error) {
    if (error instanceof SceneRasterizerInputError) {
      return invalidResult(error.field, error.message);
    }
    return invalidResult(
      'request',
      error instanceof Error
        ? `Invalid scene rasterizer request: ${error.message}`
        : 'Invalid scene rasterizer request',
    );
  }
}
