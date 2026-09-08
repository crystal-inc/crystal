import {
  cloneNode,
  type BaseNode,
  type TransformComponent,
} from "@repo/engine/nodes";
import type { SceneGraphLike } from "@repo/engine/scene";
import { SceneGeometryProjection } from "../systems/SceneGeometryProjection";
import type {
  GeometryProjectionDiagnostic,
  GeometryReadView,
  GeometryStage,
  GeometryStageContext,
  SceneGeometryPlan,
} from "../systems/sceneGeometry/types";
import type { GeometryProjectionEnvironment } from "./environment";
import type { TextLayoutMetricsProvider } from "../text-metrics/types";

const MAX_PUBLIC_DIAGNOSTIC_IDS = 1_024;
const MAX_PUBLIC_DIAGNOSTIC_STAGES = 64;
const MAX_PUBLIC_DIAGNOSTIC_TEXT = 256;
const MAX_ALLOWED_NODE_IDS = 10_000;
const MAX_PROJECTION_PASSES = 64;
const MAX_GEOMETRY_STAGES = 64;
const MAX_STAGE_NAME_CODE_UNITS = 256;
const INVALID_STAGE_PLAN_ID = "<invalid-stage-plan>";
const INVALID_NODE_ID = "<invalid-node-id>";
const EMPTY_CHILD_IDS: readonly string[] = Object.freeze([]);
const MAP_SIZE_GETTER = Object.getOwnPropertyDescriptor(
  Map.prototype,
  "size",
)!.get as (this: Map<unknown, unknown>) => number;
const MAP_ENTRIES = Map.prototype.entries;
const MAP_ITERATOR_NEXT = Object.getPrototypeOf(
  new Map<unknown, unknown>().entries(),
).next as (
  this: MapIterator<[unknown, unknown]>,
) => IteratorResult<[unknown, unknown]>;

export interface SceneGeometryTransformPatch {
  readonly nodeId: string;
  readonly transform: Readonly<TransformComponent>;
}

export interface SceneGeometryProjectionDiagnostic {
  readonly kind: "non-convergence" | "invalid-patch";
  readonly passes: number;
  readonly stages: readonly string[];
  readonly affectedNodeIds: readonly string[];
}

export interface ProjectSceneGeometryResult {
  readonly patches: readonly SceneGeometryTransformPatch[];
  readonly passes: number;
  readonly diagnostics: readonly SceneGeometryProjectionDiagnostic[];
}

export interface ProjectSceneGeometryOptions {
  readonly environment: GeometryProjectionEnvironment;
  /** Canonical sizing authority; omission leaves intrinsic text boxes unchanged. */
  readonly textLayoutMetrics?: TextLayoutMetricsProvider;
  readonly allowedNodeIds: readonly string[];
  readonly maxPasses: number;
}

function assertOptions(options: ProjectSceneGeometryOptions): void {
  if (
    !Number.isSafeInteger(options.maxPasses) ||
    options.maxPasses <= 0
  ) {
    throw new RangeError("maxPasses must be a positive safe integer");
  }
  if (options.maxPasses > MAX_PROJECTION_PASSES) {
    throw new RangeError(
      `maxPasses must be at most ${MAX_PROJECTION_PASSES}`,
    );
  }
  if (!Array.isArray(options.allowedNodeIds)) {
    throw new TypeError("allowedNodeIds must be an array");
  }
  if (options.allowedNodeIds.length > MAX_ALLOWED_NODE_IDS) {
    throw new RangeError(
      `allowedNodeIds must contain at most ${MAX_ALLOWED_NODE_IDS} ids`,
    );
  }
  const ids = new Set(options.allowedNodeIds);
  if (ids.size !== options.allowedNodeIds.length) {
    throw new Error("allowedNodeIds must be unique");
  }
  const environment = options.environment;
  for (const key of [
    "createMeasureContext",
    "resolveFontCoverageFallback",
    "segmentGraphemes",
    "resolveAutoLayoutBaseline",
    "compareCodeUnits",
    "createStages",
  ] as const) {
    if (typeof environment[key] !== "function") {
      throw new TypeError(`geometry projection environment is missing ${key}`);
    }
  }
  const textLayoutMetrics = options.textLayoutMetrics;
  if (
    textLayoutMetrics !== undefined &&
    (typeof textLayoutMetrics !== "object" ||
      textLayoutMetrics === null ||
      typeof textLayoutMetrics.internFont !== "function" ||
      typeof textLayoutMetrics.measureText !== "function")
  ) {
    throw new TypeError("geometry projection options have invalid textLayoutMetrics");
  }
}

