import {
  cloneNodeSnapshot,
  type BaseNode,
  type TransformComponent,
} from '@repo/engine/nodes';
import type { SceneGraphLike } from '@repo/engine/scene';
import { SceneGeometryProjection } from '../systems/SceneGeometryProjection';
import {
  isCurrentFlexFractionalTransform,
  markCurrentFlexFractionalTransform,
  type GeometryProjectionDiagnostic,
  type GeometryReadView,
  type GeometryStage,
  type GeometryStageContext,
  type SceneGeometryPlan,
} from '../systems/sceneGeometry/types';
import type { GeometryProjectionEnvironment } from './environment';
import type {
  GeometryInvalidationFact,
  GeometryQuantityRef,
} from '../systems/sceneGeometry/dependencyGraph';
import type { TextLayoutMetricsProvider } from '../text-metrics/types';
import { createCacheScope, measureDevWork } from '@repo/shared';

const MAX_PUBLIC_DIAGNOSTIC_IDS = 1_024;
const MAX_PUBLIC_DIAGNOSTIC_STAGES = 64;
const MAX_PUBLIC_DIAGNOSTIC_TEXT = 256;
/** Nodes one projection settles unless its caller asks for more: the interactive bound. */
const MAX_ALLOWED_NODE_IDS = 10_000;
/** The most nodes any caller may ask one projection to settle. */
const MAX_PROJECTED_NODES = 100_000;
const MAX_PROJECTION_PASSES = 64;
const MAX_GEOMETRY_STAGES = 64;
const MAX_STAGE_NAME_CODE_UNITS = 256;
const INVALID_STAGE_PLAN_ID = '<invalid-stage-plan>';
const INVALID_NODE_ID = '<invalid-node-id>';
const MAP_SIZE_GETTER = Object.getOwnPropertyDescriptor(Map.prototype, 'size')!
  .get as (this: Map<unknown, unknown>) => number;
const MAP_ENTRIES = Map.prototype.entries;
const MAP_ITERATOR_NEXT = Object.getPrototypeOf(
  new Map<unknown, unknown>().entries(),
).next as (
  this: MapIterator<[unknown, unknown]>,
) => IteratorResult<[unknown, unknown]>;

export interface SceneGeometryTransformPatch {
  readonly nodeId: string;
  readonly transform: Readonly<TransformComponent>;
  /** Preserve subpixel output when the current Flex stage authored the patch. */
  readonly preserveFractionalTransform?: true;
}

export interface SceneGeometryProjectionDiagnostic {
  readonly kind:
    | 'non-convergence'
    | 'cycle'
    | 'budget-exceeded'
    | 'invalid-input'
    | 'missing-bounds'
    | 'invalid-patch'
    | 'resource-pending'
    | 'stale-revision'
    | 'text-measurement-limit';
  readonly passes: number;
  readonly stages: readonly string[];
  readonly affectedNodeIds: readonly string[];
  readonly resourceKeys?: readonly string[];
  readonly executedTaskCount?: number;
  readonly taskCap?: number;
  readonly period?: number;
  readonly repeatedAtPass?: number;
  readonly cyclePath?: readonly GeometryQuantityRef[];
  readonly inputDiagnostics?: readonly {
    readonly code: string;
    readonly path: string;
  }[];
  readonly maxBytes?: number;
  readonly admittedBytes?: number;
  readonly firstRejectedNodeId?: string;
  readonly firstRejectedBytes?: number;
}

export interface ProjectSceneGeometryResult {
  readonly patches: readonly SceneGeometryTransformPatch[];
  readonly passes: number;
  readonly diagnostics: readonly SceneGeometryProjectionDiagnostic[];
  /** Caller-owned ordering token for delayed/worker candidate rejection. */
  readonly sourceRevision?: number | string;
  /** Monotonic request generation paired with sourceRevision. */
  readonly sourceGeneration?: number;
}

