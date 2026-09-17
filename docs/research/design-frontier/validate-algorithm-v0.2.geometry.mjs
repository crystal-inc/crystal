import { issue } from "./validate-algorithm-v0.2.core.mjs";
import { SHAPES } from "./validate-algorithm-v0.2.implementation.mjs";
import { TASK6_SCENE_CONTRACT } from "./validate-algorithm-v0.2.oracles.generated.mjs";
import {
  createTask6SceneInventory,
  hasBoundElement,
} from "./validate-algorithm-v0.2.scene-primitives.mjs";
import { createHash } from "node:crypto";

export function createTask6PerpendicularSpatialIndex(
  vertical,
  epsilon,
  { cellSize = 1024 } = {},
) {
  if (!Number.isFinite(cellSize) || cellSize <= 0) {
    throw new RangeError("cellSize must be a finite positive number");
  }
  const cell = (coordinate) => Math.floor(coordinate / cellSize);
  const cellKey = (x, y) => `${x},${y}`;
  const grid = new Map();
  let referenceCount = 0;
  vertical.forEach((segment, originalIndex) => {
    const xCell = cell(segment.fixed);
    const firstYCell = cell(segment.minimum - epsilon);
    const lastYCell = cell(segment.maximum + epsilon);
    for (let yCell = firstYCell; yCell <= lastYCell; yCell += 1) {
      const key = cellKey(xCell, yCell);
      const bucket = grid.get(key) ?? [];
      bucket.push({ originalIndex, segment });
      grid.set(key, bucket);
      referenceCount += 1;
    }
  });
  return {
    referenceCount,
    candidates(horizontal) {
      const candidatesByOrdinal = new Map();
      let candidateChecks = 0;
      const firstXCell = cell(horizontal.minimum - epsilon);
      const lastXCell = cell(horizontal.maximum + epsilon);
      const firstYCell = cell(horizontal.fixed - epsilon);
      const lastYCell = cell(horizontal.fixed + epsilon);
      for (let xCell = firstXCell; xCell <= lastXCell; xCell += 1) {
        for (let yCell = firstYCell; yCell <= lastYCell; yCell += 1) {
          for (const candidate of grid.get(cellKey(xCell, yCell)) ?? []) {
            candidateChecks += 1;
            const segment = candidate.segment;
            if (
              segment.fixed >= horizontal.minimum - epsilon &&
              segment.fixed <= horizontal.maximum + epsilon &&
              horizontal.fixed >= segment.minimum - epsilon &&
              horizontal.fixed <= segment.maximum + epsilon
            ) {
              candidatesByOrdinal.set(candidate.originalIndex, candidate);
            }
          }
        }
      }
      return {
        candidateChecks,
        rows: [...candidatesByOrdinal.values()].sort(
          (left, right) => left.originalIndex - right.originalIndex,
        ),
      };
    },
  };
}

export function createTask6NeutralTupleAccumulator(task6EdgeIds) {
  const digest = createHash("sha256");
  digest.update("[");
  let count = 0;
  return {
    emit({ leftEdgeId, rightEdgeId, point: [x, y], classification }) {
      if (!task6EdgeIds.has(leftEdgeId) && !task6EdgeIds.has(rightEdgeId)) return;
      if (count > 0) digest.update(",");
      digest.update(JSON.stringify([
        leftEdgeId,
        rightEdgeId,
        Number(x.toFixed(4)),
        Number(y.toFixed(4)),
        classification,
      ]));
      count += 1;
    },
    finish() {
      digest.update("]");
      return {
        neutralIntersectionCount: count,
        neutralIntersectionSha256: digest.digest("hex"),
      };
    },
  };
}

