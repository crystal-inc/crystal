import {
  canonicalJsonByteLength,
  decodeNativeSceneResourceBundle,
  hashNativeSceneResourceEntry,
  parseNativeSceneSnapshot,
  type NativeSceneResourceBundleV1,
  type NativeSceneResourceEntryKind,
  type NativeSceneSnapshotV1,
} from '@repo/engine/serialization';
import type { SceneGraph } from '@repo/engine';
import type { FrozenSceneResourceSource } from './SceneResourceSource';
import {
  CANDIDATE_RENDER_LIMITS,
  isCandidateDimensionWithinLimits,
  isCandidateOutputBytesWithinLimits,
  isCandidateRootCountWithinLimits,
  isCandidateScaleWithinLimits,
  isCandidateScaledDimensionWithinLimits,
  isCandidateScaledPixelCountWithinLimits,
  isCandidateWallTimeWithinLimits,
} from './candidateRenderLimits';
import { collectSceneResources } from './collectSceneResources';
import { isGenuineAbortSignal } from './abortSignalBoundary';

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

export interface SceneRasterizerRootOptions {
  readonly scale: number;
  readonly width: number;
  readonly height: number;
  readonly contentsOnly: boolean;
  readonly background: SceneRasterizerOptions['background'];
}

export interface SceneRasterizerEncodeOptions extends SceneRasterizerRootOptions {
  readonly maxOutputBytes: number;
}

export interface SceneRasterizerVariableState {
  readonly variableSets: NativeSceneResourceBundleV1['variableSets'];
  readonly variableModes: NativeSceneResourceBundleV1['variableModes'];
  readonly variableCollections: NativeSceneResourceBundleV1['variableCollections'];
  readonly activeVariableModes: NativeSceneResourceBundleV1['activeVariableModes'];
}

export interface SceneRasterizerRootExportRequest {
  readonly graph: SceneGraph;
  readonly rootId: string;
  readonly options: SceneRasterizerRootOptions;
  readonly signal: AbortSignal;
}

export interface SceneRasterizerRootExport {
  readonly value: unknown;
  readonly diagnostics: readonly SceneRasterizerDiagnostic[];
}

export interface SceneRasterizerOrderedRootExport extends SceneRasterizerRootExport {
  readonly rootId: string;
}

export interface SceneRasterizerEncodedPng {
  readonly pngBytes: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly diagnostics: readonly SceneRasterizerDiagnostic[];
}

export interface SceneRasterizerResourceTraceEntry {
  readonly resourceKind: 'font' | 'image';
  readonly id: string;
  readonly byteLength: number;
  readonly sha256: string;
}

export interface SceneRasterizerActiveVariableModeTrace {
  readonly collectionId: string;
  readonly modeId: string;
}

/** Reproducibility facts supplied by one isolated renderer session. */
export interface SceneRasterizerHostMetadata {
  readonly backend: string;
  readonly devicePixelRatio: number;
  readonly colorProfile: string;
  readonly resourceTrace: readonly SceneRasterizerResourceTraceEntry[];
  readonly variableStateHash: string;
  readonly activeVariableModes: readonly SceneRasterizerActiveVariableModeTrace[];
}

export interface SceneRasterizerHostSession {
  readonly rendererId: string;
  readonly buildId: string;
  readonly metadata: SceneRasterizerHostMetadata;
  registerResources(
    source: FrozenSceneResourceSource,
    variables: SceneRasterizerVariableState,
    signal: AbortSignal,
  ): void | readonly SceneRasterizerDiagnostic[] | Promise<void | readonly SceneRasterizerDiagnostic[]>;
  exportRoot(
    request: SceneRasterizerRootExportRequest,
  ): SceneRasterizerRootExport | Promise<SceneRasterizerRootExport>;
  encodePng(
    roots: readonly SceneRasterizerOrderedRootExport[],
    options: SceneRasterizerEncodeOptions,
    signal: AbortSignal,
  ): SceneRasterizerEncodedPng | Promise<SceneRasterizerEncodedPng>;
  dispose(): void | Promise<void>;
}