export const SCENE_GEOMETRY_ABI = {
  protocolVersion: 1,
  solverAbiVersion: 'scene-reflow-1',
  shapingAbiVersion: 'canvas-text-1',
  currentSemanticsRevision: 'crystal-flex-1',
  codeUnitOrder: 'utf-16-code-unit',
} as const;

export type SceneGeometryAbi = typeof SCENE_GEOMETRY_ABI;

/** Caller-owned semantic cache. Entries are owned readonly snapshots, never truth. */
export class GeometryProjectionCache {
  private readonly cacheScope = createCacheScope();
  private readonly entries: Map<string, ProjectSceneGeometryResult>;
  // Weak keys release themselves with their source snapshots and therefore do
  // not need an owner teardown hook.
  private readonly objectIdentities = new WeakMap<object, number>();
  private nextObjectIdentity = 0;

  constructor(maximumEntries = 128) {
    // Owner: this projection cache; readonly results live until invalidation or
    // disposal. Re-inserting a key renews its position in the bounded FIFO.
    this.entries = this.cacheScope.boundedMap(maximumEntries);
  }

  get(key: string): ProjectSceneGeometryResult | undefined {
    return this.entries.get(key);
  }

  set(key: string, result: ProjectSceneGeometryResult): void {
    if (this.cacheScope.disposed) return;
    if (this.entries.has(key)) this.entries.delete(key);
    this.entries.set(key, result);
  }

  evict(key: string): void {
    for (const storedKey of this.entries.keys()) {
      if (storedKey.startsWith(`${key}\u0000`)) this.entries.delete(storedKey);
    }
  }

  clear(): void {
    this.cacheScope.clear();
  }

  dispose(): void {
    this.cacheScope.dispose();
  }

  /** Process-local namespace used only when no stable snapshot identity exists. */
  identityOf(value: object): number {
    const existing = this.objectIdentities.get(value);
    if (existing !== undefined) return existing;
    this.nextObjectIdentity += 1;
    this.objectIdentities.set(value, this.nextObjectIdentity);
    return this.nextObjectIdentity;
  }
}

export interface ProjectSceneGeometryOptions {
  readonly environment: GeometryProjectionEnvironment;
  /** Canonical sizing authority; omission leaves intrinsic text boxes unchanged. */
  readonly textLayoutMetrics?: TextLayoutMetricsProvider;
  readonly allowedNodeIds: readonly string[];
  /**
   * The most `allowedNodeIds` this projection accepts. Omitted: the
   * interactive bound of 10 000. An off-thread caller settling a whole page may
   * raise it, up to `MAX_PROJECTED_NODES`.
   */
  readonly maxNodes?: number;
  readonly maxPasses: number;
  readonly maxTasks?: number;
  /**
   * Encoded text one fixpoint pass may measure. Omitted: the synchronous
   * interactive ceiling. An off-thread caller settling a whole page may raise
   * it (bounded by `MAX_TEXT_MEASUREMENT_BYTES_PER_PASS`); over the budget the
   * projection reports `text-measurement-limit` and returns no patches.
   */
  readonly maxTextMeasurementBytesPerPass?: number;
  readonly invalidations?: readonly GeometryInvalidationFact[];
  readonly abi?: SceneGeometryAbi;
  readonly resourceRevision?: string;
  readonly snapshotIdentity?: string;
  readonly environmentIdentity?: string;
  readonly cache?: GeometryProjectionCache;
  readonly cacheKey?: string;
  /** Opaque revision copied to the result so a later commit gate can reject it. */
  readonly sourceRevision?: number | string;
  readonly sourceGeneration?: number;
}

/** True only when a delayed candidate belongs to the caller's latest revision. */
export function isSceneGeometryResultCurrent(
  result: ProjectSceneGeometryResult,
  latestRevision: number | string,
  latestGeneration?: number,
): boolean {
  return (
    result.sourceRevision === latestRevision &&
    (latestGeneration === undefined ||
      result.sourceGeneration === latestGeneration)
  );
}