export function task6FullSceneGeometryAudit(scene) {
  const inventory = createTask6SceneInventory(scene, SHAPES);

  function pointOnHorizontalInterior(left, right, rectangle) {
    const [x1, y] = left;
    const [x2] = right;
    if (!(y > rectangle.y && y < rectangle.y + rectangle.height)) return false;
    const minimum = Math.min(x1, x2);
    const maximum = Math.max(x1, x2);
    return maximum > rectangle.x && minimum < rectangle.x + rectangle.width;
  }

  function pointOnVerticalInterior(top, bottom, rectangle) {
    const [x, y1] = top;
    const [, y2] = bottom;
    if (!(x > rectangle.x && x < rectangle.x + rectangle.width)) return false;
    const minimum = Math.min(y1, y2);
    const maximum = Math.max(y1, y2);
    return maximum > rectangle.y && minimum < rectangle.y + rectangle.height;
  }

  function diagonalPenetratesInterior(start, end, rectangle) {
    const dx = end[0] - start[0];
    const dy = end[1] - start[1];
    let minimum = 0;
    let maximum = 1;
    for (const [p, q] of [
      [-dx, start[0] - rectangle.x],
      [dx, rectangle.x + rectangle.width - start[0]],
      [-dy, start[1] - rectangle.y],
      [dy, rectangle.y + rectangle.height - start[1]],
    ]) {
      if (p === 0) {
        if (q <= 0) return false;
        continue;
      }
      const ratio = q / p;
      if (p < 0) minimum = Math.max(minimum, ratio);
      else maximum = Math.min(maximum, ratio);
      if (minimum >= maximum) return false;
    }
    return maximum - minimum > 1e-9;
  }

  function polylinePenetratesRectangle(points, rectangle) {
    for (let index = 1; index < points.length; index += 1) {
      const left = points[index - 1];
      const right = points[index];
      if (left[1] === right[1]) {
        if (pointOnHorizontalInterior(left, right, rectangle)) return true;
      } else if (left[0] === right[0]) {
        if (pointOnVerticalInterior(left, right, rectangle)) return true;
      } else if (diagonalPenetratesInterior(left, right, rectangle)) {
        return true;
      }
    }
    return false;
  }

  const EPSILON = 1e-6;
  let task6GeometryDuplicatePairCount = 0;
  let task6GeometryPerpendicularCandidateChecks = 0;
  let task6GeometrySpatialIndexReferences = 0;
  
  function intervalsOverlap(leftStart, leftEnd, rightStart, rightEnd) {
    return Math.min(leftEnd, rightEnd) - Math.max(leftStart, rightStart);
  }
  
  function pointKey(x, y) {
    return `${x.toFixed(4)},${y.toFixed(4)}`;
  }
  
  function segmentRows(routes) {
    const horizontal = [];
    const vertical = [];
    const diagonal = [];
    for (const route of routes) {
      for (let index = 1; index < route.absolutePoints.length; index += 1) {
        const start = route.absolutePoints[index - 1];
        const end = route.absolutePoints[index];
        if (Math.abs(start[1] - end[1]) < EPSILON) {
          horizontal.push({
            route,
            segmentIndex: index - 1,
            fixed: start[1],
            minimum: Math.min(start[0], end[0]),
            maximum: Math.max(start[0], end[0]),
            start,
            end,
          });
        } else if (Math.abs(start[0] - end[0]) < EPSILON) {
          vertical.push({
            route,
            segmentIndex: index - 1,
            fixed: start[0],
            minimum: Math.min(start[1], end[1]),
            maximum: Math.max(start[1], end[1]),
            start,
            end,
          });
        } else {
          diagonal.push({
            route,
            segmentIndex: index - 1,
            start,
            end,
            minimumX: Math.min(start[0], end[0]),
            maximumX: Math.max(start[0], end[0]),
            minimumY: Math.min(start[1], end[1]),
            maximumY: Math.max(start[1], end[1]),
          });
        }
      }
    }
    return { horizontal, vertical, diagonal };
  }
  
  function endpoint(segment, x, y) {
    return (
      (Math.abs(segment.start[0] - x) < EPSILON &&
        Math.abs(segment.start[1] - y) < EPSILON) ||
      (Math.abs(segment.end[0] - x) < EPSILON &&
        Math.abs(segment.end[1] - y) < EPSILON)
    );
  }
  
  function addPair(result, seen, kind, left, right, point, classification = kind) {
    const [leftEdgeId, rightEdgeId] = [left.route.id, right.route.id].sort();
    const key = `${kind}\0${leftEdgeId}\0${rightEdgeId}\0${pointKey(...point)}`;
    if (seen.has(key)) {
      task6GeometryDuplicatePairCount += 1;
      return null;
    }
    seen.add(key);
    const row = { leftEdgeId, rightEdgeId, point, classification };
    if (result) result.push(row);
    return row;
  }
  
  function collinearAmbiguities(segments) {
    // Manual insertion-ordered grouping preserves Map.groupBy semantics while
    // keeping the validator compatible with the repository's Node >=18 floor.
    const groups = new Map();
    for (const segment of segments) {
      const group = groups.get(segment.fixed);
      if (group) group.push(segment);
      else groups.set(segment.fixed, [segment]);
    }
    const result = [];
    const seen = new Set();
    for (const group of groups.values()) {
      const sorted = [...group].sort(
        (left, right) => left.minimum - right.minimum || left.maximum - right.maximum,
      );
      for (let leftIndex = 0; leftIndex < sorted.length; leftIndex += 1) {
        const left = sorted[leftIndex];
        for (
          let rightIndex = leftIndex + 1;
          rightIndex < sorted.length &&
          sorted[rightIndex].minimum <= left.maximum + EPSILON;
          rightIndex += 1
        ) {
          const right = sorted[rightIndex];
          if (left.route.id === right.route.id) continue;
          if (
            intervalsOverlap(
              left.minimum,
              left.maximum,
              right.minimum,
              right.maximum,
            ) > EPSILON
          ) {
            addPair(
              result,
              seen,
              "collinear",
              left,
              right,
              [Math.max(left.minimum, right.minimum), left.fixed],
            );
          }
        }
      }
    }
    return result;
  }
  
  function perpendicularIntersections(horizontal, vertical, emitNeutral) {
    const controlledFanout = [];
    const tJunction = [];
    const falseTransition = [];
    const seen = new Set();
    const routeIds = [...new Set(
      [...horizontal, ...vertical].map(({ route }) => route.id),
    )].sort();
    const routeOrdinal = new Map(routeIds.map((id, index) => [id, index]));
    const xValues = [...new Set(
      vertical.map(({ fixed }) => fixed.toFixed(4)),
    )].sort();
    const yValues = [...new Set(
      horizontal.map(({ fixed }) => fixed.toFixed(4)),
    )].sort();
    const xOrdinal = new Map(xValues.map((value, index) => [value, index]));
    const yOrdinal = new Map(yValues.map((value, index) => [value, index]));
    const pointCardinality = xValues.length * yValues.length;
    const maximumNumericKey = routeIds.length * routeIds.length *
      pointCardinality * 3;
    const useNumericKey = Number.isSafeInteger(maximumNumericKey);
    const addPerpendicularPair = (
      result,
      kind,
      kindOrdinal,
      left,
      right,
      point,
    ) => {
      const leftOrdinal = routeOrdinal.get(left.route.id);
      const rightOrdinal = routeOrdinal.get(right.route.id);
      const minimumRoute = Math.min(leftOrdinal, rightOrdinal);
      const maximumRoute = Math.max(leftOrdinal, rightOrdinal);
      const routePair = minimumRoute * routeIds.length + maximumRoute;
      const pointCode = xOrdinal.get(point[0].toFixed(4)) * yValues.length +
        yOrdinal.get(point[1].toFixed(4));
      const key = useNumericKey
        ? (routePair * pointCardinality + pointCode) * 3 + kindOrdinal
        : `${kind}\0${routePair}\0${pointCode}`;
      if (seen.has(key)) {
        task6GeometryDuplicatePairCount += 1;
        return null;
      }
      seen.add(key);
      const [leftEdgeId, rightEdgeId] = [left.route.id, right.route.id].sort();
      const row = {
        leftEdgeId,
        rightEdgeId,
        point,
        classification: kind,
      };
      if (result) result.push(row);
      return row;
    };
    const spatialIndex = createTask6PerpendicularSpatialIndex(
      vertical,
      EPSILON,
    );
    task6GeometrySpatialIndexReferences += spatialIndex.referenceCount;
    for (const h of horizontal) {
      const indexedCandidates = spatialIndex.candidates(h);
      task6GeometryPerpendicularCandidateChecks +=
        indexedCandidates.candidateChecks;
      // The digest is a literal oracle: restore the original scene-segment order
      // after the coordinate index has discarded the non-intersecting candidates.
      for (const { segment: v } of indexedCandidates.rows) {
        if (h.route.id === v.route.id) continue;
        const point = [v.fixed, h.fixed];
        const hEndpoint = endpoint(h, ...point);
        const vEndpoint = endpoint(v, ...point);
        if (hEndpoint !== vEndpoint) {
          addPerpendicularPair(tJunction, "t", 0, h, v, point);
        } else if (h.route.from === v.route.from) {
          addPerpendicularPair(falseTransition, "false", 1, h, v, point);
        } else {
          const row = addPerpendicularPair(
            null,
            "neutral",
            2,
            h,
            v,
            point,
          );
          if (row) emitNeutral(row);
        }
      }
    }
    return { controlledFanout, tJunction, falseTransition };
  }
  
  function cross(leftX, leftY, rightX, rightY) {
    return leftX * rightY - leftY * rightX;
  }
  
  function genericIntersection(left, right) {
    const p = left.start;
    const q = right.start;
    const r = [left.end[0] - p[0], left.end[1] - p[1]];
    const s = [right.end[0] - q[0], right.end[1] - q[1]];
    const denominator = cross(...r, ...s);
    const qMinusP = [q[0] - p[0], q[1] - p[1]];
    if (Math.abs(denominator) < EPSILON) {
      if (Math.abs(cross(...qMinusP, ...r)) >= EPSILON) return null;
      const axis = Math.abs(r[0]) >= Math.abs(r[1]) ? 0 : 1;
      const scale = r[axis];
      if (Math.abs(scale) < EPSILON) return null;
      const first = (q[axis] - p[axis]) / scale;
      const second = (right.end[axis] - p[axis]) / scale;
      const overlapStart = Math.max(0, Math.min(first, second));
      const overlapEnd = Math.min(1, Math.max(first, second));
      if (overlapEnd - overlapStart > EPSILON) {
        return {
          kind: "collinear",
          point: [p[0] + overlapStart * r[0], p[1] + overlapStart * r[1]],
        };
      }
      return null;
    }
    const t = cross(...qMinusP, ...s) / denominator;
    const u = cross(...qMinusP, ...r) / denominator;
    if (t < -EPSILON || t > 1 + EPSILON || u < -EPSILON || u > 1 + EPSILON) {
      return null;
    }
    return {
      kind: "point",
      point: [p[0] + t * r[0], p[1] + t * r[1]],
    };
  }
  
  function diagonalIntersections(segments, emitNeutral) {
    const controlledFanout = [];
    const tJunction = [];
    const falseTransition = [];
    const collinear = [];
    if (segments.diagonal.length === 0) {
      return { controlledFanout, tJunction, falseTransition, collinear };
    }
    const seen = new Set();
    const orthogonal = [
      ...segments.horizontal.map((segment) => ({
        ...segment,
        start: [segment.minimum, segment.fixed],
        end: [segment.maximum, segment.fixed],
        minimumX: segment.minimum,
        maximumX: segment.maximum,
        minimumY: segment.fixed,
        maximumY: segment.fixed,
      })),
      ...segments.vertical.map((segment) => ({
        ...segment,
        start: [segment.fixed, segment.minimum],
        end: [segment.fixed, segment.maximum],
        minimumX: segment.fixed,
        maximumX: segment.fixed,
        minimumY: segment.minimum,
        maximumY: segment.maximum,
      })),
    ];
    const intersectPair = (left, right) => {
      if (left.route.id === right.route.id) return;
      if (
        left.maximumX < right.minimumX - EPSILON ||
        right.maximumX < left.minimumX - EPSILON ||
        left.maximumY < right.minimumY - EPSILON ||
        right.maximumY < left.minimumY - EPSILON
      ) {
        return;
      }
      const intersection = genericIntersection(left, right);
      if (!intersection) return;
      if (intersection.kind === "collinear") {
        addPair(collinear, seen, "collinear-diagonal", left, right, intersection.point);
        return;
      }
      const leftEndpoint = endpoint(left, ...intersection.point);
      const rightEndpoint = endpoint(right, ...intersection.point);
      if (leftEndpoint !== rightEndpoint) {
        addPair(tJunction, seen, "t-diagonal", left, right, intersection.point);
      } else if (left.route.from === right.route.from) {
        addPair(
          falseTransition,
          seen,
          "false-diagonal",
          left,
          right,
          intersection.point,
        );
      } else {
        const row = addPair(
          null,
          seen,
          "neutral-diagonal",
          left,
          right,
          intersection.point,
        );
        if (row) emitNeutral(row);
      }
    };
    // In the original all-segment nested loop every orthogonal segment precedes
    // every diagonal. These two bounded loops preserve that exact tuple order
    // while avoiding all orthogonal/orthogonal pairs.
    for (const left of orthogonal) {
      for (const right of segments.diagonal) intersectPair(left, right);
    }
    for (let leftIndex = 0; leftIndex < segments.diagonal.length; leftIndex += 1) {
      for (
        let rightIndex = leftIndex + 1;
        rightIndex < segments.diagonal.length;
        rightIndex += 1
      ) {
        intersectPair(segments.diagonal[leftIndex], segments.diagonal[rightIndex]);
      }
    }
    return { controlledFanout, tJunction, falseTransition, collinear };
  }
  function sceneArrowRoutes(scene) {
    return scene.elements
      .filter(
        ({ type, isDeleted, points }) =>
          type === "arrow" && !isDeleted && Array.isArray(points) && points.length > 1,
      )
      .map((arrow) => ({
        id: arrow.id,
        from: arrow.startBinding?.elementId ?? `unbound-start:${arrow.id}`,
        to: arrow.endBinding?.elementId ?? `unbound-end:${arrow.id}`,
        absolutePoints: arrow.points.map(([x, y]) => [arrow.x + x, arrow.y + y]),
      }));
  }
  
  function sceneShapes(scene) {
    return scene.elements.filter(
      ({ id, type, isDeleted }) =>
        !isDeleted &&
        !id.startsWith("alg2_zone_") &&
        ["rectangle", "diamond", "ellipse"].includes(type),
    );
  }
  
  function hasTask6Edge(row, task6EdgeIds) {
    return (
      task6EdgeIds.has(row.leftEdgeId) || task6EdgeIds.has(row.rightEdgeId)
    );
  }
  
  function auditTask6FullSceneGeometry({ scene, inventory }) {
    const task6EdgeIds = new Set(inventory.edges.map(({ id }) => id));
    const task6ShapeIds = new Set(
      inventory.nodes
        .map(({ id }) => id)
        .filter((id) => id !== "alg2_m_result_gate"),
    );
    const routes = sceneArrowRoutes(scene);
    const shapes = sceneShapes(scene);
    const shapeOverlaps = [];
    for (let leftIndex = 0; leftIndex < shapes.length; leftIndex += 1) {
      const left = shapes[leftIndex];
      for (
        let rightIndex = leftIndex + 1;
        rightIndex < shapes.length;
        rightIndex += 1
      ) {
        const right = shapes[rightIndex];
        if (!task6ShapeIds.has(left.id) && !task6ShapeIds.has(right.id)) continue;
        if (
          left.x < right.x + right.width &&
          left.x + left.width > right.x &&
          left.y < right.y + right.height &&
          left.y + left.height > right.y
        ) {
          shapeOverlaps.push([left.id, right.id]);
        }
      }
    }
  
    const penetrations = [];
    for (const route of routes) {
      for (const shape of shapes) {
        if (shape.id === route.from || shape.id === route.to) continue;
        if (!task6EdgeIds.has(route.id) && !task6ShapeIds.has(shape.id)) continue;
        if (polylinePenetratesRectangle(route.absolutePoints, shape)) {
          penetrations.push([route.id, shape.id]);
        }
      }
    }
  
    const segments = segmentRows(routes);
    const neutralTuples = createTask6NeutralTupleAccumulator(task6EdgeIds);
    const emitNeutral = (row) => neutralTuples.emit(row);
    const collinearAmbiguities = [
      ...collinearAmbiguitiesForFullScene(segments.horizontal),
      ...collinearAmbiguitiesForFullScene(segments.vertical),
    ].filter((row) => hasTask6Edge(row, task6EdgeIds));
    const perpendicular = perpendicularIntersections(
      segments.horizontal,
      segments.vertical,
      emitNeutral,
    );
    const diagonal = diagonalIntersections(segments, emitNeutral);
    const controlledFanoutCrossings = perpendicular.controlledFanout
      .concat(diagonal.controlledFanout)
      .filter((row) => hasTask6Edge(row, task6EdgeIds));
    controlledFanoutCrossings.forEach(emitNeutral);
    const {
      neutralIntersectionCount,
      neutralIntersectionSha256,
    } = neutralTuples.finish();
    const tJunctionAmbiguities = perpendicular.tJunction
      .concat(diagonal.tJunction)
      .filter((row) => hasTask6Edge(row, task6EdgeIds));
    const falseTransitionCrossings = perpendicular.falseTransition
      .concat(diagonal.falseTransition)
      .filter((row) => hasTask6Edge(row, task6EdgeIds));
    const allCollinear = collinearAmbiguities.concat(
      diagonal.collinear.filter((row) => hasTask6Edge(row, task6EdgeIds)),
    );
    const metrics = {
      shapeOverlap: shapeOverlaps.length,
      unrelatedNodePenetration: penetrations.length,
      collinearAmbiguity: allCollinear.length,
      tJunctionAmbiguity: tJunctionAmbiguities.length,
      falseTransitionCrossing: falseTransitionCrossings.length,
      controlledFanoutSwitch: controlledFanoutCrossings.length,
      neutralCrossing: neutralIntersectionCount,
    };
    const errors = Object.entries(metrics)
      .filter(
        ([metric, count]) =>
          metric !== "neutralCrossing" &&
          metric !== "controlledFanoutSwitch" &&
          count,
      )
      .map(([metric, count]) => `${metric}:${count}`);
    return {
      metrics,
      errors,
      shapeOverlaps,
      penetrations,
      collinearAmbiguities: allCollinear,
      tJunctionAmbiguities,
      falseTransitionCrossings,
      controlledFanoutCrossings,
      neutralIntersectionCount,
      neutralIntersectionSha256,
      task6EdgeCount: task6EdgeIds.size,
      allArrowCount: routes.length,
      allShapeCount: shapes.length,
      duplicatePairCount: task6GeometryDuplicatePairCount,
      perpendicularCandidateChecks: task6GeometryPerpendicularCandidateChecks,
      spatialIndexReferences: task6GeometrySpatialIndexReferences,
    };
  }
  
  function collinearAmbiguitiesForFullScene(segments) {
    return collinearAmbiguities(segments);
  }
  

  return auditTask6FullSceneGeometry({ scene, inventory });
}