export interface SceneRasterizerHostFactory {
  create(
    graph: SceneGraph,
    signal: AbortSignal,
  ): SceneRasterizerHostSession | Promise<SceneRasterizerHostSession>;
}

/** @deprecated Prefer SceneRasterizerHostSession. */
export type SceneRasterizerHost = SceneRasterizerHostSession;

/** @deprecated The host no longer owns artifact hashing. */
export type SceneRasterizerHostArtifact = SceneRasterizerEncodedPng;

export interface SceneRasterizerArtifact {
  readonly pngBytes: Uint8Array;
  readonly sha256: string;
  readonly width: number;
  readonly height: number;
  readonly rendererId: string;
  readonly buildId: string;
  readonly metadata: SceneRasterizerHostMetadata;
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

const OPTION_KEYS = new Set(['scale', 'width', 'height', 'contentsOnly', 'background', 'maxOutputBytes']);
const REQUEST_KEYS = new Set(['snapshot', 'resources', 'options', 'timeoutMs', 'signal']);
const SNAPSHOT_KEYS = new Set(['schemaVersion', 'nodes', 'rootIds']);
const BACKGROUND_KEYS = new Set(['kind', 'rgba']);
const RESOURCE_KEYS = new Set([
  'schemaVersion',
  'fonts',
  'images',
  'variableSets',
  'variableModes',
  'variableCollections',
  'activeVariableModes',
]);

interface BoundaryRequest {
  readonly snapshot: Record<string, unknown>;
  readonly resources: Record<string, unknown>;
  readonly options: Record<string, unknown>;
  readonly timeoutMs: number;
  readonly signal?: AbortSignal;
}

function readExactDataObject(
  value: unknown,
  label: string,
  allowed: ReadonlySet<string>,
  required: ReadonlySet<string>,
): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    throw new Error(`${label} must be an object`);
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null)
    throw new Error(`${label} has an unsupported prototype`);
  const out: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string') throw new Error(`${label} has a symbol field`);
    if (!allowed.has(key)) throw new Error(`${label} contains unknown field "${key}"`);
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !descriptor.enumerable || !('value' in descriptor))
      throw new Error(`${label}.${key} must be an enumerable data field`);
    out[key] = descriptor.value;
  }
  for (const key of required)
    if (!Object.hasOwn(out, key)) throw new Error(`${label}.${key} is required`);
  return out;
}

function arrayLength(value: unknown, label: string): number {
  if (!Array.isArray(value)) throw new Error(`${label} must be an array`);
  const descriptor = Object.getOwnPropertyDescriptor(value, 'length');
  if (!descriptor || !('value' in descriptor) || !Number.isSafeInteger(descriptor.value))
    throw new Error(`${label} has an invalid length`);
  return descriptor.value as number;
}

function readDataField(value: unknown, key: string, label: string): unknown {
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    throw new Error(`${label} must be an object`);
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  if (!descriptor || !descriptor.enumerable || !('value' in descriptor))
    throw new Error(`${label}.${key} must be an enumerable data field`);
  return descriptor.value;
}