export function assertProjectSceneGeometryOptions(
  options: ProjectSceneGeometryOptions,
): void {
  if (!Number.isSafeInteger(options.maxPasses) || options.maxPasses <= 0) {
    throw new RangeError('maxPasses must be a positive safe integer');
  }
  if (options.maxPasses > MAX_PROJECTION_PASSES) {
    throw new RangeError(`maxPasses must be at most ${MAX_PROJECTION_PASSES}`);
  }
  if (
    options.maxTasks !== undefined &&
    (!Number.isSafeInteger(options.maxTasks) || options.maxTasks <= 0)
  ) {
    throw new RangeError('maxTasks must be a positive safe integer');
  }
  if (
    options.sourceGeneration !== undefined &&
    (!Number.isSafeInteger(options.sourceGeneration) ||
      options.sourceGeneration < 0)
  ) {
    throw new RangeError(
      'sourceGeneration must be a non-negative safe integer',
    );
  }
  if (
    options.resourceRevision !== undefined &&
    (typeof options.resourceRevision !== 'string' ||
      options.resourceRevision.length === 0)
  ) {
    throw new TypeError('resourceRevision must be a non-empty string');
  }
  for (const [name, value] of [
    ['snapshotIdentity', options.snapshotIdentity],
    ['environmentIdentity', options.environmentIdentity],
  ] as const) {
    if (
      value !== undefined &&
      (typeof value !== 'string' || value.length === 0)
    ) {
      throw new TypeError(`${name} must be a non-empty string`);
    }
  }
  if (
    options.abi !== undefined &&
    (options.abi.protocolVersion !== SCENE_GEOMETRY_ABI.protocolVersion ||
      options.abi.solverAbiVersion !== SCENE_GEOMETRY_ABI.solverAbiVersion ||
      options.abi.shapingAbiVersion !== SCENE_GEOMETRY_ABI.shapingAbiVersion ||
      options.abi.currentSemanticsRevision !==
        SCENE_GEOMETRY_ABI.currentSemanticsRevision ||
      options.abi.codeUnitOrder !== SCENE_GEOMETRY_ABI.codeUnitOrder)
  ) {
    throw new Error('scene geometry ABI is incompatible');
  }
  if ((options.cache === undefined) !== (options.cacheKey === undefined)) {
    throw new Error('cache and cacheKey must be supplied together');
  }
  if (!Array.isArray(options.allowedNodeIds)) {
    throw new TypeError('allowedNodeIds must be an array');
  }
  const maxNodes = options.maxNodes ?? MAX_ALLOWED_NODE_IDS;
  if (
    !Number.isSafeInteger(maxNodes) ||
    maxNodes < 1 ||
    maxNodes > MAX_PROJECTED_NODES
  ) {
    throw new RangeError(
      `maxNodes must be an integer from 1 to ${MAX_PROJECTED_NODES}`,
    );
  }
  if (options.allowedNodeIds.length > maxNodes) {
    throw new RangeError(`allowedNodeIds must contain at most ${maxNodes} ids`);
  }
  const ids = new Set(options.allowedNodeIds);
  if (ids.size !== options.allowedNodeIds.length) {
    throw new Error('allowedNodeIds must be unique');
  }
  const environment = options.environment;
  for (const key of [
    'createMeasureContext',
    'resolveFontCoverageFallback',
    'segmentGraphemes',
    'resolveAutoLayoutBaseline',
    'compareCodeUnits',
    'createStages',
  ] as const) {
    if (typeof environment[key] !== 'function') {
      throw new TypeError(`geometry projection environment is missing ${key}`);
    }
  }
  const textLayoutMetrics = options.textLayoutMetrics;
  if (
    textLayoutMetrics !== undefined &&
    (typeof textLayoutMetrics !== 'object' ||
      textLayoutMetrics === null ||
      typeof textLayoutMetrics.internFont !== 'function' ||
      typeof textLayoutMetrics.measureText !== 'function')
  ) {
    throw new TypeError(
      'geometry projection options have invalid textLayoutMetrics',
    );
  }
}

