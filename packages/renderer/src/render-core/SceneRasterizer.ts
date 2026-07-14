import {
  decodeNativeSceneResourceBundle,
  hashNativeSceneResourceEntry,
  parseNativeSceneSnapshot,
  type NativeSceneResourceBundleV1,
  type NativeSceneResourceEntryKind,
  type NativeSceneSnapshotV1,
} from '@repo/engine/serialization';
import {
  CANDIDATE_RENDER_LIMITS,
  isCandidateDimensionWithinLimits,
  isCandidateOutputBytesWithinLimits,
  isCandidatePixelCountWithinLimits,
  isCandidateResourceBudgetWithinLimits,
  isCandidateRootCountWithinLimits,
  isCandidateScaleWithinLimits,
  isCandidateWallTimeWithinLimits,
} from './candidateRenderLimits';
import { collectSceneResources } from './collectSceneResources';

export type SceneResourceDiagnosticKind =
  | 'font'
  | 'image'
  | 'variable'
  | 'variable-set'
  | 'variable-mode'
  | 'variable-collection';

export type SceneRasterizerDiagnostic =
  | {
      readonly code: 'missing-resource';
      readonly resourceKind: SceneResourceDiagnosticKind;
      readonly id: string;
      readonly referencedBy?: string;
    }
  | {
      readonly code: 'unsupported-resource';
      readonly resourceKind: SceneResourceDiagnosticKind;
      readonly id: string;
      readonly reason: string;
    }
  | {
      readonly code: 'lossy-rendering';
      readonly feature: string;
      readonly nodeId?: string;
    };

export interface SceneRasterizerOptions {
  readonly scale: number;
  readonly width: number;
  readonly height: number;
  readonly contentsOnly: boolean;
  readonly background:
    | { readonly kind: 'transparent' }
    | { readonly kind: 'solid'; readonly rgba: number };
  readonly maxOutputBytes: number;
}

export interface SceneRasterizerRequest {
  readonly snapshot: NativeSceneSnapshotV1;
  readonly resources: NativeSceneResourceBundleV1;
  readonly options: SceneRasterizerOptions;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
}

export interface PreparedSceneRasterizerRequest extends SceneRasterizerRequest {
  readonly timeoutMs: number;
}

export type SceneRasterizerPreflightError =
  | { readonly code: 'invalid-root'; readonly rootId?: string; readonly message: string }
  | { readonly code: 'invalid-request'; readonly message: string }
  | { readonly code: 'invalid-number'; readonly field: string; readonly message: string }
  | { readonly code: 'invalid-timeout'; readonly message: string }
  | { readonly code: 'limit-exceeded'; readonly limit: keyof typeof CANDIDATE_RENDER_LIMITS; readonly message: string }
  | { readonly code: 'duplicate-resource'; readonly resourceKind: string; readonly id: string; readonly message: string }
  | { readonly code: 'resource-hash-mismatch'; readonly resourceKind: string; readonly id: string; readonly message: string }
  | { readonly code: 'unsupported-resource'; readonly resourceKind: string; readonly id: string; readonly message: string };

export type SceneRasterizerPreflightResult =
  | {
      readonly ok: true;
      readonly request: PreparedSceneRasterizerRequest;
      readonly diagnostics: readonly SceneRasterizerDiagnostic[];
    }
  | {
      readonly ok: false;
      readonly errors: readonly SceneRasterizerPreflightError[];
      readonly diagnostics: readonly SceneRasterizerDiagnostic[];
    };

export interface SceneRasterizerHostArtifact {
  readonly pngBytes: Uint8Array;
  readonly sha256: string;
  readonly width: number;
  readonly height: number;
  readonly diagnostics: readonly SceneRasterizerDiagnostic[];
}

export interface SceneRasterizerHost {
  readonly rendererId: string;
  readonly buildId: string;
  render(
    request: PreparedSceneRasterizerRequest,
    signal?: AbortSignal,
  ): Promise<SceneRasterizerHostArtifact>;
}

export interface SceneRasterizerArtifact {
  readonly pngBytes: Uint8Array;
  readonly sha256: string;
  readonly width: number;
  readonly height: number;
  readonly rendererId: string;
  readonly buildId: string;
  readonly rootIds: readonly string[];
  readonly options: SceneRasterizerOptions;
}