function rawResourceArrays(resources: Record<string, unknown>): readonly [NativeSceneResourceEntryKind, string, unknown[]][] {
  return [
    ['font', 'fonts', resources.fonts as unknown[]],
    ['image', 'images', resources.images as unknown[]],
    ['variable-set', 'variableSets', resources.variableSets as unknown[]],
    ['variable-mode', 'variableModes', resources.variableModes as unknown[]],
    ['variable-collection', 'variableCollections', resources.variableCollections as unknown[]],
    ['active-variable-mode', 'activeVariableModes', resources.activeVariableModes as unknown[]],
  ];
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

function inspectCheapRequest(input: unknown): {
  readonly errors: SceneRasterizerPreflightError[];
  readonly request?: BoundaryRequest;
} {
  const errors: SceneRasterizerPreflightError[] = [];
  const invalid = (message: string): void => { errors.push({ code: 'invalid-request', message }); };
  let requestValue: Record<string, unknown>;
  let options: Record<string, unknown>;
  let background: Record<string, unknown>;
  let snapshot: Record<string, unknown>;
  let resources: Record<string, unknown>;
  try {
    requestValue = readExactDataObject(
      input,
      'request',
      REQUEST_KEYS,
      new Set(['snapshot', 'resources', 'options']),
    );
    options = readExactDataObject(requestValue.options, 'options', OPTION_KEYS, OPTION_KEYS);
    background = readExactDataObject(
      options.background,
      'options.background',
      BACKGROUND_KEYS,
      new Set(['kind']),
    );
    snapshot = readExactDataObject(
      requestValue.snapshot,
      'snapshot',
      SNAPSHOT_KEYS,
      SNAPSHOT_KEYS,
    );
    resources = readExactDataObject(
      requestValue.resources,
      'resources',
      RESOURCE_KEYS,
      RESOURCE_KEYS,
    );
  } catch (error) {
    return {
      errors: [{ code: 'invalid-request', message: error instanceof Error ? error.message : String(error) }],
    };
  }

  for (const error of [
    invalidNumber('scale', options.scale, isCandidateScaleWithinLimits, 'maxScale'),
    invalidNumber('width', options.width, isCandidateDimensionWithinLimits, 'maxDimension'),
    invalidNumber('height', options.height, isCandidateDimensionWithinLimits, 'maxDimension'),
    invalidNumber('maxOutputBytes', options.maxOutputBytes, isCandidateOutputBytesWithinLimits, 'maxOutputBytes', true),
  ])
    if (error) errors.push(error);
  if (
    typeof options.scale === 'number' &&
    typeof options.width === 'number' &&
    typeof options.height === 'number' &&
    isCandidateScaleWithinLimits(options.scale) &&
    isCandidateDimensionWithinLimits(options.width) &&
    isCandidateDimensionWithinLimits(options.height)
  ) {
    if (
      !isCandidateScaledDimensionWithinLimits(options.width, options.scale) ||
      !isCandidateScaledDimensionWithinLimits(options.height, options.scale)
    ) {
      errors.push({
        code: 'limit-exceeded',
        limit: 'maxDimension',
        message: 'Scale-adjusted output dimensions exceed maxDimension',
      });
    } else if (!isCandidateScaledPixelCountWithinLimits(options.width, options.height, options.scale)) {
      errors.push({
        code: 'limit-exceeded',
        limit: 'maxPixels',
        message: 'Scale-adjusted output pixels exceed maxPixels',
      });
    }
  }
  if (typeof options.contentsOnly !== 'boolean') invalid('options.contentsOnly must be a boolean');

  if (background.kind === 'transparent') {
    if (Object.hasOwn(background, 'rgba')) invalid('transparent background has unknown fields');
  } else if (background.kind === 'solid') {
    if (!Object.hasOwn(background, 'rgba'))
      invalid('solid background requires exactly kind and rgba');
    else if (
      !Number.isInteger(background.rgba) ||
      (background.rgba as number) < 0 ||
      (background.rgba as number) > 0xffff_ffff
    ) invalid('options.background.rgba must be an integer between 0 and 4294967295');
  } else invalid('options.background kind is invalid');

  const timeoutMs = requestValue.timeoutMs ?? CANDIDATE_RENDER_LIMITS.defaultWallTimeMs;
  if (typeof timeoutMs !== 'number' || !isCandidateWallTimeWithinLimits(timeoutMs))
    errors.push({
      code: 'invalid-timeout',
      message: 'timeoutMs is outside the candidate wall-time bounds',
    });

  let nodeCount = 0;
  let rootCount = 0;
  try {
    nodeCount = arrayLength(snapshot.nodes, 'snapshot.nodes');
    rootCount = arrayLength(snapshot.rootIds, 'snapshot.rootIds');
  } catch (error) {
    invalid(error instanceof Error ? error.message : String(error));
  }
  if (nodeCount > CANDIDATE_RENDER_LIMITS.maxNodes)
    errors.push({ code: 'limit-exceeded', limit: 'maxNodes', message: 'Node count exceeds maxNodes' });
  if (rootCount > 0 || Array.isArray(snapshot.rootIds)) {
    if (rootCount === 0)
      errors.push({ code: 'invalid-root', message: 'At least one root is required' });
    else if (!isCandidateRootCountWithinLimits(rootCount))
      errors.push({ code: 'limit-exceeded', limit: 'maxRoots', message: 'Root count exceeds maxRoots' });
  }
  if (errors.length > 0) return { errors };

  try {
    canonicalJsonByteLength(snapshot, CANDIDATE_RENDER_LIMITS.maxInputResourceBytes, 'snapshot');
    const roots = new Set<string>();
    const nodeIds = new Set(
      (snapshot.nodes as unknown[]).flatMap((node) => {
        const value = readExactDataObject(
          node,
          'snapshot node',
          new Set(['id', 'type', 'name', 'parentId', 'components']),
          new Set(['id', 'type', 'name', 'parentId', 'components']),
        );
        return typeof value.id === 'string' ? [value.id] : [];
      }),
    );
    for (const rootId of snapshot.rootIds as unknown[]) {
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
  } catch (error) {
    invalid(error instanceof Error ? error.message : String(error));
  }
  if (errors.length > 0) return { errors };

  for (const key of [
    'fonts',
    'images',
    'variableSets',
    'variableModes',
    'variableCollections',
    'activeVariableModes',
  ]) {
    try {
      arrayLength(resources[key], `resources.${key}`);
    } catch (error) {
      invalid(error instanceof Error ? error.message : String(error));
    }
  }
  if (errors.length > 0) return { errors };
  const arrays = rawResourceArrays(resources);
  let count = 0;
  for (const [, field, entries] of arrays) {
    const length = arrayLength(entries, `resources.${field}`);
    if (length > CANDIDATE_RENDER_LIMITS.maxResources - count) {
      errors.push({ code: 'limit-exceeded', limit: 'maxResources', message: 'Resource count exceeds maxResources' });
      return { errors };
    }
    count += length;
  }
  let byteCount = 0;
  for (const [kind, , entries] of arrays) {
    for (const entry of entries) {
      if (kind !== 'font' && kind !== 'image') continue;
      try {
        const bytes = readDataField(entry, 'bytes', `${kind} resource`);
        const length = arrayLength(bytes, `${kind} resource bytes`);
        if (length > CANDIDATE_RENDER_LIMITS.maxInputResourceBytes - byteCount) {
          errors.push({
            code: 'limit-exceeded',
            limit: 'maxInputResourceBytes',
            message: 'Resource bytes exceed maxInputResourceBytes',
          });
          return { errors };
        }
        byteCount += length;
      } catch (error) {
        invalid(error instanceof Error ? error.message : String(error));
      }
    }
  }
  if (errors.length > 0) return { errors };
  try {
    canonicalJsonByteLength(
      resources,
      CANDIDATE_RENDER_LIMITS.maxInputResourceBytes,
      'resources',
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      errors: [/canonical JSON byte bound exceeds limit/.test(message)
        ? { code: 'limit-exceeded', limit: 'maxInputResourceBytes', message: 'Resource payload exceeds maxInputResourceBytes' }
        : { code: 'invalid-request', message }],
    };
  }
  if (requestValue.signal !== undefined && !isGenuineAbortSignal(requestValue.signal))
    return { errors: [{ code: 'invalid-request', message: 'signal must be a genuine AbortSignal or omitted' }] };
  return {
    errors,
    request: {
      snapshot,
      resources,
      options: { ...options, background },
      timeoutMs: timeoutMs as number,
      ...(requestValue.signal === undefined ? {} : { signal: requestValue.signal }),
    },
  };
}

function resourceId(kind: NativeSceneResourceEntryKind, entry: unknown): string {
  const value = entry as Record<string, unknown>;
  return kind === 'active-variable-mode'
    ? JSON.stringify([String(value.collectionId), String(value.modeId)])
    : String(value.id ?? 'unknown');
}

function addActiveVariableModeIdentity(
  seen: Map<string, Set<string>>,
  value: Record<string, unknown>,
): boolean {
  const collectionId = String(value.collectionId);
  const modeId = String(value.modeId);
  const modes = seen.get(collectionId) ?? new Set<string>();
  const duplicate = modes.has(modeId);
  modes.add(modeId);
  seen.set(collectionId, modes);
  return duplicate;
}

function addFontTupleIdentity(
  seen: Map<string, Map<string, Set<string>>>,
  value: Record<string, unknown>,
): boolean {
  const family = String(value.family);
  const weight = String(value.weight);
  const style = String(value.style);
  const weights = seen.get(family) ?? new Map<string, Set<string>>();
  const styles = weights.get(weight) ?? new Set<string>();
  const duplicate = styles.has(style);
  styles.add(style);
  weights.set(weight, styles);
  seen.set(family, weights);
  return duplicate;
}

function inspectResources(resources: Record<string, unknown>): SceneRasterizerPreflightError[] {
  const errors: SceneRasterizerPreflightError[] = [];
  const arrays = rawResourceArrays(resources);
  for (const [kind, _field, entries] of arrays) {
    const seen = new Set<string>();
    const seenActiveVariableModes = new Map<string, Set<string>>();
    const seenFontTuples = new Map<string, Map<string, Set<string>>>();
    for (const entry of entries) {
      const id = resourceId(kind, entry);
      const value = entry as Record<string, unknown>;
      const duplicate = kind === 'active-variable-mode'
        ? addActiveVariableModeIdentity(seenActiveVariableModes, value)
        : seen.has(id);
      if (duplicate)
        errors.push({ code: 'duplicate-resource', resourceKind: kind, id, message: `Duplicate ${kind} resource "${id}"` });
      seen.add(id);
      if (kind === 'font' && value.style !== 'normal' && value.style !== 'italic') {
        errors.push({ code: 'unsupported-resource', resourceKind: 'font', id, message: `Unsupported font style for "${id}"` });
        continue;
      }
      if (kind === 'font') {
        const tuple = JSON.stringify([String(value.family), String(value.weight), String(value.style)]);
        if (addFontTupleIdentity(seenFontTuples, value))
          errors.push({
            code: 'duplicate-resource',
            resourceKind: 'font',
            id: tuple,
            message: `Duplicate font tuple "${String(value.family)} ${String(value.weight)} ${String(value.style)}"`,
          });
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
  input: unknown,
): SceneRasterizerPreflightResult {
  try {
    const boundary = inspectCheapRequest(input);
    if (boundary.errors.length > 0 || !boundary.request) return failure(boundary.errors);
    const { request } = boundary;
    const resourceErrors = inspectResources(request.resources);
    if (resourceErrors.length > 0) return failure(resourceErrors);

    let snapshot: NativeSceneSnapshotV1;
    let resources: NativeSceneResourceBundleV1;
    try {
      snapshot = parseNativeSceneSnapshot(request.snapshot);
    } catch (error) {
      return failure([{ code: 'invalid-request', message: error instanceof Error ? error.message : String(error) }]);
    }
    try {
      resources = decodeNativeSceneResourceBundle(request.resources);
    } catch (error) {
      return failure([{ code: 'invalid-request', message: error instanceof Error ? error.message : String(error) }]);
    }
    const discovered = collectSceneResources(snapshot, resources);
    const prepared: PreparedSceneRasterizerRequest = {
      snapshot,
      resources: discovered.resources,
      options: deepFreeze({
        scale: request.options.scale as number,
        width: request.options.width as number,
        height: request.options.height as number,
        contentsOnly: request.options.contentsOnly as boolean,
        background: { ...(request.options.background as SceneRasterizerOptions['background']) },
        maxOutputBytes: request.options.maxOutputBytes as number,
      }),
      timeoutMs: request.timeoutMs,
      ...(request.signal === undefined ? {} : { signal: request.signal }),
    };
    return deepFreeze({ ok: true, request: prepared, diagnostics: [...discovered.diagnostics] });
  } catch (error) {
    return failure([{
      code: 'invalid-request',
      message: error instanceof Error ? error.message : String(error),
    }]);
  }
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