function createClosedRead(
  graph: SceneGraphLike,
  allowedNodeIds: readonly string[],
  sourceNodes: readonly BaseNode[],
): GeometryReadView {
  const allowed = new Set(allowedNodeIds);
  const nodes = new Map<string, BaseNode>();
  for (const [index, node] of cloneNodeSnapshot(sourceNodes).entries()) {
    if (node.parentId !== null && !allowed.has(node.parentId)) {
      node.parentId = null;
    }
    nodes.set(allowedNodeIds[index]!, node);
  }
  const childIds = new Map<string, readonly string[]>();
  for (const parentId of allowedNodeIds) {
    childIds.set(
      parentId,
      graph.getChildIds(parentId).filter((id) => allowed.has(id)),
    );
  }
  const roots = allowedNodeIds.filter((id) => nodes.get(id)?.parentId === null);
  return {
    getNode: (id) => nodes.get(id),
    getParentId: (id) => nodes.get(id)?.parentId,
    getChildIds: (parentId) => [...(childIds.get(parentId) ?? [])],
    getRootIds: () => [...roots],
  };
}

function snapshotTransform(
  transform: TransformComponent,
): Readonly<TransformComponent> {
  const canonical = (value: number): number => (value === 0 ? 0 : value);
  return {
    x: canonical(transform.x),
    y: canonical(transform.y),
    width: canonical(transform.width),
    height: canonical(transform.height),
    rotation: canonical(transform.rotation),
    ...(transform.flipHorizontal === undefined
      ? {}
      : { flipHorizontal: transform.flipHorizontal }),
  };
}

function readOwnDataValue(
  value: object,
  key: PropertyKey,
): { readonly found: boolean; readonly value?: unknown } {
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  if (!descriptor || !('value' in descriptor)) return { found: false };
  return { found: true, value: descriptor.value };
}

function readCompleteFiniteTransform(
  value: unknown,
): TransformComponent | null {
  try {
    if (
      !value ||
      typeof value !== 'object' ||
      Array.isArray(value) ||
      Object.getPrototypeOf(value) !== Object.prototype
    ) {
      return null;
    }
    const keys = Reflect.ownKeys(value);
    const requiredKeys = ['x', 'y', 'width', 'height', 'rotation'] as const;
    if (
      keys.length < requiredKeys.length ||
      keys.length > requiredKeys.length + 1 ||
      keys.some(
        (key) =>
          typeof key !== 'string' ||
          ![...requiredKeys, 'flipHorizontal'].includes(key),
      )
    ) {
      return null;
    }
    const numbers: Record<(typeof requiredKeys)[number], number> = {
      x: 0,
      y: 0,
      width: 0,
      height: 0,
      rotation: 0,
    };
    for (const key of requiredKeys) {
      const field = readOwnDataValue(value, key);
      if (
        !field.found ||
        typeof field.value !== 'number' ||
        !Number.isFinite(field.value)
      ) {
        return null;
      }
      numbers[key] = field.value;
    }
    const flip = readOwnDataValue(value, 'flipHorizontal');
    if (flip.found && typeof flip.value !== 'boolean') return null;
    return {
      ...numbers,
      ...(flip.found ? { flipHorizontal: flip.value as boolean } : {}),
    };
  } catch {
    return null;
  }
}

function readTransformOnlyPatch(
  value: unknown,
): { readonly transform: TransformComponent } | null {
  try {
    if (
      !value ||
      typeof value !== 'object' ||
      Array.isArray(value) ||
      Object.getPrototypeOf(value) !== Object.prototype
    ) {
      return null;
    }
    const keys = Reflect.ownKeys(value);
    if (keys.length !== 1 || keys[0] !== 'transform') return null;
    const transform = readOwnDataValue(value, 'transform');
    if (!transform.found) return null;
    const normalized = readCompleteFiniteTransform(transform.value);
    if (!normalized) return null;
    const patch = { transform: normalized };
    return isCurrentFlexFractionalTransform(value)
      ? markCurrentFlexFractionalTransform(patch)
      : patch;
  } catch {
    return null;
  }
}