export type SceneRasterizerResult =
  | {
      readonly ok: true;
      readonly artifact: SceneRasterizerArtifact;
      readonly diagnostics: readonly SceneRasterizerDiagnostic[];
    }
  | {
      readonly ok: false;
      readonly errors: readonly SceneRasterizerError[];
      readonly diagnostics: readonly SceneRasterizerDiagnostic[];
    };

export type SceneRasterizerError =
  | SceneRasterizerPreflightError
  | { readonly code: 'cancelled'; readonly message: string }
  | { readonly code: 'timeout'; readonly timeoutMs: number; readonly message: string }
  | { readonly code: 'host-error'; readonly message: string };

export interface SceneRasterizer {
  rasterize(request: SceneRasterizerRequest): Promise<SceneRasterizerResult>;
}

function failure(
  errors: readonly SceneRasterizerPreflightError[],
  diagnostics: readonly SceneRasterizerDiagnostic[] = [],
): SceneRasterizerPreflightResult {
  return deepFreeze({ ok: false, errors: [...errors], diagnostics: [...diagnostics] });
}

function rawResourceArrays(resources: unknown): readonly [NativeSceneResourceEntryKind, string, unknown[]][] {
  if (!resources || typeof resources !== 'object') return [];
  const value = resources as Record<string, unknown>;
  return [
    ['font', 'fonts', Array.isArray(value.fonts) ? value.fonts : []],
    ['image', 'images', Array.isArray(value.images) ? value.images : []],
    ['variable-set', 'variableSets', Array.isArray(value.variableSets) ? value.variableSets : []],
    ['variable-mode', 'variableModes', Array.isArray(value.variableModes) ? value.variableModes : []],
    ['variable-collection', 'variableCollections', Array.isArray(value.variableCollections) ? value.variableCollections : []],
    ['active-variable-mode', 'activeVariableModes', Array.isArray(value.activeVariableModes) ? value.activeVariableModes : []],
  ];
}

const OPTION_KEYS = new Set(['scale', 'width', 'height', 'contentsOnly', 'background', 'maxOutputBytes']);
const RESOURCE_KEYS = new Set([
  'schemaVersion',
  'fonts',
  'images',
  'variableSets',
  'variableModes',
  'variableCollections',
  'activeVariableModes',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function unknownKeys(value: Record<string, unknown>, allowed: ReadonlySet<string>): string[] {
  return Object.keys(value).filter((key) => !allowed.has(key));
}

function invalidNumber(
  field: string,
  value: unknown,
  withinLimits: (candidate: number) => boolean,
  limit: keyof typeof CANDIDATE_RENDER_LIMITS,
  integer = false,
): SceneRasterizerPreflightError | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || (integer && !Number.isInteger(value))) {
    return {
      code: 'invalid-number',
      field,
      message: `${field} must be a positive${integer ? ' integer' : ''} and finite`,
    };
  }
  if (!withinLimits(value))
    return {
      code: 'limit-exceeded',
      limit,
      message: `${field} exceeds ${String(limit)}`,
    };
  return undefined;
}

