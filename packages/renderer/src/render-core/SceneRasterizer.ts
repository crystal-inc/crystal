import {
  decodeNativeSceneResourceBundle,
  hashNativeSceneResourceEntry,
  parseNativeSceneSnapshot,
  type NativeSceneResourceBundleV1,
  type NativeSceneResourceEntryKind,
  type NativeSceneSnapshotV1,
} from '@repo/engine/serialization';
import { CANDIDATE_RENDER_LIMITS } from './candidateRenderLimits';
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
  readonly rootIds: readonly string[];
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

function numberError(
  field: string,
  value: number,
  max: number,
  limit: keyof typeof CANDIDATE_RENDER_LIMITS,
): SceneRasterizerPreflightError | undefined {
  if (!Number.isFinite(value) || value <= 0)
    return { code: 'invalid-number', field, message: `${field} must be positive and finite` };
  if (value > max)
    return { code: 'limit-exceeded', limit, message: `${field} exceeds ${String(limit)}` };
  return undefined;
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

function resourceId(kind: NativeSceneResourceEntryKind, entry: unknown): string {
  const value = entry as Record<string, unknown>;
  return kind === 'active-variable-mode'
    ? `${String(value.collectionId)}:${String(value.modeId)}`
    : String(value.id ?? 'unknown');
}

function inspectResources(resources: unknown): SceneRasterizerPreflightError[] {
  const errors: SceneRasterizerPreflightError[] = [];
  const arrays = rawResourceArrays(resources);
  const count = arrays.reduce((total, [, , entries]) => total + entries.length, 0);
  if (count > CANDIDATE_RENDER_LIMITS.maxResources)
    return [{ code: 'limit-exceeded', limit: 'maxResources', message: 'Resource count exceeds maxResources' }];
  let byteCount = 0;
  for (const [kind, _field, entries] of arrays) {
    if (kind !== 'font' && kind !== 'image') continue;
    for (const entry of entries) {
      const bytes = (entry as Record<string, unknown>).bytes;
      if (Array.isArray(bytes)) byteCount += bytes.length;
    }
  }
  if (byteCount > CANDIDATE_RENDER_LIMITS.maxInputResourceBytes)
    return [{
      code: 'limit-exceeded',
      limit: 'maxInputResourceBytes',
      message: 'Resource bytes exceed maxInputResourceBytes',
    }];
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
  const errors: SceneRasterizerPreflightError[] = [];
  const options = input?.options;
  if (!options || !Array.isArray(options.rootIds))
    return failure([{ code: 'invalid-request', message: 'options.rootIds is required' }]);
  if (options.rootIds.length === 0)
    errors.push({ code: 'invalid-root', message: 'At least one root is required' });
  if (options.rootIds.length > CANDIDATE_RENDER_LIMITS.maxRoots)
    errors.push({ code: 'limit-exceeded', limit: 'maxRoots', message: 'Root count exceeds maxRoots' });
  const roots = new Set<string>();
  for (const rootId of options.rootIds) {
    if (roots.has(rootId))
      errors.push({ code: 'invalid-root', rootId, message: `Duplicate root "${rootId}"` });
    roots.add(rootId);
  }
  for (const [field, value, max, limit] of [
    ['scale', options.scale, CANDIDATE_RENDER_LIMITS.maxScale, 'maxScale'],
    ['width', options.width, CANDIDATE_RENDER_LIMITS.maxDimension, 'maxDimension'],
    ['height', options.height, CANDIDATE_RENDER_LIMITS.maxDimension, 'maxDimension'],
    ['maxOutputBytes', options.maxOutputBytes, CANDIDATE_RENDER_LIMITS.maxOutputBytes, 'maxOutputBytes'],
  ] as const) {
    const error = numberError(field, value, max, limit);
    if (error) errors.push(error);
  }
  if (
    Number.isFinite(options.width) &&
    Number.isFinite(options.height) &&
    options.width * options.height > CANDIDATE_RENDER_LIMITS.maxPixels
  )
    errors.push({ code: 'limit-exceeded', limit: 'maxPixels', message: 'Output pixels exceed maxPixels' });
  const timeoutMs = input.timeoutMs ?? CANDIDATE_RENDER_LIMITS.defaultWallTimeMs;
  if (
    !Number.isFinite(timeoutMs) ||
    timeoutMs < CANDIDATE_RENDER_LIMITS.minWallTimeMs ||
    timeoutMs > CANDIDATE_RENDER_LIMITS.maxWallTimeMs
  )
    errors.push({ code: 'invalid-timeout', message: 'timeoutMs is outside the candidate wall-time bounds' });
  errors.push(...inspectResources(input.resources));
  if (errors.length > 0) return failure(errors);

  let snapshot: NativeSceneSnapshotV1;
  let resources: NativeSceneResourceBundleV1;
  try {
    snapshot = parseNativeSceneSnapshot(input.snapshot);
  } catch (error) {
    return failure([{ code: 'invalid-request', message: error instanceof Error ? error.message : String(error) }]);
  }
  const byId = new Set(snapshot.nodes.map(({ id }) => id));
  for (const rootId of options.rootIds) {
    if (!byId.has(rootId) || !snapshot.rootIds.includes(rootId))
      errors.push({ code: 'invalid-root', rootId, message: `Root "${rootId}" is not a snapshot root` });
  }
  if (errors.length > 0) return failure(errors);
  try {
    resources = decodeNativeSceneResourceBundle(input.resources);
  } catch (error) {
    return failure([{ code: 'invalid-request', message: error instanceof Error ? error.message : String(error) }]);
  }
  const discovered = collectSceneResources(snapshot, resources, options.rootIds);
  const prepared: PreparedSceneRasterizerRequest = {
    snapshot,
    resources: discovered.resources,
    options: deepFreeze({
      ...options,
      rootIds: [...options.rootIds],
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