function snapshotGeometryStages(
  environment: GeometryProjectionEnvironment,
  recordInvalid: (id: string) => void,
): readonly GeometryStage[] {
  const rawStages: unknown = environment.createStages(environment);
  let stageArray: unknown[] | null = null;
  let stageCount = 0;
  try {
    if (Array.isArray(rawStages)) {
      stageCount = rawStages.length;
      stageArray = rawStages;
    }
  } catch {
    // Converted below to the same bounded operational error.
  }
  if (!stageArray) {
    throw new TypeError('geometry stage factory must return an array');
  }
  if (stageCount > MAX_GEOMETRY_STAGES) {
    throw new RangeError(
      `geometry projection accepts at most ${MAX_GEOMETRY_STAGES} stages`,
    );
  }
  const names = new Set<string>();
  const stages: GeometryStage[] = [];
  for (let index = 0; index < stageCount; index += 1) {
    let stage: unknown;
    let name: unknown;
    let project: unknown;
    try {
      stage = stageArray[index];
      if (
        !stage ||
        (typeof stage !== 'object' && typeof stage !== 'function')
      ) {
        throw new TypeError();
      }
      name = Reflect.get(stage, 'name');
      project = Reflect.get(stage, 'project');
    } catch {
      throw new TypeError(
        'geometry stage must expose a readable name and project',
      );
    }
    if (
      typeof name !== 'string' ||
      name.length === 0 ||
      name.length > MAX_STAGE_NAME_CODE_UNITS
    ) {
      throw new TypeError(
        `geometry stage name must be a nonempty string of at most ${MAX_STAGE_NAME_CODE_UNITS} code units`,
      );
    }
    if (names.has(name)) {
      throw new TypeError('geometry stage names must be unique');
    }
    if (typeof project !== 'function') {
      throw new TypeError('geometry stage project must be callable');
    }
    names.add(name);
    const authority = stage;
    const callable = project as GeometryStage['project'];
    stages.push({
      name,
      project(context: GeometryStageContext): SceneGeometryPlan {
        const rawPlan: unknown = Reflect.apply(callable, authority, [context]);
        return validateRawStagePlan(rawPlan, context, recordInvalid);
      },
    });
  }
  return stages;
}

function validateRawStagePlan(
  rawPlan: unknown,
  context: GeometryStageContext,
  recordInvalid: (id: string) => void,
): SceneGeometryPlan {
  let size: number;
  let entries: MapIterator<[unknown, unknown]>;
  try {
    size = Reflect.apply(MAP_SIZE_GETTER, rawPlan, []);
    entries = Reflect.apply(MAP_ENTRIES, rawPlan, []);
  } catch {
    recordInvalid(INVALID_STAGE_PLAN_ID);
    return new Map();
  }
  if (
    !Number.isSafeInteger(size) ||
    size < 0 ||
    size > Math.min(context.affectedIds.size, MAX_PROJECTED_NODES)
  ) {
    recordInvalid(INVALID_STAGE_PLAN_ID);
    return new Map();
  }
  const accepted = new Map<
    string,
    { readonly transform: TransformComponent }
  >();
  let malformed = false;
  for (let index = 0; index < size; index += 1) {
    let step: IteratorResult<[unknown, unknown]>;
    try {
      step = Reflect.apply(MAP_ITERATOR_NEXT, entries, []);
    } catch {
      recordInvalid(INVALID_STAGE_PLAN_ID);
      malformed = true;
      break;
    }
    if (step.done || !Array.isArray(step.value) || step.value.length !== 2) {
      recordInvalid(INVALID_STAGE_PLAN_ID);
      malformed = true;
      break;
    }
    const [nodeId, rawPatch] = step.value;
    if (typeof nodeId !== 'string') {
      recordInvalid(INVALID_NODE_ID);
      malformed = true;
      continue;
    }
    const patch = readTransformOnlyPatch(rawPatch);
    if (!context.affectedIds.has(nodeId) || !patch) {
      recordInvalid(nodeId);
      malformed = true;
      continue;
    }
    accepted.set(nodeId, patch);
  }
  if (!malformed) {
    try {
      if (!Reflect.apply(MAP_ITERATOR_NEXT, entries, []).done) {
        recordInvalid(INVALID_STAGE_PLAN_ID);
        malformed = true;
      }
    } catch {
      recordInvalid(INVALID_STAGE_PLAN_ID);
      malformed = true;
    }
  }
  return malformed ? new Map() : accepted;
}