function inspectCheapRequest(input: SceneRasterizerRequest): SceneRasterizerPreflightError[] {
  const errors: SceneRasterizerPreflightError[] = [];
  const invalid = (message: string): void => { errors.push({ code: 'invalid-request', message }); };
  if (!isRecord(input)) return [{ code: 'invalid-request', message: 'request must be an object' }];

  const options = input.options;
  if (!isRecord(options)) return [{ code: 'invalid-request', message: 'options must be an object' }];
  const optionUnknown = unknownKeys(options, OPTION_KEYS);
  if (optionUnknown.length > 0) invalid(`options contains unknown field "${optionUnknown[0]}"`);
  for (const key of OPTION_KEYS) if (!(key in options)) invalid(`options.${key} is required`);

  for (const error of [
    invalidNumber('scale', options.scale, isCandidateScaleWithinLimits, 'maxScale'),
    invalidNumber('width', options.width, isCandidateDimensionWithinLimits, 'maxDimension'),
    invalidNumber('height', options.height, isCandidateDimensionWithinLimits, 'maxDimension'),
    invalidNumber('maxOutputBytes', options.maxOutputBytes, isCandidateOutputBytesWithinLimits, 'maxOutputBytes', true),
  ])
    if (error) errors.push(error);
  if (
    typeof options.width === 'number' &&
    typeof options.height === 'number' &&
    isCandidateDimensionWithinLimits(options.width) &&
    isCandidateDimensionWithinLimits(options.height) &&
    !isCandidatePixelCountWithinLimits(options.width, options.height)
  ) {
    errors.push({ code: 'limit-exceeded', limit: 'maxPixels', message: 'Output pixels exceed maxPixels' });
  }
  if (typeof options.contentsOnly !== 'boolean') invalid('options.contentsOnly must be a boolean');

  const background = options.background;
  if (!isRecord(background)) invalid('options.background must be an object');
  else if (background.kind === 'transparent') {
    if (Object.keys(background).length !== 1)
      invalid('transparent background has unknown fields');
  } else if (background.kind === 'solid') {
    if (Object.keys(background).length !== 2 || !Object.hasOwn(background, 'rgba'))
      invalid('solid background requires exactly kind and rgba');
    else if (
      !Number.isInteger(background.rgba) ||
      (background.rgba as number) < 0 ||
      (background.rgba as number) > 0xffff_ffff
    ) invalid('options.background.rgba must be an integer between 0 and 4294967295');
  } else invalid('options.background kind is invalid');

  const timeoutMs = input.timeoutMs ?? CANDIDATE_RENDER_LIMITS.defaultWallTimeMs;
  if (typeof timeoutMs !== 'number' || !isCandidateWallTimeWithinLimits(timeoutMs))
    errors.push({
      code: 'invalid-timeout',
      message: 'timeoutMs is outside the candidate wall-time bounds',
    });

  const snapshot = input.snapshot;
  if (!isRecord(snapshot) || !Array.isArray(snapshot.rootIds) || !Array.isArray(snapshot.nodes))
    invalid('snapshot nodes/rootIds must be arrays');
  else {
    if (snapshot.rootIds.length === 0)
      errors.push({ code: 'invalid-root', message: 'At least one root is required' });
    else if (!isCandidateRootCountWithinLimits(snapshot.rootIds.length))
      errors.push({ code: 'limit-exceeded', limit: 'maxRoots', message: 'Root count exceeds maxRoots' });
    const roots = new Set<string>();
    const nodeIds = new Set(
      snapshot.nodes.flatMap((node) => (isRecord(node) && typeof node.id === 'string' ? [node.id] : [])),
    );
    for (const rootId of snapshot.rootIds) {
      if (typeof rootId !== 'string' || rootId.length === 0) {
        errors.push({ code: 'invalid-root', message: 'Snapshot roots must be non-empty strings' });
        continue;
      }
      if (roots.has(rootId))
        errors.push({ code: 'invalid-root', rootId, message: `Duplicate root "${rootId}"` });
      else if (!nodeIds.has(rootId))
        errors.push({ code: 'invalid-root', rootId, message: `Root "${rootId}" is missing from snapshot nodes` });
      roots.add(rootId);
    }
  }

  const resources = input.resources;
  if (!isRecord(resources)) {
    invalid('resources must be an object');
    return errors;
  }
  const resourceUnknown = unknownKeys(resources, RESOURCE_KEYS);
  if (resourceUnknown.length > 0) invalid(`resources contains unknown field "${resourceUnknown[0]}"`);
  for (const key of RESOURCE_KEYS) if (!(key in resources)) invalid(`resources.${key} is required`);
  for (const key of [
    'fonts',
    'images',
    'variableSets',
    'variableModes',
    'variableCollections',
    'activeVariableModes',
  ]) {
    if (Object.hasOwn(resources, key) && !Array.isArray(resources[key])) invalid(`resources.${key} must be an array`);
  }
  if (errors.some((error) => error.code === 'invalid-request' && error.message.startsWith('resources.'))) return errors;
  const arrays = rawResourceArrays(resources);
  const count = arrays.reduce((total, [, , entries]) => total + entries.length, 0);
  if (!isCandidateResourceBudgetWithinLimits(count, 0)) {
    errors.push({ code: 'limit-exceeded', limit: 'maxResources', message: 'Resource count exceeds maxResources' });
    return errors;
  }
  let byteCount = 0;
  for (const [kind, , entries] of arrays) {
    for (const entry of entries) {
      if (!isRecord(entry)) {
        invalid(`${kind} resource must be an object`);
        continue;
      }
      if (kind !== 'font' && kind !== 'image') continue;
      if (!Array.isArray(entry.bytes)) {
        invalid(`${kind} resource bytes must be an array`);
        continue;
      }
      byteCount += entry.bytes.length;
    }
  }
  if (!isCandidateResourceBudgetWithinLimits(count, byteCount))
    errors.push({
      code: 'limit-exceeded',
      limit: 'maxInputResourceBytes',
      message: 'Resource bytes exceed maxInputResourceBytes',
    });
  return errors;
}

