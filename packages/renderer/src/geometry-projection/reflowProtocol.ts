import type { SceneGraph } from '@repo/engine/scene';
import {
  decodeNativeSceneSnapshot,
  encodeNativeSceneSnapshot,
  hashNativeSceneSnapshot,
  type NativeSceneSnapshotV4,
} from '@repo/engine/serialization';
import type { GeometryInvalidationFact } from '../systems/sceneGeometry/dependencyGraph';
import type { GeometryProjectionEnvironment } from './environment';
import {
  GeometryProjectionCache,
  SCENE_GEOMETRY_ABI,
  assertProjectSceneGeometryOptions,
  projectSceneGeometry,
  type ProjectSceneGeometryResult,
  type SceneGeometryAbi,
  type SceneGeometryProjectionDiagnostic,
} from './projectSceneGeometry';

/** Structured-clone-safe request shared by synchronous and worker hosts. */
export interface SceneGeometryRequestV1 {
  readonly abi: SceneGeometryAbi;
  readonly documentRevision: number | string;
  readonly requestGeneration: number;
  readonly resourceRevision: string;
  readonly snapshot: NativeSceneSnapshotV4;
  readonly allowedNodeIds: readonly string[];
  readonly invalidations?: readonly GeometryInvalidationFact[];
  readonly maxPasses: number;
  readonly maxTasks?: number;
  readonly cacheKey?: string;
}

export interface CreateSceneGeometryRequestV1Options {
  readonly documentRevision: number | string;
  readonly requestGeneration: number;
  readonly resourceRevision: string;
  readonly allowedNodeIds: readonly string[];
  readonly invalidations?: readonly GeometryInvalidationFact[];
  readonly maxPasses: number;
  readonly maxTasks?: number;
  readonly cacheKey?: string;
}

/** Host-owned resources. A worker and sync host provide this same contract. */
export interface SceneGeometryRuntimeV1 {
  readonly environment: GeometryProjectionEnvironment;
  readonly resourceRevision: string;
  readonly cache?: GeometryProjectionCache;
}

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function cloneInvalidations(
  invalidations: readonly GeometryInvalidationFact[] | undefined,
): readonly GeometryInvalidationFact[] | undefined {
  return invalidations === undefined
    ? undefined
    : invalidations.map(({ nodeId, quantity, reason }) => ({
        nodeId,
        quantity,
        reason,
      }));
}

/** Capture exactly one document snapshot before dispatching it to either host. */
export function createSceneGeometryRequestV1(
  graph: SceneGraph,
  options: CreateSceneGeometryRequestV1Options,
): SceneGeometryRequestV1 {
  const allowed = new Set(options.allowedNodeIds);
  const rootIds = options.allowedNodeIds.filter((nodeId) => {
    const node = graph.getNode(nodeId);
    if (!node) throw new Error(`allowed node is missing: ${nodeId}`);
    return node.parentId === null || !allowed.has(node.parentId);
  });
  const invalidations = cloneInvalidations(options.invalidations);
  return {
    abi: SCENE_GEOMETRY_ABI,
    documentRevision: options.documentRevision,
    requestGeneration: options.requestGeneration,
    resourceRevision: options.resourceRevision,
    snapshot: encodeNativeSceneSnapshot(graph, rootIds),
    allowedNodeIds: [...options.allowedNodeIds],
    ...(invalidations === undefined ? {} : { invalidations }),
    maxPasses: options.maxPasses,
    ...(options.maxTasks === undefined ? {} : { maxTasks: options.maxTasks }),
    ...(options.cacheKey === undefined ? {} : { cacheKey: options.cacheKey }),
  };
}

function pendingResourceResult(
  request: SceneGeometryRequestV1,
): ProjectSceneGeometryResult {
  const diagnostic: SceneGeometryProjectionDiagnostic = {
    kind: 'resource-pending',
    passes: 0,
    stages: [],
    affectedNodeIds: [...new Set(request.allowedNodeIds)].sort(
      compareCodeUnits,
    ),
    resourceKeys: [request.resourceRevision],
  };
  return {
    sourceRevision: request.documentRevision,
    sourceGeneration: request.requestGeneration,
    patches: [],
    passes: 0,
    diagnostics: [diagnostic],
  };
}

/** Pure worker entry point: decode, validate and run the same projection API. */
export function executeSceneGeometryRequestV1(
  request: SceneGeometryRequestV1,
  runtime: SceneGeometryRuntimeV1,
): ProjectSceneGeometryResult {
  const environment: GeometryProjectionEnvironment = {
    ...runtime.environment,
    compareCodeUnits,
  };
  const snapshotIdentity = hashNativeSceneSnapshot(request.snapshot);
  const environmentIdentity = `${request.abi.solverAbiVersion}:${request.abi.shapingAbiVersion}:${request.resourceRevision}`;
  if (
    (typeof request.documentRevision !== 'string' &&
      typeof request.documentRevision !== 'number') ||
    (typeof request.documentRevision === 'string' &&
      request.documentRevision.length === 0) ||
    (typeof request.documentRevision === 'number' &&
      !Number.isFinite(request.documentRevision))
  ) {
    throw new TypeError(
      'documentRevision must be a finite number or non-empty string',
    );
  }
  if (
    typeof runtime.resourceRevision !== 'string' ||
    runtime.resourceRevision.length === 0
  ) {
    throw new TypeError('runtime resourceRevision must be a non-empty string');
  }
  assertProjectSceneGeometryOptions({
    environment,
    allowedNodeIds: request.allowedNodeIds,
    maxPasses: request.maxPasses,
    ...(request.maxTasks === undefined ? {} : { maxTasks: request.maxTasks }),
    abi: request.abi,
    resourceRevision: request.resourceRevision,
    snapshotIdentity,
    environmentIdentity,
    sourceRevision: request.documentRevision,
    sourceGeneration: request.requestGeneration,
  });
  const graph = decodeNativeSceneSnapshot(request.snapshot);
  if (runtime.resourceRevision !== request.resourceRevision) {
    return pendingResourceResult(request);
  }
  return projectSceneGeometry(graph, {
    environment,
    allowedNodeIds: request.allowedNodeIds,
    maxPasses: request.maxPasses,
    ...(request.maxTasks === undefined ? {} : { maxTasks: request.maxTasks }),
    ...(request.invalidations === undefined
      ? {}
      : { invalidations: request.invalidations }),
    abi: request.abi,
    resourceRevision: request.resourceRevision,
    snapshotIdentity,
    environmentIdentity,
    sourceRevision: request.documentRevision,
    sourceGeneration: request.requestGeneration,
    ...(request.cacheKey === undefined || runtime.cache === undefined
      ? {}
      : { cacheKey: request.cacheKey, cache: runtime.cache }),
  });
}