function boundedStrings(
  values: readonly string[],
  compareCodeUnits: (left: string, right: string) => number,
  maximum: number,
): readonly string[] {
  return [...new Set(values)]
    .map((value) => value.slice(0, MAX_PUBLIC_DIAGNOSTIC_TEXT))
    .sort(compareCodeUnits)
    .slice(0, maximum);
}

function snapshotDiagnostic(
  diagnostic: GeometryProjectionDiagnostic,
  compareCodeUnits: (left: string, right: string) => number,
): SceneGeometryProjectionDiagnostic {
  return {
    kind: diagnostic.kind,
    passes: diagnostic.passes,
    stages: boundedStrings(
      diagnostic.stages,
      compareCodeUnits,
      MAX_PUBLIC_DIAGNOSTIC_STAGES,
    ),
    affectedNodeIds: boundedStrings(
      diagnostic.affectedIds,
      compareCodeUnits,
      MAX_PUBLIC_DIAGNOSTIC_IDS,
    ),
    ...(diagnostic.resourceKeys === undefined
      ? {}
      : {
          resourceKeys: boundedStrings(
            diagnostic.resourceKeys,
            compareCodeUnits,
            MAX_PUBLIC_DIAGNOSTIC_IDS,
          ),
        }),
    ...(diagnostic.executedTaskCount === undefined
      ? {}
      : { executedTaskCount: diagnostic.executedTaskCount }),
    ...(diagnostic.taskCap === undefined
      ? {}
      : { taskCap: diagnostic.taskCap }),
    ...(diagnostic.period === undefined ? {} : { period: diagnostic.period }),
    ...(diagnostic.repeatedAtPass === undefined
      ? {}
      : { repeatedAtPass: diagnostic.repeatedAtPass }),
    ...(diagnostic.cyclePath === undefined
      ? {}
      : {
          cyclePath: diagnostic.cyclePath
            .slice(0, MAX_PUBLIC_DIAGNOSTIC_IDS)
            .map(({ nodeId, quantity }) => ({
              nodeId: nodeId.slice(0, MAX_PUBLIC_DIAGNOSTIC_TEXT),
              quantity,
            })),
        }),
    ...(diagnostic.inputDiagnostics === undefined
      ? {}
      : {
          inputDiagnostics: diagnostic.inputDiagnostics
            .map(({ code, path }) => ({
              code: code.slice(0, MAX_PUBLIC_DIAGNOSTIC_TEXT),
              path: path.slice(0, MAX_PUBLIC_DIAGNOSTIC_TEXT),
            }))
            .slice(0, MAX_PUBLIC_DIAGNOSTIC_IDS),
        }),
    ...(diagnostic.maxBytes === undefined
      ? {}
      : { maxBytes: diagnostic.maxBytes }),
    ...(diagnostic.admittedBytes === undefined
      ? {}
      : { admittedBytes: diagnostic.admittedBytes }),
    ...(diagnostic.firstRejectedNodeId === undefined
      ? {}
      : {
          firstRejectedNodeId: diagnostic.firstRejectedNodeId.slice(
            0,
            MAX_PUBLIC_DIAGNOSTIC_TEXT,
          ),
        }),
    ...(diagnostic.firstRejectedBytes === undefined
      ? {}
      : { firstRejectedBytes: diagnostic.firstRejectedBytes }),
  };
}