function resourceId(kind: NativeSceneResourceEntryKind, entry: unknown): string {
  const value = entry as Record<string, unknown>;
  return kind === 'active-variable-mode'
    ? `${String(value.collectionId)}:${String(value.modeId)}`
    : String(value.id ?? 'unknown');
}

function inspectResources(resources: unknown): SceneRasterizerPreflightError[] {
  const errors: SceneRasterizerPreflightError[] = [];
  const arrays = rawResourceArrays(resources);
  for (const [kind, _field, entries] of arrays) {
    const seen = new Set<string>();
    const seenFontTuples = new Set<string>();
    for (const entry of entries) {
      const id = resourceId(kind, entry);
      if (seen.has(id))
        errors.push({ code: 'duplicate-resource', resourceKind: kind, id, message: `Duplicate ${kind} resource "${id}"` });
      seen.add(id);
      const value = entry as Record<string, unknown>;
      if (kind === 'font' && value.style !== 'normal' && value.style !== 'italic') {
        errors.push({ code: 'unsupported-resource', resourceKind: 'font', id, message: `Unsupported font style for "${id}"` });
        continue;
      }
      if (kind === 'font') {
        const tuple = `${String(value.family)}\u0000${String(value.weight)}\u0000${String(value.style)}`;
        if (seenFontTuples.has(tuple))
          errors.push({
            code: 'duplicate-resource',
            resourceKind: 'font',
            id: tuple,
            message: `Duplicate font tuple "${String(value.family)} ${String(value.weight)} ${String(value.style)}"`,
          });
        seenFontTuples.add(tuple);
      }
      if (kind === 'image' && !['image/png', 'image/jpeg', 'image/webp'].includes(String(value.mimeType))) {
        errors.push({ code: 'unsupported-resource', resourceKind: 'image', id, message: `Unsupported image type for "${id}"` });
        continue;
      }
      try {
        hashNativeSceneResourceEntry(kind, entry as object);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        errors.push({
          code: /hash mismatch/i.test(message) ? 'resource-hash-mismatch' : 'invalid-request',
          ...(kind === 'font' || kind === 'image' || /hash mismatch/i.test(message)
            ? { resourceKind: kind, id }
            : {}),
          message,
        } as SceneRasterizerPreflightError);
      }
    }
  }
  return errors;
}

/** Pure validation/ownership boundary run before host allocation or rendering. */
export function preflightSceneRasterizerRequest(
  input: SceneRasterizerRequest,
): SceneRasterizerPreflightResult {
  const cheapErrors = inspectCheapRequest(input);
  if (cheapErrors.length > 0) return failure(cheapErrors);

  const options = input.options;
  const timeoutMs = input.timeoutMs ?? CANDIDATE_RENDER_LIMITS.defaultWallTimeMs;
  const resourceErrors = inspectResources(input.resources);
  if (resourceErrors.length > 0) return failure(resourceErrors);

  let snapshot: NativeSceneSnapshotV1;
  let resources: NativeSceneResourceBundleV1;
  try {
    snapshot = parseNativeSceneSnapshot(input.snapshot);
  } catch (error) {
    return failure([{ code: 'invalid-request', message: error instanceof Error ? error.message : String(error) }]);
  }
  try {
    resources = decodeNativeSceneResourceBundle(input.resources);
  } catch (error) {
    return failure([{ code: 'invalid-request', message: error instanceof Error ? error.message : String(error) }]);
  }
  const discovered = collectSceneResources(snapshot, resources);
  const prepared: PreparedSceneRasterizerRequest = {
    snapshot,
    resources: discovered.resources,
    options: deepFreeze({
      ...options,
      background: { ...options.background },
    }),
    timeoutMs,
    signal: input.signal,
  };
  return deepFreeze({ ok: true, request: prepared, diagnostics: [...discovered.diagnostics] });
}

function deepFreeze<T>(value: T): T {
  const prototype = value && typeof value === 'object' ? Object.getPrototypeOf(value) : null;
  if (
    value &&
    typeof value === 'object' &&
    (Array.isArray(value) || prototype === Object.prototype || prototype === null) &&
    !Object.isFrozen(value)
  ) {
    Object.freeze(value);
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
  }
  return value;
}