function createClosedRead(
  graph: SceneGraphLike,
  allowedNodeIds: readonly string[],
): GeometryReadView {
  const allowed = new Set(allowedNodeIds);
  const nodes = new Map<string, BaseNode>();
  for (const id of allowedNodeIds) {
    const source = graph.getNode(id);
    if (!source) throw new Error(`allowed node is missing: ${id}`);
    const node = cloneNode(source, 'variant');
    if (node.parentId !== null && !allowed.has(node.parentId)) {
      node.parentId = null;
    }
    nodes.set(id, node);
  }
  const childIds = new Map<string, readonly string[]>();
  for (const parentId of allowedNodeIds) {
    childIds.set(
      parentId,
      Object.freeze(
        graph.getChildIds(parentId).filter((id) => allowed.has(id)),
      ),
    );
  }
  const roots = Object.freeze(
    allowedNodeIds.filter((id) => nodes.get(id)?.parentId === null),
  );
  return {
    getNode: (id) => nodes.get(id),
    getChildIds: (parentId) => childIds.get(parentId) ?? EMPTY_CHILD_IDS,
    getRootIds: () => roots,
  };
}

function freezeTransform(transform: TransformComponent): Readonly<TransformComponent> {
  return Object.freeze({
    x: transform.x,
    y: transform.y,
    width: transform.width,
    height: transform.height,
    rotation: transform.rotation,
    ...(transform.flipHorizontal === undefined
      ? {}
      : { flipHorizontal: transform.flipHorizontal }),
  });
}

function readOwnDataValue(
  value: object,
  key: PropertyKey,
): { readonly found: boolean; readonly value?: unknown } {
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  if (!descriptor || !("value" in descriptor)) return { found: false };
  return { found: true, value: descriptor.value };
}

function readCompleteFiniteTransform(value: unknown): TransformComponent | null {
  try {
    if (
      !value ||
      typeof value !== "object" ||
      Array.isArray(value) ||
      Object.getPrototypeOf(value) !== Object.prototype
    ) {
      return null;
    }
    const keys = Reflect.ownKeys(value);
    const requiredKeys = ["x", "y", "width", "height", "rotation"] as const;
    if (
      keys.length < requiredKeys.length ||
      keys.length > requiredKeys.length + 1 ||
      keys.some((key) =>
        typeof key !== "string" ||
        ![...requiredKeys, "flipHorizontal"].includes(key)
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
        typeof field.value !== "number" ||
        !Number.isFinite(field.value)
      ) {
        return null;
      }
      numbers[key] = field.value;
    }
    const flip = readOwnDataValue(value, "flipHorizontal");
    if (flip.found && typeof flip.value !== "boolean") return null;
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
      typeof value !== "object" ||
      Array.isArray(value) ||
      Object.getPrototypeOf(value) !== Object.prototype
    ) {
      return null;
    }
    const keys = Reflect.ownKeys(value);
    if (keys.length !== 1 || keys[0] !== "transform") return null;
    const transform = readOwnDataValue(value, "transform");
    if (!transform.found) return null;
    const normalized = readCompleteFiniteTransform(transform.value);
    return normalized ? { transform: normalized } : null;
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
    throw new TypeError("geometry stage factory must return an array");
  }
  if (stageCount > MAX_GEOMETRY_STAGES) {
    throw new RangeError(`geometry projection accepts at most ${MAX_GEOMETRY_STAGES} stages`);
  }
  const names = new Set<string>();
  const stages: GeometryStage[] = [];
  for (let index = 0; index < stageCount; index += 1) {
    let stage: unknown;
    let name: unknown;
    let project: unknown;
    try {
      stage = stageArray[index];
      if (!stage || (typeof stage !== "object" && typeof stage !== "function")) {
        throw new TypeError();
      }
      name = Reflect.get(stage, "name");
      project = Reflect.get(stage, "project");
    } catch {
      throw new TypeError("geometry stage must expose a readable name and project");
    }
    if (
      typeof name !== "string" ||
      name.length === 0 ||
      name.length > MAX_STAGE_NAME_CODE_UNITS
    ) {
      throw new TypeError(
        `geometry stage name must be a nonempty string of at most ${MAX_STAGE_NAME_CODE_UNITS} code units`,
      );
    }
    if (names.has(name)) {
      throw new TypeError("geometry stage names must be unique");
    }
    if (typeof project !== "function") {
      throw new TypeError("geometry stage project must be callable");
    }
    names.add(name);
    const authority = stage;
    const callable = project as GeometryStage["project"];
    stages.push(Object.freeze({
      name,
      project(context: GeometryStageContext): SceneGeometryPlan {
        const rawPlan: unknown = Reflect.apply(callable, authority, [context]);
        return validateRawStagePlan(rawPlan, context, recordInvalid);
      },
    }));
  }
  return Object.freeze(stages);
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
    size > Math.min(context.affectedIds.size, MAX_ALLOWED_NODE_IDS)
  ) {
    recordInvalid(INVALID_STAGE_PLAN_ID);
    return new Map();
  }
  const accepted = new Map<string, { readonly transform: TransformComponent }>();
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
    if (typeof nodeId !== "string") {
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
  return Object.freeze(
    [...new Set(values)]
      .map((value) => value.slice(0, MAX_PUBLIC_DIAGNOSTIC_TEXT))
      .sort(compareCodeUnits)
      .slice(0, maximum),
  );
}