export function task6CrossArrowGeometry(scene, _graph, manifest) {
  const issues = [];
  const audit = task6FullSceneGeometryAudit(scene);
  issues.push(
    ...audit.shapeOverlaps.map(([left, right]) =>
      issue("SHAPE_OVERLAP", `${left}:${right}`),
    ),
    ...audit.penetrations.map(([arrow, node]) =>
      issue("ARROW_THROUGH_UNRELATED_NODE", `${arrow}:${node}`),
    ),
    ...audit.collinearAmbiguities.map(({ leftEdgeId, rightEdgeId }) =>
      issue(
        "TASK6_CROSS_ARROW_COLLINEAR_AMBIGUITY",
        `${leftEdgeId}:${rightEdgeId}`,
      ),
    ),
    ...audit.tJunctionAmbiguities.map(({ leftEdgeId, rightEdgeId }) =>
      issue(
        "TASK6_CROSS_ARROW_T_JUNCTION_AMBIGUITY",
        `${leftEdgeId}:${rightEdgeId}`,
      ),
    ),
    ...audit.falseTransitionCrossings.map(({ leftEdgeId, rightEdgeId }) =>
      issue("FALSE_TRANSITION_CROSSING", `${leftEdgeId}:${rightEdgeId}`),
    ),
  );

  const geometryOracle = manifest.task6Oracle?.sceneContract?.crossArrowGeometry;
  if (geometryOracle) {
    if (
      JSON.stringify(geometryOracle.tupleSchema) !==
      JSON.stringify(TASK6_SCENE_CONTRACT.neutralTupleSchema)
    ) {
      issues.push(issue("TASK6_NEUTRAL_CROSSING_SCHEMA_MISMATCH", "tupleSchema"));
    }
    if (
      audit.neutralIntersectionCount !== geometryOracle.neutralIntersectionCount
    ) {
      issues.push(
        issue(
          "TASK6_NEUTRAL_CROSSING_COUNT_MISMATCH",
          `${audit.neutralIntersectionCount}/${geometryOracle.neutralIntersectionCount}`,
        ),
      );
    }
    if (
      audit.neutralIntersectionSha256 !==
      geometryOracle.neutralIntersectionSha256
    ) {
      issues.push(
        issue(
          "TASK6_NEUTRAL_CROSSING_DIGEST_MISMATCH",
          `${audit.neutralIntersectionSha256}/${geometryOracle.neutralIntersectionSha256}`,
        ),
      );
    }
  }
  return issues;
}