function resultIdentity(options: ProjectSceneGeometryOptions): object {
  return {
    ...(options.sourceRevision === undefined
      ? {}
      : { sourceRevision: options.sourceRevision }),
    ...(options.sourceGeneration === undefined
      ? {}
      : { sourceGeneration: options.sourceGeneration }),
  };
}

function invalidPatchDiagnostic(
  passes: number,
  nodeIds: readonly string[],
  compareCodeUnits: (left: string, right: string) => number,
): SceneGeometryProjectionDiagnostic {
  return {
    kind: 'invalid-patch' as const,
    passes,
    stages: [],
    affectedNodeIds: boundedStrings(
      nodeIds,
      compareCodeUnits,
      MAX_PUBLIC_DIAGNOSTIC_IDS,
    ),
  };
}

/**
 * Pure, generated-subset-safe geometry projection. The supplied graph is only
 * read; returned transform patches are normalized, owned snapshots.
 */
function projectSceneGeometryUncached(
  graph: SceneGraphLike,
  options: ProjectSceneGeometryOptions,
): ProjectSceneGeometryResult {
  const sourceNodes: BaseNode[] = [];
  const missingBounds: string[] = [];
  for (const id of options.allowedNodeIds) {
    const node = graph.getNode(id);
    if (!node) throw new Error(`allowed node is missing: ${id}`);
    sourceNodes.push(node);
    if (readCompleteFiniteTransform(node.components.transform) === null)
      missingBounds.push(id);
  }
  if (missingBounds.length > 0) {
    return {
      ...resultIdentity(options),
      patches: [],
      passes: 0,
      diagnostics: [
        {
          kind: 'missing-bounds' as const,
          passes: 0,
          stages: [],
          affectedNodeIds: boundedStrings(
            missingBounds,
            options.environment.compareCodeUnits,
            MAX_PUBLIC_DIAGNOSTIC_IDS,
          ),
        },
      ],
    };
  }
  const read = measureDevWork(
    'geometry.explicit.snapshot',
    () => createClosedRead(graph, options.allowedNodeIds, sourceNodes),
    () => ({ nodes: sourceNodes.length }),
  );
  const allowed = new Set(options.allowedNodeIds);
  let invalidStagePatchDetected = false;
  const invalidStagePatchIds = new Set<string>();
  const recordInvalidStagePatch = (nodeId: string): void => {
    invalidStagePatchDetected = true;
    if (invalidStagePatchIds.size < MAX_PUBLIC_DIAGNOSTIC_IDS) {
      invalidStagePatchIds.add(nodeId.slice(0, MAX_PUBLIC_DIAGNOSTIC_TEXT));
    }
  };
  const stages = snapshotGeometryStages(
    options.environment,
    recordInvalidStagePatch,
  );
  const projection = new SceneGeometryProjection({
    environment: options.environment,
    textLayoutMetrics: options.textLayoutMetrics ?? null,
    stages,
    maxPasses: options.maxPasses,
    ...(options.maxTextMeasurementBytesPerPass === undefined
      ? {}
      : {
          maxTextMeasurementBytesPerPass:
            options.maxTextMeasurementBytesPerPass,
        }),
  });
  const projected = measureDevWork('geometry.explicit.solve', () =>
    projection.project(read, {
      ...(options.invalidations === undefined
        ? {}
        : { invalidations: options.invalidations }),
      ...(options.maxTasks === undefined ? {} : { maxTasks: options.maxTasks }),
    }),
  );
  if (invalidStagePatchDetected) {
    return {
      ...resultIdentity(options),
      patches: [],
      passes: projected.passes,
      diagnostics: [
        invalidPatchDiagnostic(
          projected.passes,
          [...invalidStagePatchIds],
          options.environment.compareCodeUnits,
        ),
      ],
    };
  }
  if (projected.diagnostics.length > 0) {
    return {
      ...resultIdentity(options),
      patches: [],
      passes: projected.passes,
      diagnostics: projected.diagnostics.map((diagnostic) =>
        snapshotDiagnostic(diagnostic, options.environment.compareCodeUnits),
      ),
    };
  }

  const invalidIds: string[] = [];
  const patches: SceneGeometryTransformPatch[] = [];
  for (const [nodeId, patch] of projected.patches) {
    // Stages were admitted as transform-only above. The solver also derives
    // resized contours for its internal writers; the public ABI returns boxes.
    const normalized = readTransformOnlyPatch({ transform: patch.transform });
    if (!allowed.has(nodeId) || !normalized) {
      invalidIds.push(nodeId);
      continue;
    }
    patches.push({
      nodeId,
      transform: snapshotTransform(normalized.transform),
      ...(isCurrentFlexFractionalTransform(patch)
        ? { preserveFractionalTransform: true as const }
        : {}),
    });
  }
  if (invalidIds.length > 0) {
    return {
      ...resultIdentity(options),
      patches: [],
      passes: projected.passes,
      diagnostics: [
        invalidPatchDiagnostic(
          projected.passes,
          invalidIds,
          options.environment.compareCodeUnits,
        ),
      ],
    };
  }
  patches.sort((left, right) =>
    options.environment.compareCodeUnits(left.nodeId, right.nodeId),
  );
  return {
    ...resultIdentity(options),
    patches,
    passes: projected.passes,
    diagnostics: [],
  };
}