function freezeDiagnostic(
  diagnostic: GeometryProjectionDiagnostic,
  compareCodeUnits: (left: string, right: string) => number,
): SceneGeometryProjectionDiagnostic {
  return Object.freeze({
    kind: "non-convergence" as const,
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
  });
}

function invalidPatchDiagnostic(
  passes: number,
  nodeIds: readonly string[],
  compareCodeUnits: (left: string, right: string) => number,
): SceneGeometryProjectionDiagnostic {
  return Object.freeze({
    kind: "invalid-patch" as const,
    passes,
    stages: Object.freeze([]),
    affectedNodeIds: boundedStrings(
      nodeIds,
      compareCodeUnits,
      MAX_PUBLIC_DIAGNOSTIC_IDS,
    ),
  });
}

/**
 * Pure, generated-subset-safe geometry projection. The supplied graph is only
 * read; returned transform patches are normalized snapshots and deeply frozen.
 */
export function projectSceneGeometry(
  graph: SceneGraphLike,
  options: ProjectSceneGeometryOptions,
): ProjectSceneGeometryResult {
  assertOptions(options);
  for (const id of options.allowedNodeIds) {
    if (!graph.getNode(id)) throw new Error(`allowed node is missing: ${id}`);
  }
  const read = createClosedRead(graph, options.allowedNodeIds);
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
  });
  const projected = projection.project(read);
  if (invalidStagePatchDetected) {
    return Object.freeze({
      patches: Object.freeze([]),
      passes: projected.passes,
      diagnostics: Object.freeze([
        invalidPatchDiagnostic(
          projected.passes,
          [...invalidStagePatchIds],
          options.environment.compareCodeUnits,
        ),
      ]),
    });
  }
  if (projected.diagnostics.length > 0) {
    return Object.freeze({
      patches: Object.freeze([]),
      passes: projected.passes,
      diagnostics: Object.freeze(
        projected.diagnostics.map((diagnostic) =>
          freezeDiagnostic(diagnostic, options.environment.compareCodeUnits)
        ),
      ),
    });
  }

  const invalidIds: string[] = [];
  const patches: SceneGeometryTransformPatch[] = [];
  for (const [nodeId, patch] of projected.patches) {
    const normalized = readTransformOnlyPatch(patch);
    if (
      !allowed.has(nodeId) ||
      !normalized
    ) {
      invalidIds.push(nodeId);
      continue;
    }
    patches.push(Object.freeze({
      nodeId,
      transform: freezeTransform(normalized.transform),
    }));
  }
  if (invalidIds.length > 0) {
    return Object.freeze({
      patches: Object.freeze([]),
      passes: projected.passes,
      diagnostics: Object.freeze([
        invalidPatchDiagnostic(
          projected.passes,
          invalidIds,
          options.environment.compareCodeUnits,
        ),
      ]),
    });
  }
  patches.sort((left, right) =>
    options.environment.compareCodeUnits(left.nodeId, right.nodeId)
  );
  return Object.freeze({
    patches: Object.freeze(patches),
    passes: projected.passes,
    diagnostics: Object.freeze([]),
  });
}