function canonicalCacheKey(
  graph: SceneGraphLike,
  options: ProjectSceneGeometryOptions,
  cache: GeometryProjectionCache,
): string {
  const compare = options.environment.compareCodeUnits;
  const invalidations = [...(options.invalidations ?? [])]
    .map(({ nodeId, quantity, reason }) => ({ nodeId, quantity, reason }))
    .sort(
      (left, right) =>
        compare(left.nodeId, right.nodeId) ||
        compare(left.quantity, right.quantity) ||
        compare(left.reason, right.reason),
    );
  const uniqueInvalidations = invalidations.filter(
    (fact, index) =>
      index === 0 ||
      fact.nodeId !== invalidations[index - 1]!.nodeId ||
      fact.quantity !== invalidations[index - 1]!.quantity ||
      fact.reason !== invalidations[index - 1]!.reason,
  );
  return `${options.cacheKey}\u0000${JSON.stringify({
    graphIdentity:
      options.snapshotIdentity ?? `instance:${cache.identityOf(graph)}`,
    graphRevision: graph.getVersion(),
    environmentIdentity:
      options.environmentIdentity ??
      `instance:${cache.identityOf(options.environment)}`,
    allowedNodeIds: [...options.allowedNodeIds].sort(compare),
    invalidations: uniqueInvalidations,
    maxPasses: options.maxPasses,
    maxTasks: options.maxTasks ?? null,
    maxTextMeasurementBytesPerPass:
      options.maxTextMeasurementBytesPerPass ?? null,
    abi: options.abi ?? SCENE_GEOMETRY_ABI,
    resourceRevision: options.resourceRevision ?? 'default',
    sourceRevision: options.sourceRevision ?? null,
    sourceGeneration: options.sourceGeneration ?? null,
  })}`;
}

export function projectSceneGeometry(
  graph: SceneGraphLike,
  options: ProjectSceneGeometryOptions,
): ProjectSceneGeometryResult {
  assertProjectSceneGeometryOptions(options);
  if (!options.cache || options.cacheKey === undefined) {
    return projectSceneGeometryUncached(graph, options);
  }
  for (const id of options.allowedNodeIds) {
    if (!graph.getNode(id)) throw new Error(`allowed node is missing: ${id}`);
  }
  const key = canonicalCacheKey(graph, options, options.cache);
  const cached = options.cache.get(key);
  if (cached) return cached;
  const result = projectSceneGeometryUncached(graph, options);
  options.cache.set(key, result);
  return result;
}
