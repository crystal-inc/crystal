import { issue } from "./validate-algorithm-v0.2.core.mjs";
import { readFileSync } from "node:fs";

export const SHAPES = new Set(["rectangle", "ellipse", "diamond"]);

export function readScene(path) {
  const scene = JSON.parse(readFileSync(path, "utf8"));
  if (scene.type !== "excalidraw" || !Array.isArray(scene.elements)) {
    throw new Error(`Invalid Excalidraw scene: ${path}`);
  }
  return scene;
}

export function validateRawSceneElementIds(scene) {
  const counts = new Map();
  for (const element of scene.elements) {
    counts.set(element.id, (counts.get(element.id) ?? 0) + 1);
  }
  return [...counts.entries()]
    .filter(([, count]) => count > 1)
    .map(([id, count]) => issue("DUPLICATE_ELEMENT_ID", `${id}:${count}`));
}

export function buildGraph(scene) {
  const rawSceneIssues = validateRawSceneElementIds(scene);
  const byId = new Map(scene.elements.map((element) => [element.id, element]));
  const labels = new Map(
    scene.elements
      .filter((element) => element.type === "text" && element.containerId)
      .map((element) => [element.containerId, element.text.trim()]),
  );
  const nodes = new Map(
    scene.elements
      .filter((element) => SHAPES.has(element.type))
      .map((element) => [element.id, { ...element, label: labels.get(element.id) ?? "" }]),
  );
  const edges = scene.elements
    .filter(
      (element) =>
        element.type === "arrow" &&
        element.startBinding?.elementId &&
        element.endBinding?.elementId,
    )
    .map((element) => ({
      id: element.id,
      from: element.startBinding.elementId,
      to: element.endBinding.elementId,
      guard: labels.get(element.id) ?? "",
    }));
  const outgoing = new Map();
  const incoming = new Map();
  for (const edge of edges) {
    if (!outgoing.has(edge.from)) outgoing.set(edge.from, []);
    if (!incoming.has(edge.to)) incoming.set(edge.to, []);
    outgoing.get(edge.from).push(edge);
    incoming.get(edge.to).push(edge);
  }
  return { byId, labels, nodes, edges, outgoing, incoming, rawSceneIssues };
}

export const ASYNC_COMMAND_CONTRACT = {
  STEER: {
    entry: "alg2_cmd_steer",
    entryEvent: "event STEER",
    handler: "alg2_async_steer",
    successors: [["NORMALIZING_INTENT", "alg2_m_intent"]],
  },
  PAUSE: {
    entry: "alg2_cmd_pause",
    entryEvent: "event PAUSE",
    handler: "alg2_async_pause",
    successors: [
      ["saved stage=INTENT", "alg2_m_resumable_intent"],
      ["saved stage=A", "alg2_m_resumable_a"],
      ["saved stage=B", "alg2_m_resumable_b"],
      ["saved stage=C", "alg2_m_resumable_c"],
    ],
  },
  RESUME: {
    entry: "alg2_cmd_resume",
    entryEvent: "event RESUME",
    handler: "alg2_async_resume",
    successors: [
      ["saved stage=INTENT", "alg2_m_intent"],
      ["saved stage=A", "alg2_m_call_a"],
      ["saved stage=B", "alg2_m_call_b"],
      ["saved stage=C", "alg2_m_call_c"],
    ],
  },
  CANCEL: {
    entry: "alg2_cmd_cancel",
    entryEvent: "event CANCEL",
    handler: "alg2_async_cancel",
    successors: [
      ["BEFORE_COMMIT_PERMIT", "alg2_async_cancel_before"],
      ["PERMIT_ACQUIRED_PERSISTENCE_UNRESOLVED", "alg2_async_cancel_during"],
      ["AFTER_PERSISTED", "alg2_async_cancel_after"],
    ],
  },
  RECONNECT: {
    entry: "alg2_cmd_reconnect",
    entryEvent: "event RECONNECT",
    handler: "alg2_async_reconnect",
    successors: [
      ["saved stage=INTENT", "alg2_m_resumable_intent"],
      ["saved stage=A", "alg2_m_resumable_a"],
      ["saved stage=B", "alg2_m_resumable_b"],
      ["saved stage=C", "alg2_m_resumable_c"],
    ],
  },
  TAKE_OVER: {
    entry: "alg2_cmd_take_over",
    entryEvent: "event TAKE_OVER",
    handler: "alg2_async_take_over",
    successors: [
      ["saved stage=INTENT", "alg2_m_resumable_intent"],
      ["saved stage=A", "alg2_m_resumable_a"],
      ["saved stage=B", "alg2_m_resumable_b"],
      ["saved stage=C", "alg2_m_resumable_c"],
    ],
  },
  CANONICAL_DEPENDENCY_CHANGED: {
    entry: "alg2_cmd_dependency_changed",
    entryEvent: "event CANONICAL_DEPENDENCY_CHANGED",
    handler: "alg2_async_dependency_changed",
    successors: [
      ["affected stage=INTENT", "alg2_m_intent"],
      ["affected stage=A", "alg2_m_call_a"],
      ["affected stage=B", "alg2_m_call_b"],
      ["affected stage=C", "alg2_m_call_c"],
    ],
  },
};

export function successorSet(successors) {
  return new Set(
    successors.map((successor) => {
      const [guard, target] = Array.isArray(successor)
        ? successor
        : [successor.guard, successor.target];
      return `${guard}\u0000${target}`;
    }),
  );
}

export function sameSet(left, right) {
  return left.size === right.size && [...left].every((value) => right.has(value));
}

export function validateIds(graph, manifest) {
  const required = new Set([
    ...manifest.entries,
    ...manifest.passiveDeadEnds,
    manifest.terminalOwner,
    ...manifest.canonicalMutationNodes,
    ...manifest.decisions.map((decision) => decision.id),
  ]);
  return [
    ...(graph.rawSceneIssues ?? []),
    ...[...required]
    .filter((id) => !graph.nodes.has(id))
    .map((id) => issue("MISSING_NODE", id)),
  ];
}

export function validateDecisionGuards(graph, manifest) {
  const issues = [];
  for (const decision of manifest.decisions) {
    const actual = new Set(
      (graph.outgoing.get(decision.id) ?? []).map((edge) => edge.guard.trim()),
    );
    for (const guard of decision.guards) {
      if (!actual.has(guard)) {
        issues.push(issue("MISSING_DECISION_GUARD", `${decision.id}:${guard}`));
      }
    }
    for (const guard of actual) {
      if (!guard) issues.push(issue("UNLABELLED_DECISION_EDGE", decision.id));
      else if (!decision.guards.includes(guard)) {
        issues.push(issue("UNDECLARED_DECISION_GUARD", `${decision.id}:${guard}`));
      }
    }
  }
  return issues;
}

export function validateAsyncRouter(graph, manifest) {
  const router = manifest.asyncRouter;
  if (!router) return [issue("ASYNC_ROUTER_MANIFEST_MISSING", "asyncRouter")];

  const issues = [];
  const entries = new Set(router.entries);
  const branches = router.branches ?? [];
  const branchesByCommand = new Map(
    branches.map((branch) => [branch.command, branch]),
  );

  if (router.id !== "alg2_async_router") {
    issues.push(issue("ASYNC_ROUTER_ID_MISMATCH", router.id));
  }

  const expectedEntries = new Set(
    Object.values(ASYNC_COMMAND_CONTRACT).map((contract) => contract.entry),
  );
  if (!sameSet(entries, expectedEntries)) {
    issues.push(
      issue(
        "ASYNC_ENTRY_SET_MISMATCH",
        `${[...entries].sort().join(",")}/${[...expectedEntries].sort().join(",")}`,
      ),
    );
  }

  for (const [command, contract] of Object.entries(ASYNC_COMMAND_CONTRACT)) {
    const matches = branches.filter((branch) => branch.command === command);
    if (matches.length !== 1) {
      issues.push(issue("ASYNC_COMMAND_COUNT_MISMATCH", `${command}:${matches.length}/1`));
      continue;
    }
    const branch = matches[0];
    for (const field of ["entry", "entryEvent", "handler"]) {
      if (branch[field] !== contract[field]) {
        issues.push(
          issue(
            "ASYNC_COMMAND_MAPPING_MISMATCH",
            `${command}:${field}:${branch[field]}/${contract[field]}`,
          ),
        );
      }
    }
    const declaredSuccessors = successorSet(branch.successors ?? []);
    const semanticSuccessors = successorSet(contract.successors);
    if (!sameSet(declaredSuccessors, semanticSuccessors)) {
      issues.push(issue("ASYNC_STAGE_SEMANTICS_MISMATCH", command));
    }
  }

  for (const branch of branches) {
    if (!ASYNC_COMMAND_CONTRACT[branch.command]) {
      issues.push(issue("ASYNC_COMMAND_UNDECLARED", branch.command));
    }
  }

  for (const edge of graph.edges) {
    if (entries.has(edge.from) && entries.has(edge.to)) {
      issues.push(issue("ASYNC_ENTRY_CHAIN", `${edge.from}->${edge.to}`));
    }
  }

  for (const branch of branches) {
    if (!entries.has(branch.entry)) {
      issues.push(issue("ASYNC_ENTRY_UNDECLARED", `${branch.command}:${branch.entry}`));
      continue;
    }

    const entryEdges = graph.outgoing.get(branch.entry) ?? [];
    if (entryEdges.length !== 1) {
      issues.push(
        issue("ASYNC_ENTRY_EDGE_COUNT", `${branch.entry}:${entryEdges.length}/1`),
      );
    }
    const entryEdge = entryEdges.find((edge) => edge.to === router.id);
    if (!entryEdge) {
      issues.push(
        issue("ASYNC_ENTRY_TARGET_MISMATCH", `${branch.entry}->${router.id}`),
      );
    } else if (entryEdge.guard !== branch.entryEvent) {
      issues.push(
        issue(
          "ASYNC_ENTRY_EVENT_MISMATCH",
          `${branch.entry}:${entryEdge.guard}/${branch.entryEvent}`,
        ),
      );
    }

    const routed = (graph.outgoing.get(router.id) ?? []).filter(
      (edge) => edge.guard === branch.command,
    );
    if (routed.length !== 1 || routed[0].to !== branch.handler) {
      issues.push(
        issue(
          "ASYNC_ROUTER_HANDLER_MISMATCH",
          `${branch.command}:${routed.map((edge) => edge.to).join(",")}/${branch.handler}`,
        ),
      );
    }

    for (const field of ["legalSourceStates", "epochFenceEffect", "durableEvent"]) {
      if (!branch[field]?.trim()) {
        issues.push(issue("ASYNC_BRANCH_METADATA_MISSING", `${branch.command}:${field}`));
      }
    }

    const expected = successorSet(branch.successors ?? []);
    const actual = new Set(
      (graph.outgoing.get(branch.handler) ?? []).map(
        (edge) => `${edge.guard}\u0000${edge.to}`,
      ),
    );
    for (const successor of expected) {
      if (!actual.has(successor)) {
        issues.push(
          issue(
            "ASYNC_SUCCESSOR_MISMATCH",
            `${branch.command}:missing:${successor.replace("\u0000", "->")}`,
          ),
        );
      }
    }
    for (const successor of actual) {
      if (!expected.has(successor)) {
        issues.push(
          issue(
            "ASYNC_SUCCESSOR_MISMATCH",
            `${branch.command}:undeclared:${successor.replace("\u0000", "->")}`,
          ),
        );
      }
    }
  }

  for (const edge of graph.outgoing.get(router.id) ?? []) {
    const branch = branchesByCommand.get(edge.guard);
    if (!branch || branch.handler !== edge.to) {
      issues.push(
        issue("ASYNC_ROUTER_HANDLER_MISMATCH", `${edge.guard}:${edge.to}`),
      );
    }
  }

  for (const entry of entries) {
    for (const edge of graph.incoming.get(entry) ?? []) {
      if (entry === "alg2_cmd_cancel" && edge.from === "alg2_b_intake_gate" && edge.guard === "CANCELLED") continue;
      issues.push(issue("ASYNC_ENTRY_NOT_INDEPENDENT", `${edge.from}->${entry}`));
    }
  }

  return issues;
}

export function validateArrowLabels(graph) {
  return graph.edges
    .filter((edge) => !edge.guard.trim())
    .map((edge) => issue("UNLABELLED_ARROW", edge.id));
}

export function validateReachability(graph, manifest) {
  const roots = [
    ...manifest.entries,
    ...(manifest.task6Oracle?.contracts?.TASK6_EXTERNAL_RECOVERY_PRODUCER_ROOT_IDS ?? []),
  ];
  const seen = new Set(roots);
  const queue = [...roots];
  while (queue.length) {
    for (const edge of graph.outgoing.get(queue.shift()) ?? []) {
      if (!seen.has(edge.to)) {
        seen.add(edge.to);
        queue.push(edge.to);
      }
    }
  }
  return [...graph.nodes.keys()]
    .filter((id) => id.startsWith("alg2_") && !seen.has(id) && !manifest.passiveDeadEnds.includes(id))
    .map((id) => issue("UNREACHABLE_NODE", id));
}

export function validateDeadEnds(graph, manifest) {
  const allowed = new Set([
    ...manifest.passiveDeadEnds,
    manifest.terminalOwner,
    ...(manifest.task6Oracle?.contracts?.TASK6_EXACT_SINK_IDS ?? []),
    ...(manifest.task6Oracle?.contracts?.TASK6_EXTERNAL_TERMINAL_TARGET_IDS ?? []),
  ]);
  return [...graph.nodes.keys()]
    .filter(
      (id) =>
        id.startsWith("alg2_") &&
        (graph.outgoing.get(id) ?? []).length === 0 &&
        !allowed.has(id),
    )
    .map((id) => issue("ILLEGAL_DEAD_END", id));
}

export function validateUniqueCommitOwner(graph, manifest) {
  const actual = [...graph.nodes.keys()].filter((id) =>
    id.includes("cm100"),
  );
  return JSON.stringify(actual.sort()) ===
    JSON.stringify([...manifest.canonicalMutationNodes].sort())
    ? []
    : [issue("CANONICAL_MUTATION_OWNER_MISMATCH", actual.join(","))];
}

export function validateJoins(graph, manifest) {
  return Object.entries(manifest.requiredJoins).flatMap(([id, required]) => {
    const actual = (graph.incoming.get(id) ?? []).length;
    return actual >= required
      ? []
      : [issue("JOIN_INPUTS_MISSING", `${id}:${actual}/${required}`)];
  });
}

export function validateLoops(graph, manifest) {
  return manifest.loops.flatMap((loop) => {
    const outgoing = graph.outgoing.get(loop.from) ?? [];
    const backEdge = outgoing.find(
      (edge) => edge.to === loop.to && edge.guard === loop.budgetLabel,
    );
    const exhaustionIssues = Array.isArray(loop.exhaustedPairs)
      ? JSON.stringify(
          outgoing
            .filter(
              (edge) =>
                !(edge.to === loop.to && edge.guard === loop.budgetLabel),
            )
            .map(({ guard, to }) => [guard, to]),
        ) === JSON.stringify(loop.exhaustedPairs)
        ? []
        : [issue("LOOP_EXHAUSTED_PAIRS_MISMATCH", loop.id)]
      : outgoing.some((edge) => edge.to === loop.exhaustedTarget)
        ? []
        : [issue("LOOP_EXHAUSTED_EXIT_MISSING", `${loop.from}:${loop.exhaustedTarget}`)];
    return [
      ...(backEdge ? [] : [issue("LOOP_BACK_EDGE_MISSING", `${loop.from}:${loop.to}`)]),
      ...exhaustionIssues,
    ];
  });
}

export function validateBindings(scene) {
  const ids = new Set(scene.elements.map((element) => element.id));
  const issues = [];
  for (const element of scene.elements) {
    for (const target of [
      element.containerId,
      element.startBinding?.elementId,
      element.endBinding?.elementId,
    ]) {
      if (target && !ids.has(target)) {
        issues.push(issue("DANGLING_BINDING", `${element.id}:${target}`));
      }
    }
  }
  return issues;
}

export function validateShapeOverlaps(scene) {
  const shapes = scene.elements.filter(
    (element) => SHAPES.has(element.type) && !element.id.startsWith("alg2_zone_"),
  );
  const issues = [];
  for (let left = 0; left < shapes.length; left += 1) {
    for (let right = left + 1; right < shapes.length; right += 1) {
      const a = shapes[left];
      const b = shapes[right];
      const overlapX = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
      const overlapY = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
      if (overlapX > 2 && overlapY > 2) {
        issues.push(issue("SHAPE_OVERLAP", `${a.id}:${b.id}`));
      }
    }
  }
  return issues;
}

export function segmentCrossesRectangleInterior(a, b, rectangle) {
  const margin = 2;
  const minX = rectangle.x + margin;
  const maxX = rectangle.x + rectangle.width - margin;
  const minY = rectangle.y + margin;
  const maxY = rectangle.y + rectangle.height - margin;
  if (minX >= maxX || minY >= maxY) return false;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  let enter = 0;
  let exit = 1;
  for (const [p, q] of [
    [-dx, a.x - minX], [dx, maxX - a.x],
    [-dy, a.y - minY], [dy, maxY - a.y],
  ]) {
    if (Math.abs(p) <= NUMERIC_EPSILON) {
      if (q < 0) return false;
      continue;
    }
    const ratio = q / p;
    if (p < 0) enter = Math.max(enter, ratio);
    else exit = Math.min(exit, ratio);
    if (enter > exit) return false;
  }
  return exit - enter > NUMERIC_EPSILON && exit > NUMERIC_EPSILON && enter < 1 - NUMERIC_EPSILON;
}

export function analyzeArrowThroughNodes(scene) {
  const shapes = scene.elements.filter(
    (element) => SHAPES.has(element.type) && !element.id.startsWith("alg2_zone_"),
  );
  const arrows = scene.elements.filter(
    (element) => element.type === "arrow" && !element.elbowed,
  );
  const findings = [];
  for (const arrow of arrows) {
    const points = arrowPoints(arrow);
    for (const shape of shapes) {
      if (
        shape.id === arrow.startBinding?.elementId ||
        shape.id === arrow.endBinding?.elementId ||
        !(
          arrow.id.startsWith("alg2_e_b_") ||
          shape.id.startsWith("alg2_b_") ||
          arrow.id.startsWith("alg2_e_c_") ||
          shape.id.startsWith("alg2_c_") ||
          /^(?:alg2_e_(?:mm|rb|brf|brr)_|alg2_e_m_(?:mm|rb|brf|brr|task6)_)/.test(arrow.id) ||
          /^alg2_(mm|rb|brf|brr|m_task6|m_(mm|rb|brf|brr))_/.test(shape.id)
        )
      ) continue;
      if (points.some((point, index) => index > 0 && segmentCrossesRectangleInterior(points[index - 1], point, shape))) {
        findings.push({ arrow: arrow.id, node: shape.id });
      }
    }
  }
  return findings;
}

export function validateArrowThroughNodes(scene) {
  return analyzeArrowThroughNodes(scene).map(({ arrow, node }) =>
    issue("ARROW_THROUGH_UNRELATED_NODE", `${arrow}:${node}`),
  );
}

export function geometryArrowScope(scene, predicate) {
  return {
    ...scene,
    elements: scene.elements.filter(
      (element) => element.type !== "arrow" || predicate(element.id),
    ),
  };
}

export const NUMERIC_EPSILON = 1e-7;

export function arrowPoints(arrow) {
  return (arrow.points ?? []).map(([x, y]) => ({
    x: arrow.x + x,
    y: arrow.y + y,
  }));
}

export function cross(a, b) {
  return a.x * b.y - a.y * b.x;
}

export function subtract(a, b) {
  return { x: a.x - b.x, y: a.y - b.y };
}

export function dot(a, b) {
  return a.x * b.x + a.y * b.y;
}

export function segmentIntersections(a, b, c, d, enhanced) {
  const r = subtract(b, a);
  const s = subtract(d, c);
  const rLengthSquared = r.x ** 2 + r.y ** 2;
  const sLengthSquared = s.x ** 2 + s.y ** 2;
  if (
    rLengthSquared <= NUMERIC_EPSILON ||
    sLengthSquared <= NUMERIC_EPSILON
  ) return [];
  const denominator = cross(r, s);
  const cma = subtract(c, a);

  if (Math.abs(denominator) > NUMERIC_EPSILON) {
    const t = cross(cma, s) / denominator;
    const u = cross(cma, r) / denominator;
    const outside = enhanced
      ? t < -NUMERIC_EPSILON ||
        t > 1 + NUMERIC_EPSILON ||
        u < -NUMERIC_EPSILON ||
        u > 1 + NUMERIC_EPSILON
      : t <= NUMERIC_EPSILON ||
        t >= 1 - NUMERIC_EPSILON ||
        u <= NUMERIC_EPSILON ||
        u >= 1 - NUMERIC_EPSILON;
    if (outside) {
      return [];
    }
    return [{
      kind: "point",
      point: { x: a.x + t * r.x, y: a.y + t * r.y },
      leftRange: [Math.max(0, Math.min(1, t)), Math.max(0, Math.min(1, t))],
      rightRange: [Math.max(0, Math.min(1, u)), Math.max(0, Math.min(1, u))],
    }];
  }

  if (!enhanced) return [];
  if (Math.abs(cross(cma, r)) > NUMERIC_EPSILON) return [];
  const cOnR = dot(cma, r) / rLengthSquared;
  const dOnR = dot(subtract(d, a), r) / rLengthSquared;
  const leftStart = Math.max(0, Math.min(cOnR, dOnR));
  const leftEnd = Math.min(1, Math.max(cOnR, dOnR));
  if (leftEnd < leftStart - NUMERIC_EPSILON) return [];

  const start = {
    x: a.x + leftStart * r.x,
    y: a.y + leftStart * r.y,
  };
  const end = {
    x: a.x + leftEnd * r.x,
    y: a.y + leftEnd * r.y,
  };
  const overlapLength = Math.hypot(end.x - start.x, end.y - start.y);
  const startOnS = dot(subtract(start, c), s) / sLengthSquared;
  const endOnS = dot(subtract(end, c), s) / sLengthSquared;
  if (overlapLength <= NUMERIC_EPSILON) {
    return [{
      kind: "point",
      point: start,
      leftRange: [leftStart, leftStart],
      rightRange: [startOnS, startOnS],
    }];
  }
  return [{
    kind: "overlap",
    start,
    end,
    length: overlapLength,
    leftRange: [leftStart, leftEnd],
    rightRange: [Math.min(startOnS, endOnS), Math.max(startOnS, endOnS)],
  }];
}

export function routeMetrics(points) {
  const segmentStarts = [];
  const segmentLengths = [];
  let total = 0;
  for (let index = 0; index < points.length - 1; index += 1) {
    segmentStarts.push(total);
    const length = Math.hypot(
      points[index + 1].x - points[index].x,
      points[index + 1].y - points[index].y,
    );
    segmentLengths.push(length);
    total += length;
  }
  return { segmentStarts, segmentLengths, total };
}

export function commonPrefixLength(leftPoints, rightPoints) {
  if (
    !leftPoints.length ||
    !rightPoints.length ||
    Math.hypot(
      leftPoints[0].x - rightPoints[0].x,
      leftPoints[0].y - rightPoints[0].y,
    ) > NUMERIC_EPSILON
  ) return 0;

  let leftIndex = 0;
  let rightIndex = 0;
  let leftPosition = { ...leftPoints[0] };
  let rightPosition = { ...rightPoints[0] };
  let shared = 0;

  while (
    leftIndex < leftPoints.length - 1 &&
    rightIndex < rightPoints.length - 1
  ) {
    const leftVector = subtract(leftPoints[leftIndex + 1], leftPosition);
    const rightVector = subtract(rightPoints[rightIndex + 1], rightPosition);
    const leftLength = Math.hypot(leftVector.x, leftVector.y);
    const rightLength = Math.hypot(rightVector.x, rightVector.y);
    if (leftLength <= NUMERIC_EPSILON) {
      leftIndex += 1;
      leftPosition = { ...leftPoints[leftIndex] };
      continue;
    }
    if (rightLength <= NUMERIC_EPSILON) {
      rightIndex += 1;
      rightPosition = { ...rightPoints[rightIndex] };
      continue;
    }
    const leftDirection = {
      x: leftVector.x / leftLength,
      y: leftVector.y / leftLength,
    };
    const rightDirection = {
      x: rightVector.x / rightLength,
      y: rightVector.y / rightLength,
    };
    if (
      Math.abs(cross(leftDirection, rightDirection)) > NUMERIC_EPSILON ||
      dot(leftDirection, rightDirection) < 1 - NUMERIC_EPSILON
    ) break;

    const step = Math.min(leftLength, rightLength);
    shared += step;
    leftPosition = {
      x: leftPosition.x + leftDirection.x * step,
      y: leftPosition.y + leftDirection.y * step,
    };
    rightPosition = {
      x: rightPosition.x + rightDirection.x * step,
      y: rightPosition.y + rightDirection.y * step,
    };
    if (leftLength - step <= NUMERIC_EPSILON) {
      leftIndex += 1;
      leftPosition = { ...leftPoints[leftIndex] };
    }
    if (rightLength - step <= NUMERIC_EPSILON) {
      rightIndex += 1;
      rightPosition = { ...rightPoints[rightIndex] };
    }
  }
  return shared;
}

export function intersectionDistances(intersection, segmentIndex, metrics, side) {
  const [start, end] = intersection[`${side}Range`];
  const segmentStart = metrics.segmentStarts[segmentIndex];
  const segmentLength = metrics.segmentLengths[segmentIndex];
  return [
    segmentStart + start * segmentLength,
    segmentStart + end * segmentLength,
  ].sort((a, b) => a - b);
}

export function intersectionInsideSharedArrowEndpoint(
  intersection,
  left,
  right,
  leftPoints,
  rightPoints,
) {
  if (intersection.kind !== "point") return false;
  const candidates = [];
  if (
    left.startBinding?.elementId &&
    left.startBinding.elementId === right.startBinding?.elementId
  ) candidates.push([leftPoints[0], rightPoints[0]]);
  if (
    left.endBinding?.elementId &&
    left.endBinding.elementId === right.endBinding?.elementId
  ) candidates.push([leftPoints.at(-1), rightPoints.at(-1)]);
  return candidates.some(([leftEndpoint, rightEndpoint]) =>
    Math.hypot(
      leftEndpoint.x - rightEndpoint.x,
      leftEndpoint.y - rightEndpoint.y,
    ) <= NUMERIC_EPSILON &&
    Math.hypot(
      intersection.point.x - leftEndpoint.x,
      intersection.point.y - leftEndpoint.y,
    ) <= NUMERIC_EPSILON,
  );
}

export function isIgnorableSharedRouteIntersection({
  intersection,
  left,
  right,
  leftDistances,
  rightDistances,
  sharedStartLength,
  leftPoints,
  rightPoints,
}) {
  if (
    intersectionInsideSharedArrowEndpoint(
      intersection,
      left,
      right,
      leftPoints,
      rightPoints,
    )
  ) return true;

  if (
    sharedStartLength > 0 &&
    leftDistances[1] <= sharedStartLength + NUMERIC_EPSILON &&
    rightDistances[1] <= sharedStartLength + NUMERIC_EPSILON
  ) return true;

  return false;
}

/**
 * Returns each pair of arrows whose polylines intersect. Every pair involving
 * an A edge (and every synthetic non-alg2 pair) uses inclusive bend-point and
 * positive-length collinear-overlap detection, regardless of bindings. A
 * shared source suppresses only a numerically identical endpoint and its exact
 * common prefix before first divergence. A numerically identical single target
 * endpoint is also harmless; no node halo, suffix, re-cross, or re-merge is.
 */
export function analyzeArrowCrossings(
  scene,
  _options = {},
) {
  const arrows = scene.elements.filter(
    (element) =>
      element.type === "arrow" &&
      !element.elbowed &&
      (element.points?.length ?? 0) >= 2,
  );
  const crossings = [];

  for (let leftIndex = 0; leftIndex < arrows.length; leftIndex += 1) {
    for (let rightIndex = leftIndex + 1; rightIndex < arrows.length; rightIndex += 1) {
      const left = arrows[leftIndex];
      const right = arrows[rightIndex];
      const leftPoints = arrowPoints(left);
      const rightPoints = arrowPoints(right);
      const leftMetrics = routeMetrics(leftPoints);
      const rightMetrics = routeMetrics(rightPoints);
      const task3Scoped =
        left.id.startsWith("alg2_e_a_") ||
        right.id.startsWith("alg2_e_a_") ||
        left.id.startsWith("alg2_e_b_") ||
        right.id.startsWith("alg2_e_b_") ||
        left.id.startsWith("alg2_e_c_") ||
        right.id.startsWith("alg2_e_c_") ||
        /^alg2_e_(mm|rb|brf|brr)_/.test(left.id) ||
        /^alg2_e_(mm|rb|brf|brr)_/.test(right.id) ||
        (!left.id.startsWith("alg2_") && !right.id.startsWith("alg2_"));
      const enhanced = task3Scoped;
      const sharedStartLength =
        left.startBinding?.elementId &&
        left.startBinding.elementId === right.startBinding?.elementId
          ? commonPrefixLength(leftPoints, rightPoints)
          : 0;
      const intersections = [];
      for (let l = 0; l < leftPoints.length - 1; l += 1) {
        for (let r = 0; r < rightPoints.length - 1; r += 1) {
          for (const intersection of segmentIntersections(
            leftPoints[l],
            leftPoints[l + 1],
            rightPoints[r],
            rightPoints[r + 1],
            enhanced,
          )) {
            const leftDistances = intersectionDistances(
              intersection,
              l,
              leftMetrics,
              "left",
            );
            const rightDistances = intersectionDistances(
              intersection,
              r,
              rightMetrics,
              "right",
            );
            if (
              !isIgnorableSharedRouteIntersection({
                intersection,
                left,
                right,
                leftDistances,
                rightDistances,
                sharedStartLength,
                leftPoints,
                rightPoints,
              }) &&
              !intersections.some(
                (existing) =>
                  existing.kind === intersection.kind &&
                  Math.hypot(
                    existing.x - (intersection.point?.x ?? intersection.start.x),
                    existing.y - (intersection.point?.y ?? intersection.start.y),
                  ) < 0.01,
              )
            ) {
              intersections.push(
                intersection.kind === "point"
                  ? { kind: "point", ...intersection.point }
                  : {
                      kind: "overlap",
                      x: intersection.start.x,
                      y: intersection.start.y,
                      start: intersection.start,
                      end: intersection.end,
                      length: intersection.length,
                    },
              );
            }
          }
        }
      }
      if (intersections.length) {
        crossings.push({ left: left.id, right: right.id, intersections });
      }
    }
  }
  return crossings;
}

export const TASK3_CROSS_ROUTER_FALSE_TRANSITIONS = Object.freeze([
  Object.freeze(["alg2_e_a_d31_declared", "alg2_e_a_formal_observational"]),
  Object.freeze(["alg2_e_a_d45_block", "alg2_e_a_outcome_abstain_result"]),
  ...["alg2_e_a_affected_acquisition", "alg2_e_a_affected_packing"].flatMap(
    (affected) =>
      [
        "alg2_e_a_affected_indeterminate_await",
        "alg2_e_a_affected_indeterminate_abstain",
        "alg2_e_a_affected_indeterminate_block",
      ].map((outcome) => Object.freeze([affected, outcome])),
  ),
]);

export function canonicalPair(left, right) {
  return left < right ? `${left}\u0000${right}` : `${right}\u0000${left}`;
}

export const TASK3_FALSE_TRANSITION_PAIRS = new Set(
  TASK3_CROSS_ROUTER_FALSE_TRANSITIONS.map(([left, right]) =>
    canonicalPair(left, right),
  ),
);

export function isFalseTransitionCrossingPair(left, right, edgeById) {
  const leftEdge = edgeById.get(left);
  const rightEdge = edgeById.get(right);
  const sameExclusiveRouter =
    leftEdge &&
    rightEdge &&
    leftEdge.from === rightEdge.from &&
    leftEdge.guard !== rightEdge.guard &&
    (leftEdge.from.startsWith("alg2_a_") ||
      leftEdge.from.startsWith("alg2_b_") ||
      leftEdge.from.startsWith("alg2_c_") ||
      /^alg2_(mm|rb|brf|brr)_/.test(leftEdge.from) ||
      !leftEdge.from.startsWith("alg2_"));
  return sameExclusiveRouter ||
    TASK3_FALSE_TRANSITION_PAIRS.has(canonicalPair(left, right));
}

export function validateMutuallyExclusiveArrowCrossings(scene, graph) {
  const edgeById = new Map(graph.edges.map((edge) => [edge.id, edge]));
  return analyzeArrowCrossings(scene).flatMap(({ left, right, intersections }) => {
    // analyzeArrowCrossings already removed only the legal source prefix. Any
    // remaining point or positive-length overlap is a false transition merge.
    return intersections.length > 0 && isFalseTransitionCrossingPair(left, right, edgeById)
      ? [issue("FALSE_TRANSITION_CROSSING", `${left}:${right}`)]
      : [];
  });
}

export function isReachableWithout(graph, start, target, removed) {
  if (start === removed || target === removed) return false;
  const seen = new Set([start]);
  const queue = [start];
  while (queue.length) {
    const current = queue.shift();
    for (const edge of graph.outgoing.get(current) ?? []) {
      if (edge.to === removed || seen.has(edge.to)) continue;
      if (edge.to === target) return true;
      seen.add(edge.to);
      queue.push(edge.to);
    }
  }
  return false;
}

export function isCReachableWithout(graph, start, target, removed) {
  if (start === removed || target === removed) return false;
  const seen = new Set([start]);
  const queue = [start];
  while (queue.length) {
    const current = queue.shift();
    for (const edge of graph.outgoing.get(current) ?? []) {
      if (!edge.to.startsWith("alg2_c_") || edge.to === removed || seen.has(edge.to)) continue;
      if (edge.to === target) return true;
      seen.add(edge.to);
      queue.push(edge.to);
    }
  }
  return false;
}

export function isReachable(graph, start, target) {
  if (start === target) return true;
  const seen = new Set([start]);
  const queue = [start];
  while (queue.length) {
    const current = queue.shift();
    for (const edge of graph.outgoing.get(current) ?? []) {
      if (edge.to === target) return true;
      if (!seen.has(edge.to)) {
        seen.add(edge.to);
        queue.push(edge.to);
      }
    }
  }
  return false;
}

export function isReachableAvoidingEdges(graph, start, target, blockedEdgeIds) {
  if (start === target) return true;
  const seen = new Set([start]);
  const queue = [start];
  while (queue.length) {
    const current = queue.shift();
    for (const edge of graph.outgoing.get(current) ?? []) {
      if (blockedEdgeIds.has(edge.id)) continue;
      if (edge.to === target) return true;
      if (!seen.has(edge.to)) {
        seen.add(edge.to);
        queue.push(edge.to);
      }
    }
  }
  return false;
}

export function isReachableWithinModule(graph, start, target, blockedEdgeIds, prefix = "alg2_a_") {
  if (start === target) return true;
  const seen = new Set([start]);
  const queue = [start];
  while (queue.length) {
    const current = queue.shift();
    for (const edge of graph.outgoing.get(current) ?? []) {
      if (blockedEdgeIds.has(edge.id) || !edge.to.startsWith(prefix)) continue;
      if (edge.to === target) return true;
      if (!seen.has(edge.to)) {
        seen.add(edge.to);
        queue.push(edge.to);
      }
    }
  }
  return false;
}

export const TASK3_CONTRACT = Object.freeze({
  entry: "alg2_a_n00",
  callSite: "alg2_m_call_a",
  contextGate: "alg2_m_context_gate",
  callLabel: "dispatch ContextRequest",
  retrieval: Object.freeze({
    dispatch: "alg2_a_n07",
    join: "alg2_a_retrieval_join",
    terminalLabel: "terminal VALUE | GAP | ERROR | REDACTED",
    branches: Object.freeze([
      ["alg2_a_n08", "formal DS + governance"],
      ["alg2_a_n09", "live artifact graph + geometry"],
      ["alg2_a_n10", "tokens + components + assets"],
      ["alg2_a_n11", "history + versions + mappings"],
      ["alg2_a_n12", "observed occurrences"],
      ["alg2_a_n13", "creative refs + preferences"],
    ]),
  }),
  decisions: Object.freeze({
    alg2_m_context_gate: Object.freeze([
      "READY",
      "READY_WITH_GAPS",
      "AWAITING_CONTEXT_INPUT",
      "ABSTAINED",
      "BLOCKED",
    ]),
    alg2_a_input_policy_gate: Object.freeze([
      "ALLOWED",
      "PARTIAL_REDACTION",
      "AWAITING_GRANT",
      "DENIED_PRIVACY",
      "DENIED_LICENCE",
      "DENIED_PURPOSE",
      "ERROR",
    ]),
    alg2_a_input_policy_error: Object.freeze([
      "RETRYABLE",
      "AWAITING_CONTEXT_INPUT",
      "ABSTAINED",
      "BLOCKED",
    ]),
    alg2_a_d05: Object.freeze(["RESOLVED", "AMBIGUOUS", "STALE", "FORBIDDEN"]),
    alg2_a_retrieval_batch_gate: Object.freeze(["ALL_VALUE", "ISSUES_PRESENT"]),
    alg2_a_retrieval_issue_map: Object.freeze([
      "EQUIVALENT_LOCAL_TYPED_EXTRACTION",
      "RETRYABLE",
      "NONRETRYABLE",
      "POLICY_OR_SECURITY",
    ]),
    alg2_a_retrieval_policy_outcome: Object.freeze([
      "AWAITING_CONTEXT_INPUT",
      "ABSTAINED",
      "BLOCKED",
    ]),
    alg2_a_authority_gate: Object.freeze([
      "AUTHORITATIVE",
      "OBSERVATIONAL",
      "CONFLICTING",
      "UNDEFINED",
      "STALE",
    ]),
    alg2_a_undefined_requirement_gate: Object.freeze([
      "NORMATIVE_REQUIRED",
      "NON_NORMATIVE",
    ]),
    alg2_a_undefined_normative_outcome: Object.freeze([
      "AWAITING_CONTEXT_INPUT",
      "ABSTAINED",
      "BLOCKED",
    ]),
    alg2_a_d16: Object.freeze(["CONFLICT", "NO_CONFLICT"]),
    alg2_a_d19: Object.freeze(["CRITICAL_GAP", "COVERED"]),
    alg2_a_gap_recovery: Object.freeze([
      "NARROW_SCOPE",
      "ALTERNATE_AUTHORIZED_SOURCE",
      "TYPED_USER_INPUT",
      "RETRIEVE_AGAIN",
      "EXHAUSTED",
    ]),
    alg2_a_exhaustion_gate: Object.freeze([
      "AWAITING_CONTEXT_INPUT",
      "ABSTAINED",
      "BLOCKED",
    ]),
    alg2_a_d22: Object.freeze(["ENABLED", "IRRELEVANT", "FORBIDDEN"]),
    alg2_a_formalization_authority_gate: Object.freeze([
      "AUTHORITATIVE_CURRENT_APPLICABLE",
      "OBSERVATIONAL",
      "CONFLICTING",
      "STALE",
      "UNDEFINED",
    ]),
    alg2_a_d31: Object.freeze(["DECLARED", "NOT_DECLARED"]),
    alg2_a_d33: Object.freeze(["SAFE_CANDIDATE", "UNSAFE_OR_UNCALIBRATED"]),
    alg2_a_similarity_gate: Object.freeze([
      "LOW_RISK",
      "NARROW_SCOPE",
      "TRANSFORM",
      "REMOVE_REFERENCE",
      "REQUEST_REVIEW",
      "ABSTAIN",
    ]),
    alg2_a_ds_available: Object.freeze([
      "TRUSTWORTHY_DS",
      "LATENT_ONLY",
      "NO_EXISTING_DS",
    ]),
    alg2_a_d39: Object.freeze(["FITS", "OPTIONAL_OVERFLOW", "MANDATORY_OVERFLOW"]),
    alg2_a_budget_recovery: Object.freeze([
      "NARROW_DEPENDENCY_CLOSED",
      "ALTERNATE_AUTHORIZED_ROUTE",
      "AWAITING_CONTEXT_INPUT",
      "ABSTAINED",
      "BLOCKED",
    ]),
    alg2_a_d43: Object.freeze(["CHANGED", "STABLE", "UNVERSIONABLE"]),
    alg2_a_affected_stage_gate: Object.freeze([
      "AFFECTED_ACQUISITION",
      "AFFECTED_PACKING",
      "INDETERMINATE",
    ]),
    alg2_a_affected_indeterminate: Object.freeze([
      "AWAITING_CONTEXT_INPUT",
      "ABSTAINED",
      "BLOCKED",
    ]),
    alg2_a_d45: Object.freeze([
      "READY",
      "READY_WITH_GAPS",
      "AWAITING_CONTEXT_INPUT",
      "ABSTAINED",
      "BLOCKED",
    ]),
  }),
  results: Object.freeze([
    ["alg2_a_result_ready", "READY"],
    ["alg2_a_result_gaps", "READY_WITH_GAPS"],
    ["alg2_a_result_awaiting", "AWAITING_CONTEXT_INPUT"],
    ["alg2_a_result_abstained", "ABSTAINED"],
    ["alg2_a_result_blocked", "BLOCKED"],
  ]),
  gateOutputs: Object.freeze([
    ["READY", "alg2_m_call_b"],
    ["READY_WITH_GAPS", "alg2_m_call_b"],
    ["AWAITING_CONTEXT_INPUT", "alg2_m_resumable_a"],
    ["ABSTAINED", "alg2_m_ctx_abstained"],
    ["BLOCKED", "alg2_m_ctx_blocked"],
  ]),
  resetEdges: Object.freeze([
    "alg2_e_a_input_policy_retry",
    "alg2_e_a_context_retry",
    "alg2_e_a_authority_refresh",
    "alg2_e_a_pack_retry",
    "alg2_e_a_n44_acquisition_restart",
    "alg2_e_a_n44_pack_restart",
  ]),
  latent: Object.freeze({
    candidate: "alg2_a_n35",
    enabledEdge: "alg2_e_a_d22_enabled",
    safeEdge: "alg2_e_a_d33_safe",
    onlyIngress: Object.freeze([
      "alg2_e_a_d33_safe",
      "alg2_a_d33",
      "SAFE_CANDIDATE",
    ]),
    authorityObservational: Object.freeze([
      "alg2_e_a_observational_d16",
      "alg2_a_observational",
      "alg2_a_d16",
      "observational guidance only; never normative",
    ]),
    formalObservational: Object.freeze([
      "alg2_e_a_formal_observational",
      "alg2_a_formalization_authority_gate",
      "alg2_a_d33",
      "OBSERVATIONAL",
    ]),
  }),
  affectedOutgoing: Object.freeze({
    alg2_a_n44: Object.freeze([
      Object.freeze([
        "alg2_e_a_n44_acquisition_restart",
        "alg2_a_n03",
        "acquisitionRestartCount<maxAcquisitionRestarts; deadline; exact stale invalidate",
      ]),
      Object.freeze([
        "alg2_e_a_n44_exhausted",
        "alg2_a_exhaustion_gate",
        "dependency churn exhausted",
      ]),
    ]),
    alg2_a_n44_pack: Object.freeze([
      Object.freeze([
        "alg2_e_a_n44_pack_restart",
        "alg2_a_n37",
        "packRestartCount<maxPackRestarts; deadline; dependency key current",
      ]),
      Object.freeze([
        "alg2_e_a_n44_pack_exhausted",
        "alg2_a_exhaustion_gate",
        "packing restart exhausted",
      ]),
    ]),
    alg2_a_affected_indeterminate: Object.freeze([
      Object.freeze([
        "alg2_e_a_affected_indeterminate_await",
        "alg2_a_outcome_await_bus",
        "AWAITING_CONTEXT_INPUT",
      ]),
      Object.freeze([
        "alg2_e_a_affected_indeterminate_abstain",
        "alg2_a_outcome_abstain_bus",
        "ABSTAINED",
      ]),
      Object.freeze([
        "alg2_e_a_affected_indeterminate_block",
        "alg2_a_outcome_block_bus",
        "BLOCKED",
      ]),
    ]),
  }),
});

export function edgeSet(edges) {
  return new Set(edges.map((edge) => `${edge.guard}\u0000${edge.to}`));
}

export function expectedEdgeSet(pairs) {
  return new Set(pairs.map(([guard, target]) => `${guard}\u0000${target}`));
}

export function exactGuardTargetMultiplicity(edges, pairs) {
  const actual = edges.map((edge) => `${edge.guard}\u0000${edge.to}`).sort();
  const expected = pairs.map(([guard, target]) => `${guard}\u0000${target}`).sort();
  return actual.length === expected.length && actual.every((value, index) => value === expected[index]);
}

export function exactEdgeSet(edges) {
  return new Set(edges.map((edge) => `${edge.id}\u0000${edge.to}\u0000${edge.guard}`));
}

export function expectedExactEdgeSet(entries) {
  return new Set(entries.map(([id, target, guard]) => `${id}\u0000${target}\u0000${guard}`));
}

export function validateImmutableDecisionContracts(graph) {
  const issues = [];
  for (const [id, guards] of Object.entries(TASK3_CONTRACT.decisions)) {
    const actual = new Set((graph.outgoing.get(id) ?? []).map((edge) => edge.guard));
    const expected = new Set(guards);
    if (!sameSet(actual, expected)) {
      issues.push(
        issue(
          "A_DECISION_GUARDS_IMMUTABLE",
          `${id}:${[...actual].sort().join("|")}/${[...expected].sort().join("|")}`,
        ),
      );
    }
  }
  return issues;
}

export function validateImmutableRetrieval(graph) {
  const contract = TASK3_CONTRACT.retrieval;
  const expectedIds = new Set(contract.branches.map(([id]) => id));
  const dispatch = (graph.outgoing.get(contract.dispatch) ?? []).filter((edge) =>
    edge.to.startsWith("alg2_a_n"),
  );
  const dispatchedIds = new Set(
    dispatch.filter((edge) => expectedIds.has(edge.to)).map((edge) => edge.to),
  );
  const joinedIds = new Set(
    (graph.incoming.get(contract.join) ?? [])
      .filter((edge) => expectedIds.has(edge.from))
      .map((edge) => edge.from),
  );
  const issues = [];
  if (
    dispatch.length !== 6 ||
    !sameSet(dispatchedIds, expectedIds) ||
    !sameSet(joinedIds, expectedIds) ||
    (graph.incoming.get(contract.join) ?? []).length !== 6
  ) {
    issues.push(
      issue(
        "A_RETRIEVAL_BRANCH_SET_IMMUTABLE",
        `${dispatch.length}/${joinedIds.size}/6`,
      ),
    );
  }
  for (const [id, dispatchLabel] of contract.branches) {
    const dispatchEdge = dispatch.find((edge) => edge.to === id);
    const joinEdges = (graph.outgoing.get(id) ?? []).filter(
      (edge) => edge.to === contract.join,
    );
    if (
      dispatchEdge?.guard !== dispatchLabel ||
      joinEdges.length !== 1 ||
      joinEdges[0].guard !== contract.terminalLabel
    ) {
      issues.push(issue("A_RETRIEVAL_BRANCH_SET_IMMUTABLE", id));
    }
  }
  return issues;
}

export function validateContextIntegration(graph, manifest) {
  const issues = [];
  const callEdges = graph.outgoing.get(TASK3_CONTRACT.callSite) ?? [];
  if (
    callEdges.length !== 1 ||
    callEdges[0].to !== TASK3_CONTRACT.entry ||
    callEdges[0].guard !== TASK3_CONTRACT.callLabel
  ) {
    issues.push(issue("A_M_CALL_BYPASS", TASK3_CONTRACT.callSite));
  }
  if (
    callEdges.some((edge) => edge.to === TASK3_CONTRACT.contextGate) ||
    isReachableWithout(
      graph,
      TASK3_CONTRACT.callSite,
      TASK3_CONTRACT.contextGate,
      TASK3_CONTRACT.entry,
    )
  ) {
    issues.push(issue("A_M_CALL_BYPASS", "context gate reachable without A entry"));
  }
  if ((manifest.entries ?? []).includes(TASK3_CONTRACT.entry)) {
    issues.push(issue("A_ENTRY_EXTERNAL_MANIFEST", TASK3_CONTRACT.entry));
  }

  const expectedReturns = new Set(
    TASK3_CONTRACT.results.map(([id, label]) => `${id}\u0000${label}`),
  );
  const actualReturns = new Set(
    (graph.incoming.get(TASK3_CONTRACT.contextGate) ?? []).map(
      (edge) => `${edge.from}\u0000${edge.guard}`,
    ),
  );
  const gateExpected = expectedEdgeSet(TASK3_CONTRACT.gateOutputs);
  const gateActual = edgeSet(graph.outgoing.get(TASK3_CONTRACT.contextGate) ?? []);
  if (!sameSet(actualReturns, expectedReturns) || !sameSet(gateActual, gateExpected)) {
    issues.push(issue("A_CONTEXT_RESULT_CONTRACT_MISMATCH", TASK3_CONTRACT.contextGate));
  }
  for (const [resultId, label] of TASK3_CONTRACT.results) {
    const outgoing = graph.outgoing.get(resultId) ?? [];
    if (
      outgoing.length !== 1 ||
      outgoing[0].to !== TASK3_CONTRACT.contextGate ||
      outgoing[0].guard !== label
    ) {
      issues.push(issue("A_CONTEXT_RESULT_CONTRACT_MISMATCH", resultId));
    }
  }
  return issues;
}

export function validateAuthorityDominance(graph) {
  const issues = [];
  const blocked = new Set(TASK3_CONTRACT.resetEdges);
  const formalGate = "alg2_a_formalization_authority_gate";
  const formalDecision = "alg2_a_d31";
  const formalFact = "alg2_a_n32";
  const requiredGateEdges = expectedEdgeSet([
    ["AUTHORITATIVE_CURRENT_APPLICABLE", formalDecision],
    ["OBSERVATIONAL", "alg2_a_d33"],
    ["CONFLICTING", "alg2_a_n34"],
    ["STALE", "alg2_a_authority_refresh"],
    ["UNDEFINED", "alg2_a_undefined_requirement_gate"],
  ]);
  if (!sameSet(edgeSet(graph.outgoing.get(formalGate) ?? []), requiredGateEdges)) {
    issues.push(issue("A_AUTHORITY_FORMAL_BYPASS", formalGate));
  }
  if (
    isReachableWithout(graph, TASK3_CONTRACT.entry, formalFact, formalGate) ||
    isReachableWithout(graph, TASK3_CONTRACT.entry, formalFact, formalDecision)
  ) {
    issues.push(issue("A_AUTHORITY_FORMAL_BYPASS", "formal gate does not dominate"));
  }
  for (const start of [
    "alg2_a_authority_conflict",
    "alg2_a_authority_undefined",
    "alg2_a_authority_refresh",
  ]) {
    if (isReachableWithinModule(graph, start, formalFact, blocked)) {
      issues.push(issue("A_AUTHORITY_FORMAL_BYPASS", `${start}->${formalFact}`));
    }
  }
  const observational = (graph.outgoing.get("alg2_a_authority_gate") ?? []).find(
    (edge) => edge.guard === "OBSERVATIONAL",
  );
  if (observational?.to === formalFact) {
    issues.push(issue("A_AUTHORITY_FORMAL_BYPASS", "observational direct formal"));
  }
  return issues;
}

export function validateLatentIngress(graph) {
  const issues = [];
  const contract = TASK3_CONTRACT.latent;
  const incoming = graph.incoming.get(contract.candidate) ?? [];
  const [ingressId, ingressFrom, ingressGuard] = contract.onlyIngress;
  if (
    incoming.length !== 1 ||
    incoming[0].id !== ingressId ||
    incoming[0].from !== ingressFrom ||
    incoming[0].guard !== ingressGuard
  ) {
    issues.push(issue("A_LATENT_INGRESS_BYPASS", contract.candidate));
  }

  for (const [id, from, to, guard] of [
    contract.authorityObservational,
    contract.formalObservational,
  ]) {
    const matches = (graph.outgoing.get(from) ?? []).filter((edge) => edge.id === id);
    if (matches.length !== 1 || matches[0].to !== to || matches[0].guard !== guard) {
      issues.push(issue("A_LATENT_INGRESS_BYPASS", id));
    }
  }

  for (const dominatorEdge of [contract.enabledEdge, contract.safeEdge]) {
    if (
      isReachableAvoidingEdges(
        graph,
        TASK3_CONTRACT.entry,
        contract.candidate,
        new Set([dominatorEdge]),
      )
    ) {
      issues.push(issue("A_LATENT_INGRESS_BYPASS", `missing-dominator=${dominatorEdge}`));
    }
  }

  for (const start of [
    "alg2_a_authority_conflict",
    "alg2_a_authority_refresh",
    "alg2_a_authority_undefined",
  ]) {
    if (
      isReachableWithinModule(
        graph,
        start,
        contract.candidate,
        new Set([contract.enabledEdge]),
      )
    ) {
      issues.push(issue("A_LATENT_INGRESS_BYPASS", `${start}->${contract.candidate}`));
    }
  }
  return issues;
}

export function validateUndefinedAndPolicySafety(graph) {
  const issues = [];
  const blocked = new Set(TASK3_CONTRACT.resetEdges);
  const busContract = [
    ["alg2_a_outcome_await_bus", "AWAITING_CONTEXT_INPUT", "alg2_a_result_awaiting"],
    ["alg2_a_outcome_abstain_bus", "ABSTAINED", "alg2_a_result_abstained"],
    ["alg2_a_outcome_block_bus", "BLOCKED", "alg2_a_result_blocked"],
  ];
  for (const [bus, guard, target] of busContract) {
    const outgoing = graph.outgoing.get(bus) ?? [];
    if (outgoing.length !== 1 || outgoing[0].guard !== guard || outgoing[0].to !== target) {
      issues.push(issue("A_CONTEXT_RESULT_CONTRACT_MISMATCH", bus));
    }
  }
  const normative = "alg2_a_undefined_normative_outcome";
  const allowedNormative = expectedEdgeSet([
    ["AWAITING_CONTEXT_INPUT", "alg2_a_outcome_await_bus"],
    ["ABSTAINED", "alg2_a_outcome_abstain_bus"],
    ["BLOCKED", "alg2_a_outcome_block_bus"],
  ]);
  if (!sameSet(edgeSet(graph.outgoing.get(normative) ?? []), allowedNormative)) {
    issues.push(issue("A_NORMATIVE_UNDEFINED_REACHES_READY", normative));
  }
  for (const target of ["alg2_a_result_ready", "alg2_a_result_gaps"] ) {
    if (isReachableWithinModule(graph, normative, target, blocked)) {
      issues.push(issue("A_NORMATIVE_UNDEFINED_REACHES_READY", target));
    }
  }

  const denialTargets = new Set([
    "alg2_a_input_denied_privacy",
    "alg2_a_input_denied_licence",
    "alg2_a_input_denied_purpose",
  ]);
  for (const edge of graph.edges) {
    if (/^DENIED_(PRIVACY|LICENCE|PURPOSE)$/.test(edge.guard)) {
      denialTargets.add(edge.to);
    }
  }
  for (const start of denialTargets) {
    for (const target of ["alg2_a_result_ready", "alg2_a_result_gaps"]) {
      if (isReachableWithinModule(graph, start, target, blocked)) {
        issues.push(issue("A_POLICY_DENIAL_REACHES_READY", `${start}->${target}`));
      }
    }
  }
  return issues;
}

export function validateRetrievalIssueMapping(graph) {
  const issues = [];
  const batchExpected = expectedEdgeSet([
    ["ALL_VALUE", "alg2_a_n14"],
    ["ISSUES_PRESENT", "alg2_a_retrieval_issue_map"],
  ]);
  const issueExpected = expectedEdgeSet([
    ["EQUIVALENT_LOCAL_TYPED_EXTRACTION", "alg2_a_n14"],
    ["RETRYABLE", "alg2_a_gap_recovery"],
    ["NONRETRYABLE", "alg2_a_retrieval_nonretryable_issue"],
    ["POLICY_OR_SECURITY", "alg2_a_retrieval_policy_outcome"],
  ]);
  const policyExpected = expectedEdgeSet([
    ["AWAITING_CONTEXT_INPUT", "alg2_a_outcome_await_bus"],
    ["ABSTAINED", "alg2_a_outcome_abstain_bus"],
    ["BLOCKED", "alg2_a_outcome_block_bus"],
  ]);
  if (
    !sameSet(edgeSet(graph.outgoing.get("alg2_a_retrieval_batch_gate") ?? []), batchExpected) ||
    !sameSet(edgeSet(graph.outgoing.get("alg2_a_retrieval_issue_map") ?? []), issueExpected) ||
    !sameSet(edgeSet(graph.outgoing.get("alg2_a_retrieval_policy_outcome") ?? []), policyExpected)
  ) {
    issues.push(issue("A_RETRIEVAL_ISSUE_MAPPING_MISSING", "typed batch mapping"));
  }
  const joinOutgoing = graph.outgoing.get(TASK3_CONTRACT.retrieval.join) ?? [];
  if (
    joinOutgoing.length !== 1 ||
    joinOutgoing[0].to !== "alg2_a_retrieval_batch_gate" ||
    joinOutgoing[0].guard !== "classify terminal batch"
  ) {
    issues.push(issue("A_RETRIEVAL_ISSUE_MAPPING_MISSING", "join classification"));
  }
  const n14Label = graph.nodes.get("alg2_a_n14")?.label ?? "";
  if (/\b(?:GAP|ERROR|REDACTED)\b/.test(n14Label)) {
    issues.push(issue("A_RETRIEVAL_ISSUE_MAPPING_MISSING", "N14 launders retrieval issue"));
  }
  return issues;
}

export function validateAffectedStageRestart(graph) {
  const issues = [];
  const d43Changed = (graph.outgoing.get("alg2_a_d43") ?? []).filter(
    (edge) => edge.guard === "CHANGED",
  );
  const affectedExpected = expectedEdgeSet([
    ["AFFECTED_ACQUISITION", "alg2_a_n44"],
    ["AFFECTED_PACKING", "alg2_a_n44_pack"],
    ["INDETERMINATE", "alg2_a_affected_indeterminate"],
  ]);
  const acquisitionRestart = (graph.outgoing.get("alg2_a_n44") ?? []).some(
    (edge) =>
      edge.id === "alg2_e_a_n44_acquisition_restart" && edge.to === "alg2_a_n03",
  );
  const packingRestart = (graph.outgoing.get("alg2_a_n44_pack") ?? []).some(
    (edge) => edge.id === "alg2_e_a_n44_pack_restart" && edge.to === "alg2_a_n37",
  );
  if (
    d43Changed.length !== 1 ||
    d43Changed[0].to !== "alg2_a_affected_stage_gate" ||
    !sameSet(edgeSet(graph.outgoing.get("alg2_a_affected_stage_gate") ?? []), affectedExpected) ||
    !acquisitionRestart ||
    !packingRestart
  ) {
    issues.push(issue("A_AFFECTED_RESTART_CONTRACT_MISSING", "D43 CHANGED"));
  }


  const prohibitedDirectTargets = new Set([
    "alg2_a_d45",
    "alg2_m_context_gate",
    ...TASK3_CONTRACT.results.map(([id]) => id),
  ]);
  for (const [source, expected] of Object.entries(TASK3_CONTRACT.affectedOutgoing)) {
    const outgoing = graph.outgoing.get(source) ?? [];
    if (!sameSet(exactEdgeSet(outgoing), expectedExactEdgeSet(expected))) {
      issues.push(issue("A_OLD_BUNDLE_RELEASE", `${source}:outgoing-allowlist`));
    }
    for (const edge of outgoing) {
      if (prohibitedDirectTargets.has(edge.to)) {
        issues.push(issue("A_OLD_BUNDLE_RELEASE", `${source}->${edge.to}`));
      }
    }
  }

  const resetEdges = new Set([
    "alg2_e_a_n44_acquisition_restart",
    "alg2_e_a_n44_pack_restart",
  ]);
  for (const source of ["alg2_a_n44", "alg2_a_n44_pack"]) {
    for (const release of ["alg2_a_result_ready", "alg2_a_result_gaps"]) {
      if (isReachableWithinModule(graph, source, release, resetEdges)) {
        issues.push(issue("A_OLD_BUNDLE_RELEASE", `${source}->${release}:without-reset`));
      }
    }
  }
  return issues;
}

export function validateFormalMutationAndBoundary(graph) {
  const issues = [];
  for (const node of graph.nodes.values()) {
    if (!node.id.startsWith("alg2_a_")) continue;
    if (
      /(?:promot|mutat).*(?:formal|design.?system)|(?:formal|design.?system).*(?:promot|mutat)/i.test(
        `${node.id}\n${node.label}`,
      ) && !/(?:cannot|never|no )[^\n]*(?:promot|mutat)/i.test(node.label)
    ) {
      issues.push(issue("A_FORMAL_MUTATION_FORBIDDEN", node.id));
    }
  }
  const legalIncoming = new Set([
    `${TASK3_CONTRACT.callSite}\u0000${TASK3_CONTRACT.entry}\u0000${TASK3_CONTRACT.callLabel}`,
  ]);
  const legalOutgoing = new Set(
    TASK3_CONTRACT.results.map(
      ([from, guard]) => `${from}\u0000${TASK3_CONTRACT.contextGate}\u0000${guard}`,
    ),
  );
  for (const edge of graph.edges) {
    const fromA = edge.from.startsWith("alg2_a_");
    const toA = edge.to.startsWith("alg2_a_");
    if (!fromA && toA && !legalIncoming.has(`${edge.from}\u0000${edge.to}\u0000${edge.guard}`)) {
      issues.push(issue("A_MODULE_BOUNDARY_BYPASS", `${edge.from}->${edge.to}`));
    }
    if (fromA && !toA && !legalOutgoing.has(`${edge.from}\u0000${edge.to}\u0000${edge.guard}`)) {
      issues.push(issue("A_MODULE_BOUNDARY_BYPASS", `${edge.from}->${edge.to}`));
    }
  }
  return issues;
}

export function validateContextRetrievalBarrier(graph, contextEngine) {
  const retrieval = contextEngine?.retrieval;
  if (!retrieval) {
    return [issue("A_RETRIEVAL_MANIFEST_MISSING", "contextEngine.retrieval")];
  }

  const expected = new Set(retrieval.branches.map((branch) => branch.id));
  const dispatched = new Set(
    (graph.outgoing.get(retrieval.dispatch) ?? [])
      .filter((edge) => expected.has(edge.to))
      .map((edge) => edge.to),
  );
  const joined = new Set(
    (graph.incoming.get(retrieval.join) ?? [])
      .filter((edge) => expected.has(edge.from))
      .map((edge) => edge.from),
  );
  const issues = [];

  if (!sameSet(dispatched, expected)) {
    issues.push(
      issue(
        "A_RETRIEVAL_DISPATCH_MISMATCH",
        `${dispatched.size}/${expected.size}`,
      ),
    );
  }
  if (!sameSet(joined, expected)) {
    issues.push(
      issue("A_RETRIEVAL_JOIN_MISMATCH", `${joined.size}/${expected.size}`),
    );
  }
  for (const branch of retrieval.branches) {
    const dispatchEdge = (graph.outgoing.get(retrieval.dispatch) ?? []).find(
      (edge) => edge.to === branch.id,
    );
    const joinEdge = (graph.outgoing.get(branch.id) ?? []).find(
      (edge) => edge.to === retrieval.join,
    );
    if (dispatchEdge?.guard !== branch.dispatchLabel) {
      issues.push(issue("A_RETRIEVAL_DISPATCH_LABEL_MISMATCH", branch.id));
    }
    if (joinEdge?.guard !== retrieval.terminalLabel) {
      issues.push(issue("A_RETRIEVAL_TERMINAL_SET_MISMATCH", branch.id));
    }
  }
  return issues;
}

export function validateContextReachability(graph) {
  const issues = [];
  const entry = TASK3_CONTRACT.entry;
  for (const id of graph.nodes.keys()) {
    if (id.startsWith("alg2_a_") && !isReachable(graph, entry, id)) {
      issues.push(issue("A_NODE_UNREACHABLE", id));
    }
  }
  return issues;
}

export function validateContextSafety(graph, contextEngine) {
  const issues = [];
  const resetEdges = new Set(contextEngine.resetEdgeIds ?? []);
  const reachesInCurrentPass = (start, target) =>
    isReachableWithinModule(graph, start, target, resetEdges);
  const formalTargets = new Set([
    contextEngine.formalFact,
    ...(contextEngine.formalMutationNodes ?? []),
  ]);
  const unsafeBranch = (graph.outgoing.get(contextEngine.inferenceDecision) ?? []).find(
    (edge) => edge.guard === "UNSAFE_OR_UNCALIBRATED",
  );
  if (unsafeBranch?.to !== contextEngine.unsafeInference) {
    issues.push(
      issue(
        "A_UNSAFE_INFERENCE_REACHES_CANDIDATE",
        `${unsafeBranch?.to ?? "missing"}/${contextEngine.unsafeInference}`,
      ),
    );
  }
  for (const target of formalTargets) {
    if (reachesInCurrentPass(contextEngine.unsafeInference, target)) {
      issues.push(issue("A_UNSAFE_INFERENCE_REACHES_CANDIDATE", target));
    }
    if (reachesInCurrentPass(contextEngine.latentCandidate, target)) {
      issues.push(issue("A_LATENT_REACHES_FORMAL_FACT", target));
    }
    if (reachesInCurrentPass(contextEngine.greenfieldSeed, target)) {
      issues.push(issue("A_GREENFIELD_REACHES_FORMAL_MUTATION", target));
    }
  }
  if (reachesInCurrentPass(contextEngine.unsafeInference, contextEngine.latentCandidate)) {
    issues.push(
      issue(
        "A_UNSAFE_INFERENCE_REACHES_CANDIDATE",
        contextEngine.latentCandidate,
      ),
    );
  }
  return issues;
}

export function validateContextArrows(scene, graph) {
  const labels = graph.labels;
  return scene.elements
    .filter((element) => element.type === "arrow" && element.id.startsWith("alg2_e_a_"))
    .flatMap((element) => [
      ...(element.startBinding?.elementId && element.endBinding?.elementId
        ? []
        : [issue("A_ARROW_UNBOUND", element.id)]),
      ...(labels.get(element.id)?.trim()
        ? []
        : [issue("A_ARROW_UNLABELLED", element.id)]),
    ]);
}

export function validateContextBoundary(graph) {
  return graph.edges
    .filter(
      (edge) =>
        edge.from.startsWith("alg2_a_") &&
        !edge.to.startsWith("alg2_a_") &&
        edge.to !== "alg2_m_context_gate",
    )
    .map((edge) => issue("A_MODULE_BOUNDARY_BYPASS", `${edge.from}->${edge.to}`));
}

export function validateContextEngine(scene, graph, manifest) {
  const contextEngine = manifest.contextEngine;
  if (!contextEngine) {
    return [issue("A_CONTEXT_MANIFEST_MISSING", "contextEngine")];
  }
  const contextDecisions = manifest.decisions.filter((decision) =>
    decision.id.startsWith("alg2_a_"),
  );
  const contextLoops = manifest.loops.filter((loop) =>
    (contextEngine.loopIds ?? []).includes(loop.id),
  );
  const declaredLoopIds = new Set(contextLoops.map((loop) => loop.id));
  const geometryScene = geometryArrowScope(scene, (id) => id.startsWith("alg2_e_a_"));
  const issues = [
    ...validateImmutableDecisionContracts(graph),
    ...validateImmutableRetrieval(graph),
    ...validateContextIntegration(graph, manifest),
    ...validateAuthorityDominance(graph),
    ...validateLatentIngress(graph),
    ...validateUndefinedAndPolicySafety(graph),
    ...validateRetrievalIssueMapping(graph),
    ...validateAffectedStageRestart(graph),
    ...validateFormalMutationAndBoundary(graph),
    ...validateContextRetrievalBarrier(graph, contextEngine),
    ...validateDecisionGuards(graph, { decisions: contextDecisions }),
    ...validateContextSafety(graph, contextEngine),
    ...validateContextArrows(scene, graph),
    ...validateMutuallyExclusiveArrowCrossings(geometryScene, graph),
    ...validateContextReachability(graph),
    ...validateContextBoundary(graph),
    ...validateLoops(graph, { loops: contextLoops }),
  ];

  for (const id of contextEngine.loopIds ?? []) {
    if (!declaredLoopIds.has(id)) {
      issues.push(issue("A_LOOP_MANIFEST_MISSING", id));
    }
  }
  for (const loop of contextLoops) {
    for (const field of [
      "counter",
      "limit",
      "deadline",
      "cacheDependencyKey",
      "staleInvalidation",
      "exhaustionResults",
    ]) {
      if (!loop[field] || (Array.isArray(loop[field]) && loop[field].length === 0)) {
        issues.push(issue("A_LOOP_METADATA_MISSING", `${loop.id}:${field}`));
      }
    }
  }
  return issues;
}

export const TASK4_CONTRACT = Object.freeze({
  entry: "alg2_b_n000",
  callSite: "alg2_m_call_b",
  callLabel: "dispatch CandidateRequest",
  candidateGate: "alg2_m_candidate_gate",
  decisions: Object.freeze({
    alg2_m_candidate_gate: Object.freeze(["CANDIDATES", "AWAITING_SELECTION", "PARTIAL_VALID", "CONFLICT", "ABSTAINED", "FAILED"]),
    alg2_b_intake_gate: Object.freeze(["CURRENT_AUTHORIZED", "STALE", "CANCELLED", "UNAUTHORIZED", "DEPENDENCY_CHANGED"]),
    alg2_b_resume_compatibility: Object.freeze(["FRESH_START", "RECONNECT_COMPATIBLE", "RETAINED_CHECKPOINT_INCOMPATIBLE"]),
    alg2_b_presence_state: Object.freeze(["ACTIVE; tick<=1000ms; presenceTick<max; before run deadline", "STOPPED_OR_EXHAUSTED"]),
    alg2_b_strategy: Object.freeze(["DIRECT", "HIERARCHICAL", "PORTFOLIO", "TARGETED_REPAIR", "ASK", "ABSTAIN"]),
    alg2_b_differentiation: Object.freeze(["ZERO_DIFFERENTIATED", "ONE_DIRECTION", "MANY_DIRECTIONS"]),
    alg2_b_zero_differentiated: Object.freeze(["ASK", "DEGRADE_SINGLE_BRANCH", "ABSTAIN"]),
    alg2_b_plan_validate: Object.freeze(["VALID", "CYCLE", "DEADLOCK", "INVALID_SCOPE", "UNSATISFIABLE", "EMPTY"]),
    alg2_b_plan_recovery: Object.freeze(["REPLAN", "SPLIT", "DEGRADE", "AWAIT", "PARTIAL", "FAILED"]),
    alg2_b_plan_loop_budget: Object.freeze(["REPLAN_ALLOWED", "SPLIT_ALLOWED", "EXHAUSTED"]),
    alg2_b_ready_set: Object.freeze(["READY_NONEMPTY", "COMPLETE", "EMPTY_WHILE_INCOMPLETE", "PAUSED_OR_CANCELLED"]),
    alg2_b_reservation: Object.freeze(["RESERVED", "AWAIT", "REPLAN", "SPLIT", "DEGRADE", "PARTIAL", "FAILED"]),
    alg2_b_reservation_loop_budget: Object.freeze(["REPLAN_ALLOWED", "SPLIT_ALLOWED", "EXHAUSTED"]),
    alg2_b_circuit: Object.freeze(["CLOSED", "OPEN", "HALF_OPEN"]),
    alg2_b_egress: Object.freeze(["ALLOWED", "LOCAL_ONLY", "AWAITING_EXPANSION_APPROVAL", "DENIED", "ABSTAINED"]),
    alg2_b_remote_coverage: Object.freeze(["COMPLETE", "EQUIVALENT_LOCAL_TYPED_EXTRACTION", "MISSING_DECISION_CRITICAL"]),
    alg2_b_local_coverage: Object.freeze(["COMPLETE", "EQUIVALENT_LOCAL_TYPED_EXTRACTION", "MISSING_DECISION_CRITICAL"]),
    alg2_b_remote_missing_policy: Object.freeze(["AWAITING_EXPANSION_APPROVAL", "DENIED", "ABSTAINED"]),
    alg2_b_local_missing_policy: Object.freeze(["AWAITING_EXPANSION_APPROVAL", "DENIED", "ABSTAINED"]),
    alg2_b_frame_state: Object.freeze(["BEGIN", "DELTA", "COMPLETE", "ERROR"]),
    alg2_b_sequence: Object.freeze(["IN_ORDER", "DUPLICATE", "GAP_BUFFERED", "GAP_OVERFLOW", "MALFORMED", "OVERSIZE"]),
    alg2_b_complete_fence: Object.freeze(["CURRENT", "DUPLICATE", "STALE", "GAP", "MALFORMED", "OVERSIZE"]),
    alg2_b_envelope_gate: Object.freeze(["STRICT_VALID", "UNKNOWN_FIELD", "MALFORMED", "PARTIAL"]),
    alg2_b_compiler_result: Object.freeze(["ACCEPTED", "BUFFERED", "QUARANTINED", "RETRYABLE", "REPLAN_REQUIRED", "FAILED"]),
    alg2_b_collision: Object.freeze(["DISJOINT", "SERIALIZE", "SPLIT", "REPLAN", "CONFLICT"]),
    alg2_b_collision_loop_budget: Object.freeze(["SPLIT_ALLOWED", "REPLAN_ALLOWED", "EXHAUSTED"]),
    alg2_b_serialize: Object.freeze(["RECHECK_ALLOWED", "EXHAUSTED"]),
    alg2_b_apply: Object.freeze(["APPLIED", "IDEMPOTENT_HIT", "PRECONDITION_FAILED", "TRANSIENT_UNKNOWN", "REJECTED"]),
    alg2_b_reconcile_gate: Object.freeze(["FOUND_APPLIED", "NOT_FOUND_SAFE_TO_RETRY", "INDETERMINATE"]),
    alg2_b_group_validation: Object.freeze(["PASS", "FAIL", "ERROR", "UNKNOWN"]),
    alg2_b_ack_gate: Object.freeze(["CONTIGUOUS", "DUPLICATE", "GAP", "OVERFLOW"]),
    alg2_b_error_classifier: Object.freeze(["PROVIDER_OR_TRANSPORT", "RATE_LIMIT", "POLICY", "SCHEMA_OR_FRAME", "COMPILER_INTEGRITY", "DRAFT_APPLY", "VALIDATOR", "SOURCE_OR_CONTEXT", "BUDGET", "WORKER_LEASE", "PERSISTENCE_OR_CHECKPOINT"]),
    alg2_b_retry_budget: Object.freeze(["RETRY_ALLOWED", "FALLBACK_ALLOWED", "CONTEXT_REFRESH_ALLOWED", "BRANCH_REPAIR_ALLOWED", "EXHAUSTED"]),
    alg2_b_fallback: Object.freeze(["COMPATIBLE", "INCOMPATIBLE"]),
    alg2_b_fallback_route_check: Object.freeze(["CLOSED_OR_HALF_OPEN", "OPEN_OR_ROUTE_INCOMPATIBLE"]),
    alg2_b_worker_recovery: Object.freeze(["RESTORE_ALLOWED", "EXHAUSTED"]),
    alg2_b_exhausted: Object.freeze(["PARTIAL_VALID", "ABSTAINED", "FAILED"]),
    alg2_b_viability: Object.freeze(["MIN_CARDINALITY_RETAINED", "BELOW_MINIMUM"]),
    alg2_b_shortlist: Object.freeze(["ZERO", "ONE", "MANY"]),
    alg2_b_zero_result: Object.freeze(["PARTIAL_VALID", "ABSTAINED", "FAILED"]),
    alg2_b_one_policy: Object.freeze(["AUTO", "USER_SELECTION_REQUIRED"]),
    alg2_b_many_policy: Object.freeze(["AWAIT_SELECTION", "RECOMBINE_AUTHORIZED"]),
    alg2_b_result_request: Object.freeze(["CANDIDATES", "AWAITING_SELECTION", "PARTIAL_VALID", "CONFLICT", "ABSTAINED", "FAILED"]),
    alg2_b_reservation_finalize: Object.freeze(["NO_RESERVATION", "RESERVED_KNOWN", "RESERVATION_UNKNOWN"]),
    alg2_b_settlement_result: Object.freeze(["SETTLED_ACTUAL_AND_RELEASED_UNUSED", "SETTLEMENT_UNKNOWN"]),
    alg2_b_reconciliation_result: Object.freeze(["RECONCILED_SETTLED_ACTUAL_AND_RELEASED_UNUSED", "RECONCILED_ABSENT_CONFIRMED", "INDETERMINATE"]),
    alg2_b_result_router: Object.freeze(["CANDIDATES", "AWAITING_SELECTION", "PARTIAL_VALID", "CONFLICT", "ABSTAINED", "FAILED"]),
  }),
  results: Object.freeze([
    ["alg2_b_result_candidates", "CANDIDATES"],
    ["alg2_b_result_awaiting", "AWAITING_SELECTION"],
    ["alg2_b_result_partial", "PARTIAL_VALID"],
    ["alg2_b_result_conflict", "CONFLICT"],
    ["alg2_b_result_abstained", "ABSTAINED"],
    ["alg2_b_result_failed", "FAILED"],
  ]),
  gateOutputs: Object.freeze([
    ["CANDIDATES", "alg2_m_call_c"],
    ["AWAITING_SELECTION", "alg2_m_resumable_b"],
    ["PARTIAL_VALID", "alg2_m_candidate_partial"],
    ["CONFLICT", "alg2_m_out_conflict"],
    ["ABSTAINED", "alg2_m_candidate_abstained"],
    ["FAILED", "alg2_m_candidate_failed"],
  ]),
  dispatches: Object.freeze(["alg2_b_provider_dispatch", "alg2_b_local_dispatch"]),
  compilerStages: Object.freeze([
    "alg2_b_compile_migrate", "alg2_b_compile_parse", "alg2_b_compile_ids",
    "alg2_b_compile_ast", "alg2_b_compile_targets", "alg2_b_compile_contracts",
    "alg2_b_compile_identity", "alg2_b_compile_sets",
    "alg2_b_compile_constraints", "alg2_b_compile_ops", "alg2_b_compile_finalize",
  ]),
  loopIds: Object.freeze([
    "alg2_b_loop_presence", "alg2_b_loop_reassembly", "alg2_b_loop_serialize",
    "alg2_b_loop_provider_retry", "alg2_b_loop_context_refresh", "alg2_b_loop_branch_repair",
    "alg2_b_loop_plan_replan", "alg2_b_loop_plan_split",
    "alg2_b_loop_reservation_replan", "alg2_b_loop_reservation_split",
    "alg2_b_loop_collision_split", "alg2_b_loop_collision_replan",
    "alg2_b_loop_worker_recovery",
  ]),
});

export const TASK4_LOOP_CONTRACTS = Object.freeze([
  { id: "alg2_b_loop_presence", from: "alg2_b_presence_state", to: "alg2_b_presence_tick", budgetLabel: "ACTIVE; tick<=1000ms; presenceTick<max; before run deadline", exhaustedTarget: "alg2_b_presence_stop", counter: "presenceTick", limit: "maxPresenceTicks bounded by run deadline", deadline: "global run deadline", backoff: "fixed <=1000ms truthful presence cadence", exhaustionResults: ["STOPPED_OR_EXHAUSTED"] },
  { id: "alg2_b_loop_reassembly", from: "alg2_b_reassembly", to: "alg2_b_frame_state", budgetLabel: "next frame; bounded; before deadline", exhaustedTarget: "alg2_b_error_classifier", counter: "frameCount/gapWindow", limit: "maxFrames/maxBufferedBytes/maxGapWindow", deadline: "global run and provider deadline", backoff: "gap timer before replay", exhaustionResults: ["SCHEMA_OR_FRAME", "FAILED"] },
  { id: "alg2_b_loop_serialize", from: "alg2_b_serialize", to: "alg2_b_collision", budgetLabel: "RECHECK_ALLOWED", exhaustedTarget: "alg2_b_status_conflict", counter: "serializeCount", limit: "maxSerialize", deadline: "global run deadline", backoff: "deterministic declared plan/branch order", exhaustionResults: ["CONFLICT"] },
  { id: "alg2_b_loop_provider_retry", from: "alg2_b_retry_budget", to: "alg2_b_circuit", budgetLabel: "RETRY_ALLOWED", exhaustedTarget: "alg2_b_exhausted", counter: "providerAttempt/formatRepair/fallback/totalModelCalls", limit: "per-class maxima", deadline: "global run deadline", backoff: "typed exponential backoff + jitter where applicable", exhaustionResults: ["PARTIAL_VALID", "ABSTAINED", "FAILED"] },
  { id: "alg2_b_loop_context_refresh", from: "alg2_b_retry_budget", to: "alg2_b_plan_build", budgetLabel: "CONTEXT_REFRESH_ALLOWED", exhaustedTarget: "alg2_b_exhausted", counter: "contextRefresh", limit: "maxContextRefresh", deadline: "global run deadline", backoff: "source-class backoff where applicable", exhaustionResults: ["PARTIAL_VALID", "ABSTAINED", "FAILED"] },
  { id: "alg2_b_loop_branch_repair", from: "alg2_b_retry_budget", to: "alg2_b_plan_build", budgetLabel: "BRANCH_REPAIR_ALLOWED", exhaustedTarget: "alg2_b_exhausted", counter: "branchRepair", limit: "maxBranchRepair", deadline: "global run deadline", backoff: "only after independent evidence or deterministic diagnostic", exhaustionResults: ["PARTIAL_VALID", "ABSTAINED", "FAILED"] },
  { id: "alg2_b_loop_plan_replan", from: "alg2_b_plan_loop_budget", to: "alg2_b_plan_build", budgetLabel: "REPLAN_ALLOWED", exhaustedTarget: "alg2_b_status_failed", counter: "planReplanCount", limit: "maxPlanReplans", deadline: "global run deadline", backoff: "deterministic plan-diagnostic backoff", exhaustionResults: ["PARTIAL_VALID", "ABSTAINED", "FAILED"] },
  { id: "alg2_b_loop_plan_split", from: "alg2_b_plan_loop_budget", to: "alg2_b_plan_build", budgetLabel: "SPLIT_ALLOWED", exhaustedTarget: "alg2_b_status_failed", counter: "planSplitCount", limit: "maxPlanSplits", deadline: "global run deadline", backoff: "deterministic split-order backoff", exhaustionResults: ["PARTIAL_VALID", "ABSTAINED", "FAILED"] },
  { id: "alg2_b_loop_reservation_replan", from: "alg2_b_reservation_loop_budget", to: "alg2_b_plan_build", budgetLabel: "REPLAN_ALLOWED", exhaustedTarget: "alg2_b_status_partial", counter: "reservationReplanCount", limit: "maxReservationReplans", deadline: "global run deadline", backoff: "capacity-pressure backoff with jitter", exhaustionResults: ["PARTIAL_VALID", "ABSTAINED", "FAILED"] },
  { id: "alg2_b_loop_reservation_split", from: "alg2_b_reservation_loop_budget", to: "alg2_b_plan_build", budgetLabel: "SPLIT_ALLOWED", exhaustedTarget: "alg2_b_status_partial", counter: "reservationSplitCount", limit: "maxReservationSplits", deadline: "global run deadline", backoff: "capacity-pressure backoff with jitter", exhaustionResults: ["PARTIAL_VALID", "ABSTAINED", "FAILED"] },
  { id: "alg2_b_loop_collision_split", from: "alg2_b_collision_loop_budget", to: "alg2_b_split", budgetLabel: "SPLIT_ALLOWED", exhaustedTarget: "alg2_b_status_partial", counter: "collisionSplitCount", limit: "maxCollisionSplits", deadline: "global run deadline", backoff: "deterministic declared branch order", exhaustionResults: ["PARTIAL_VALID", "ABSTAINED", "FAILED"] },
  { id: "alg2_b_loop_collision_replan", from: "alg2_b_collision_loop_budget", to: "alg2_b_plan_build", budgetLabel: "REPLAN_ALLOWED", exhaustedTarget: "alg2_b_status_partial", counter: "collisionReplanCount", limit: "maxCollisionReplans", deadline: "global run deadline", backoff: "deterministic collision-diagnostic backoff", exhaustionResults: ["PARTIAL_VALID", "ABSTAINED", "FAILED"] },
  { id: "alg2_b_loop_worker_recovery", from: "alg2_b_worker_recovery", to: "alg2_b_ready_set", budgetLabel: "RESTORE_ALLOWED", exhaustedTarget: "alg2_b_status_partial", counter: "workerRecoveryCount", limit: "maxWorkerRecoveries", deadline: "global run deadline", backoff: "lease-expiry recovery backoff with jitter", exhaustionResults: ["PARTIAL_VALID", "ABSTAINED", "FAILED"] },
]);

export function validateCandidateLoopContracts(graph, manifest) {
  const issues = [];
  const expectedIds = new Set(TASK4_LOOP_CONTRACTS.map((loop) => loop.id));
  const declaredIds = new Set(manifest.candidateEngine.loopIds ?? []);
  if (!sameSet(expectedIds, declaredIds)) issues.push(issue("B_LOOP_ID_SET_MISMATCH", "candidateEngine.loopIds"));

  const actualLoops = (manifest.loops ?? []).filter((loop) => loop.id.startsWith("alg2_b_"));
  if (actualLoops.length !== TASK4_LOOP_CONTRACTS.length) {
    issues.push(issue("B_LOOP_CONTRACT_MISMATCH", "candidate loop cardinality"));
  }
  const actualById = new Map(actualLoops.map((loop) => [loop.id, loop]));
  for (const expected of TASK4_LOOP_CONTRACTS) {
    const actual = actualById.get(expected.id);
    if (!actual || JSON.stringify(actual) !== JSON.stringify(expected)) {
      issues.push(issue("B_LOOP_CONTRACT_MISMATCH", expected.id));
    }
  }

  const removed = new Set(TASK4_LOOP_CONTRACTS.map(
    (loop) => `${loop.from}\u0000${loop.to}\u0000${loop.budgetLabel}`,
  ));
  // FALLBACK_ALLOWED is a second bounded outcome of the provider-retry contract.
  removed.add("alg2_b_retry_budget\u0000alg2_b_fallback\u0000FALLBACK_ALLOWED");
  const nodes = [...graph.nodes.keys()].filter((id) => id.startsWith("alg2_b_"));
  const adjacency = new Map(nodes.map((id) => [id, []]));
  for (const edge of graph.edges) {
    if (!adjacency.has(edge.from) || !adjacency.has(edge.to)) continue;
    if (removed.has(`${edge.from}\u0000${edge.to}\u0000${edge.guard}`)) continue;
    adjacency.get(edge.from).push(edge.to);
  }
  let nextIndex = 0;
  const indices = new Map();
  const lowlinks = new Map();
  const stack = [];
  const onStack = new Set();
  const cyclic = [];
  function visit(node) {
    indices.set(node, nextIndex);
    lowlinks.set(node, nextIndex);
    nextIndex += 1;
    stack.push(node);
    onStack.add(node);
    for (const target of adjacency.get(node)) {
      if (!indices.has(target)) {
        visit(target);
        lowlinks.set(node, Math.min(lowlinks.get(node), lowlinks.get(target)));
      } else if (onStack.has(target)) {
        lowlinks.set(node, Math.min(lowlinks.get(node), indices.get(target)));
      }
    }
    if (lowlinks.get(node) !== indices.get(node)) return;
    const component = [];
    let member;
    do {
      member = stack.pop();
      onStack.delete(member);
      component.push(member);
    } while (member !== node);
    if (component.length > 1 || adjacency.get(node).includes(node)) cyclic.push(component.sort());
  }
  for (const node of nodes) if (!indices.has(node)) visit(node);
  if (cyclic.length > 0) issues.push(issue("B_UNDECLARED_CYCLE", cyclic.map((part) => part.join(",")).join(";")));
  return issues;
}

export function immutableBDecisionIssues(graph) {
  const issues = [];
  for (const [id, guards] of Object.entries(TASK4_CONTRACT.decisions)) {
    const actual = new Set((graph.outgoing.get(id) ?? []).map((edge) => edge.guard));
    const expected = new Set(guards);
    if (!sameSet(actual, expected)) {
      issues.push(issue("B_DECISION_GUARDS_IMMUTABLE", `${id}:${[...actual].sort().join("|")}/${[...expected].sort().join("|")}`));
    }
  }
  return issues;
}

export function validateCandidateIntegration(graph, manifest) {
  const issues = [];
  const entryOutputs = edgeSet(graph.outgoing.get(TASK4_CONTRACT.entry) ?? []);
  if (!sameSet(entryOutputs, expectedEdgeSet([
    ["validate immutable input + fences", "alg2_b_intake_gate"],
    ["start ephemeral presence clock", "alg2_b_presence_tick"],
  ]))) issues.push(issue("B_RECONNECT_FENCE_BYPASS", "B entry exact intake plus presence-sidecar fanout"));
  if (graph.nodes.get("alg2_m_out_conflict")?.label !== "CandidateSet.CONFLICT | DecisionResult.CONFLICT_OPEN\n→ RunOutcome.CONFLICT_OPEN") {
    issues.push(issue("M_CONFLICT_LABEL_MISMATCH", "CandidateSet.CONFLICT and DecisionResult.CONFLICT_OPEN"));
  }
  const calls = graph.outgoing.get(TASK4_CONTRACT.callSite) ?? [];
  if (calls.length !== 1 || calls[0].to !== TASK4_CONTRACT.entry || calls[0].guard !== TASK4_CONTRACT.callLabel) {
    issues.push(issue("B_M_CALL_BYPASS", TASK4_CONTRACT.callSite));
  }
  if (isReachableWithout(graph, TASK4_CONTRACT.callSite, TASK4_CONTRACT.candidateGate, TASK4_CONTRACT.entry)) {
    issues.push(issue("B_M_CALL_BYPASS", "candidate gate reachable without B entry"));
  }
  if ((manifest.entries ?? []).includes(TASK4_CONTRACT.entry)) {
    issues.push(issue("B_ENTRY_EXTERNAL_MANIFEST", TASK4_CONTRACT.entry));
  }
  const intakeOutputs = graph.outgoing.get("alg2_b_intake_gate") ?? [];
  if (!exactGuardTargetMultiplicity(intakeOutputs, [
    ["CURRENT_AUTHORIZED", "alg2_b_resume_compatibility"],
    ["STALE", "alg2_b_intake_stale_outcome"],
    ["CANCELLED", "alg2_cmd_cancel"],
    ["UNAUTHORIZED", "alg2_b_intake_unauthorized_outcome"],
    ["DEPENDENCY_CHANGED", "alg2_b_intake_dependency_outcome"],
  ])) issues.push(issue("B_INTAKE_OUTCOME_MISMATCH", "exact typed intake successor multiplicity"));
  const typedIntakeOutcomes = [
    ["alg2_b_intake_stale_outcome", "alg2_b_status_conflict", "STALE; recontext/replan required"],
    ["alg2_b_intake_dependency_outcome", "alg2_b_status_conflict", "DEPENDENCY_CHANGED; recontext/replan required"],
    ["alg2_b_intake_unauthorized_outcome", "alg2_b_status_failed", "UNAUTHORIZED; blocked failure"],
  ];
  for (const [from, to, guard] of typedIntakeOutcomes) {
    const outgoing = graph.outgoing.get(from) ?? [];
    if (outgoing.length !== 1 || outgoing[0].to !== to || outgoing[0].guard !== guard) {
      issues.push(issue("B_INTAKE_OUTCOME_MISMATCH", from));
    }
  }
  const expectedReturns = new Set(TASK4_CONTRACT.results.map(([id, guard]) => `${id}\u0000${guard}`));
  const actualReturns = new Set((graph.incoming.get(TASK4_CONTRACT.candidateGate) ?? [])
    .filter((edge) => edge.from.startsWith("alg2_b_result_"))
    .map((edge) => `${edge.from}\u0000${edge.guard}`));
  const actualGate = edgeSet(graph.outgoing.get(TASK4_CONTRACT.candidateGate) ?? []);
  if (!sameSet(expectedReturns, actualReturns) || !sameSet(actualGate, expectedEdgeSet(TASK4_CONTRACT.gateOutputs))) {
    issues.push(issue("B_RESULT_CONTRACT_MISMATCH", TASK4_CONTRACT.candidateGate));
  }
  for (const [id, guard] of TASK4_CONTRACT.results) {
    const outgoing = graph.outgoing.get(id) ?? [];
    const incoming = graph.incoming.get(id) ?? [];
    if (
      outgoing.length !== 1 || outgoing[0].to !== TASK4_CONTRACT.candidateGate || outgoing[0].guard !== guard ||
      incoming.length !== 1 || incoming[0].from !== "alg2_b_result_router" || incoming[0].guard !== guard
    ) {
      issues.push(issue("B_RESULT_CONTRACT_MISMATCH", id));
    }
  }
  return issues;
}

export function validateCandidateFinalization(graph) {
  const issues = [];
  const statuses = TASK4_CONTRACT.results.map(([, status]) => status);
  const statusNodes = new Map([
    ["alg2_b_status_candidates", "CANDIDATES"],
    ["alg2_b_status_awaiting", "AWAITING_SELECTION"],
    ["alg2_b_status_partial", "PARTIAL_VALID"],
    ["alg2_b_status_conflict", "CONFLICT"],
    ["alg2_b_status_abstained", "ABSTAINED"],
    ["alg2_b_status_failed", "FAILED"],
  ]);
  const requestInputs = graph.incoming.get("alg2_b_result_request") ?? [];
  if (
    requestInputs.length !== statusNodes.size ||
    requestInputs.some((edge) => statusNodes.get(edge.from) === undefined)
  ) issues.push(issue("B_RESULT_REQUEST_UNTYPED", "exact six status request sources"));
  const requestOutputs = edgeSet(graph.outgoing.get("alg2_b_result_request") ?? []);
  if (!sameSet(requestOutputs, expectedEdgeSet(statuses.map((status) => [status, "alg2_b_reservation_finalize"])))) {
    issues.push(issue("B_RESULT_FINALIZATION_MISMATCH", "typed request->reservation finalization"));
  }
  for (const edge of requestInputs) {
    const expectedStatus = statusNodes.get(edge.from);
    if (!expectedStatus || !edge.guard.startsWith(`${expectedStatus}; reason=`) || !/diagnostics\+checkpoint/.test(edge.guard)) {
      issues.push(issue("B_RESULT_REQUEST_UNTYPED", edge.id));
    }
  }
  const finalizeOutputs = edgeSet(graph.outgoing.get("alg2_b_reservation_finalize") ?? []);
  if (!sameSet(finalizeOutputs, expectedEdgeSet([
    ["NO_RESERVATION", "alg2_b_reservation_noop"],
    ["RESERVED_KNOWN", "alg2_b_reservation_settle"],
    ["RESERVATION_UNKNOWN", "alg2_b_reservation_lookup"],
  ]))) {
    issues.push(issue("B_RESERVATION_CLEANUP_BYPASS", "reservation disposition"));
    issues.push(issue("B_SETTLEMENT_CONTRACT_MISMATCH", "reservation finalizer exact branches"));
  }
  const settlementContracts = [
    ["alg2_b_reservation_noop", [["no-op verified; NO_RESERVATION only; status unchanged", "alg2_b_result_cleanup_join"]]],
    ["alg2_b_reservation_settle", [["settlement attempt complete; retain exact status envelope", "alg2_b_settlement_result"]]],
    ["alg2_b_settlement_result", [
      ["SETTLED_ACTUAL_AND_RELEASED_UNUSED", "alg2_b_result_cleanup_join"],
      ["SETTLEMENT_UNKNOWN", "alg2_b_reservation_lookup"],
    ]],
    ["alg2_b_reservation_lookup", [["lookup/reconcile exact reservation identity", "alg2_b_reconciliation_result"]]],
    ["alg2_b_reconciliation_result", [
      ["RECONCILED_SETTLED_ACTUAL_AND_RELEASED_UNUSED", "alg2_b_result_cleanup_join"],
      ["RECONCILED_ABSENT_CONFIRMED", "alg2_b_result_cleanup_join"],
      ["INDETERMINATE", "alg2_b_reservation_indeterminate"],
    ]],
    ["alg2_b_reservation_indeterminate", [["INDETERMINATE_FINALIZED_FAILED; reservation quarantined; no release claimed", "alg2_b_result_cleanup_join"]]],
  ];
  for (const [node, outputs] of settlementContracts) {
    if (!sameSet(edgeSet(graph.outgoing.get(node) ?? []), expectedEdgeSet(outputs))) {
      issues.push(issue("B_SETTLEMENT_CONTRACT_MISMATCH", node));
    }
  }
  const expectedCleanupInputs = new Set([
    "alg2_b_reservation_noop\u0000no-op verified; NO_RESERVATION only; status unchanged",
    "alg2_b_settlement_result\u0000SETTLED_ACTUAL_AND_RELEASED_UNUSED",
    "alg2_b_reconciliation_result\u0000RECONCILED_SETTLED_ACTUAL_AND_RELEASED_UNUSED",
    "alg2_b_reconciliation_result\u0000RECONCILED_ABSENT_CONFIRMED",
    "alg2_b_reservation_indeterminate\u0000INDETERMINATE_FINALIZED_FAILED; reservation quarantined; no release claimed",
  ]);
  const cleanupInputs = new Set((graph.incoming.get("alg2_b_result_cleanup_join") ?? [])
    .map((edge) => `${edge.from}\u0000${edge.guard}`));
  if (!sameSet(cleanupInputs, expectedCleanupInputs)) {
    issues.push(issue("B_RESERVATION_CLEANUP_BYPASS", "cleanup join inputs"));
    issues.push(issue("B_SETTLEMENT_CONTRACT_MISMATCH", "cleanup join exact proven inputs"));
  }
  const expectedSettlementLabels = new Map([
    ["alg2_b_reservation_noop", "NO RESERVATION\nverified no-op cleanup"],
    ["alg2_b_reservation_settle", "SETTLE KNOWN RESERVATION\nactual usage + release unused/failed"],
    ["alg2_b_settlement_result", "SETTLEMENT RESULT\nstructural proof of actual settlement + unused release"],
    ["alg2_b_reservation_lookup", "LOOKUP + RECONCILE UNKNOWN RESERVATION\nresolve exact identity idempotently"],
    ["alg2_b_reconciliation_result", "RECONCILIATION RESULT\nexact reservation disposition"],
    ["alg2_b_reservation_indeterminate", "INDETERMINATE FINALIZATION\nstatus=FAILED · quarantine reservation identity\nno release claimed"],
  ]);
  for (const [node, label] of expectedSettlementLabels) {
    if (graph.nodes.get(node)?.label !== label) issues.push(issue("B_SETTLEMENT_CONTRACT_MISMATCH", `${node}:label`));
  }
  for (const node of graph.nodes.values()) {
    if (/no-op/i.test(node.label) && node.id !== "alg2_b_reservation_noop") {
      issues.push(issue("B_SETTLEMENT_CONTRACT_MISMATCH", `${node.id}:no-op reserved for NO_RESERVATION`));
    }
  }
  if (
    (graph.outgoing.get("alg2_b_result_cleanup_join") ?? []).length !== 1 ||
    (graph.outgoing.get("alg2_b_result_cleanup_join") ?? [])[0]?.to !== "alg2_b_freeze" ||
    (graph.outgoing.get("alg2_b_freeze") ?? []).length !== 1 ||
    (graph.outgoing.get("alg2_b_freeze") ?? [])[0]?.to !== "alg2_b_result_router"
  ) issues.push(issue("B_RESULT_FINALIZATION_MISMATCH", "cleanup->freeze->router"));
  const routerOutputs = graph.outgoing.get("alg2_b_result_router") ?? [];
  if (!exactGuardTargetMultiplicity(routerOutputs, TASK4_CONTRACT.results.map(([node, status]) => [status, node]))) {
    issues.push(issue("B_RESULT_CONTRACT_MISMATCH", "result router"));
  }
  for (const [node] of TASK4_CONTRACT.results) {
    for (const dominator of ["alg2_b_reservation_finalize", "alg2_b_result_cleanup_join", "alg2_b_freeze", "alg2_b_result_router"]) {
      if (isReachableWithout(graph, TASK4_CONTRACT.entry, node, dominator)) {
        issues.push(issue("B_RESULT_FREEZE_BYPASS", `${node}:required-dominator=${dominator}`));
      }
    }
  }
  return issues;
}

export function validateCandidateDominators(graph) {
  const issues = [];
  if (!exactGuardTargetMultiplicity(graph.outgoing.get("alg2_b_circuit") ?? [], [
    ["CLOSED", "alg2_b_egress"],
    ["HALF_OPEN", "alg2_b_egress"],
    ["OPEN", "alg2_b_retry_budget"],
  ])) {
    issues.push(issue(
      "B_CIRCUIT_MULTIPLICITY_MISMATCH",
      "exact CLOSED/HALF_OPEN->egress and OPEN->bounded retry; zero extras",
    ));
  }
  const fallbackAllowed = (graph.outgoing.get("alg2_b_retry_budget") ?? []).filter(
    (edge) => edge.guard === "FALLBACK_ALLOWED",
  );
  if (fallbackAllowed.length !== 1 || fallbackAllowed[0].to !== "alg2_b_fallback") {
    issues.push(issue("B_FALLBACK_TOPOLOGY_MISMATCH", "exactly one FALLBACK_ALLOWED->fallback edge"));
  }
  const fallbackIngress = graph.incoming.get("alg2_b_fallback") ?? [];
  if (
    fallbackIngress.length !== 1 ||
    fallbackIngress[0].from !== "alg2_b_retry_budget" ||
    fallbackIngress[0].guard !== "FALLBACK_ALLOWED"
  ) issues.push(issue("B_FALLBACK_INGRESS_MISMATCH", "retry_budget:FALLBACK_ALLOWED is the only fallback ingress"));
  if (!exactGuardTargetMultiplicity(graph.outgoing.get("alg2_b_fallback") ?? [], [
    ["COMPATIBLE", "alg2_b_fallback_route_check"],
    ["INCOMPATIBLE", "alg2_b_status_failed"],
  ]) || !exactGuardTargetMultiplicity(graph.outgoing.get("alg2_b_fallback_route_check") ?? [], [
    ["CLOSED_OR_HALF_OPEN", "alg2_b_egress"],
    ["OPEN_OR_ROUTE_INCOMPATIBLE", "alg2_b_status_failed"],
  ])) issues.push(issue("B_FALLBACK_TOPOLOGY_MISMATCH", "fallback compatibility->circuit/data-route->egress"));
  for (const dispatch of TASK4_CONTRACT.dispatches) {
    if (isReachableWithout(graph, TASK4_CONTRACT.entry, dispatch, "alg2_b_reservation")) {
      issues.push(issue("B_RESERVATION_BYPASS", dispatch));
    }
    if (isReachableWithout(graph, TASK4_CONTRACT.entry, dispatch, "alg2_b_egress")) {
      issues.push(issue("B_EGRESS_BYPASS", dispatch));
    }
    const routeCoverage = dispatch === "alg2_b_provider_dispatch" ? "alg2_b_remote_coverage" : "alg2_b_local_coverage";
    if (isReachableWithout(graph, TASK4_CONTRACT.entry, dispatch, routeCoverage)) {
      issues.push(issue("B_EGRESS_COVERAGE_BYPASS", dispatch));
    }
    for (const gate of ["alg2_b_intake_gate", "alg2_b_resume_compatibility", "alg2_b_pin_snapshot"]) {
      if (isReachableWithout(graph, TASK4_CONTRACT.entry, dispatch, gate)) {
        issues.push(issue("B_RECONNECT_FENCE_BYPASS", `${dispatch}:required-dominator=${gate}`));
      }
    }
  }
  for (const dispatch of TASK4_CONTRACT.dispatches) {
    if (isReachableWithout(graph, "alg2_b_fallback", dispatch, "alg2_b_egress")) {
      issues.push(issue("B_FALLBACK_EGRESS_BYPASS", dispatch));
    }
    const routeCoverage = dispatch === "alg2_b_provider_dispatch" ? "alg2_b_remote_coverage" : "alg2_b_local_coverage";
    if (isReachableWithout(graph, "alg2_b_fallback", dispatch, routeCoverage)) {
      issues.push(issue("B_FALLBACK_COVERAGE_BYPASS", dispatch));
    }
  }
  const egressOutputs = graph.outgoing.get("alg2_b_egress") ?? [];
  if (!exactGuardTargetMultiplicity(egressOutputs, [
    ["ALLOWED", "alg2_b_remote_coverage"],
    ["LOCAL_ONLY", "alg2_b_local_coverage"],
    ["AWAITING_EXPANSION_APPROVAL", "alg2_b_status_awaiting"],
    ["DENIED", "alg2_b_status_failed"],
    ["ABSTAINED", "alg2_b_status_abstained"],
  ])) issues.push(issue("B_ROUTE_COVERAGE_MISMATCH", "egress route mode exact multiplicity"));
  for (const [mode, coverage, dispatch, missingPolicy] of [
    ["remote", "alg2_b_remote_coverage", "alg2_b_provider_dispatch", "alg2_b_remote_missing_policy"],
    ["local", "alg2_b_local_coverage", "alg2_b_local_dispatch", "alg2_b_local_missing_policy"],
  ]) {
    const coverageOutputs = graph.outgoing.get(coverage) ?? [];
    if (!exactGuardTargetMultiplicity(coverageOutputs, [
      ["COMPLETE", dispatch],
      ["EQUIVALENT_LOCAL_TYPED_EXTRACTION", dispatch],
      ["MISSING_DECISION_CRITICAL", missingPolicy],
    ])) {
      issues.push(issue("B_ROUTE_COVERAGE_MISMATCH", `${mode} coverage outputs`));
      issues.push(issue("B_CRITICAL_CONTEXT_DROP", `${mode} coverage exact structural outcomes`));
    }
    const missingOutputs = graph.outgoing.get(missingPolicy) ?? [];
    if (!exactGuardTargetMultiplicity(missingOutputs, [
      ["AWAITING_EXPANSION_APPROVAL", "alg2_b_status_awaiting"],
      ["DENIED", "alg2_b_status_failed"],
      ["ABSTAINED", "alg2_b_status_abstained"],
    ])) issues.push(issue("B_CRITICAL_CONTEXT_DROP", `${mode} missing-critical policy`));
  }
  if (isReachableWithout(graph, TASK4_CONTRACT.entry, "alg2_b_apply", "alg2_b_collision")) {
    issues.push(issue("B_COLLISION_BYPASS", "alg2_b_apply"));
  }
  for (const gate of ["alg2_b_apply_join", "alg2_b_group_validation"]) {
    if (isReachableWithout(graph, TASK4_CONTRACT.entry, "alg2_b_dependency_release", gate)) {
      issues.push(issue("B_RELEASE_VALIDATION_BYPASS", `required-dominator=${gate}`));
    }
  }
  return issues;
}

export function validateCandidateFrames(graph) {
  const issues = [];
  const frameIngress = new Set((graph.incoming.get("alg2_b_frame_state") ?? []).map(
    (edge) => `${edge.from}\u0000${edge.guard}`,
  ));
  if (!sameSet(frameIngress, new Set([
    `alg2_b_provider_dispatch\u0000framed bytes`,
    `alg2_b_local_dispatch\u0000framed local result`,
    `alg2_b_reassembly\u0000next frame; bounded; before deadline`,
  ]))) issues.push(issue("B_FRAME_INGRESS_FORBIDDEN", "exact approved dispatch/reassembly ingress"));
  const quarantineOutputs = edgeSet(graph.outgoing.get("alg2_b_frame_quarantine") ?? []);
  if (!sameSet(quarantineOutputs, expectedEdgeSet([
    ["typed frame/schema failure", "alg2_b_error_classifier"],
  ]))) {
    issues.push(issue("B_FRAME_QUARANTINE_SUCCESSOR_FORBIDDEN", "quarantine may only classify a typed failure"));
  }
  const fenceEdges = graph.outgoing.get("alg2_b_complete_fence") ?? [];
  const expectedFencePairs = [
    ["CURRENT", "alg2_b_envelope_gate"], ["DUPLICATE", "alg2_b_durable_ack"],
    ["STALE", "alg2_b_frame_quarantine"], ["GAP", "alg2_b_gap_buffer"],
    ["MALFORMED", "alg2_b_frame_quarantine"], ["OVERSIZE", "alg2_b_frame_quarantine"],
  ];
  if (!exactGuardTargetMultiplicity(fenceEdges, expectedFencePairs)) {
    issues.push(issue("B_COMPLETE_FENCE_MULTIPLICITY", "exact six guard-target edges; zero extras"));
  }
  const fenceTargets = new Map(fenceEdges.map((edge) => [edge.guard, edge.to]));
  const expectedFenceTargets = new Map([
    ...expectedFencePairs,
  ]);
  for (const [guard, target] of expectedFenceTargets) {
    if (fenceTargets.get(guard) !== target) issues.push(issue("B_NONCURRENT_REACHES_COMPILER", `${guard}->${fenceTargets.get(guard)}`));
  }
  const frameTargets = new Map((graph.outgoing.get("alg2_b_frame_state") ?? []).map((edge) => [edge.guard, edge.to]));
  if (frameTargets.get("BEGIN") !== "alg2_b_reassembly" || frameTargets.get("DELTA") !== "alg2_b_reassembly") {
    issues.push(issue("B_UNSAFE_FRAME_REACHES_APPLY", "BEGIN/DELTA"));
  }
  const envelopeTargets = new Map((graph.outgoing.get("alg2_b_envelope_gate") ?? []).map((edge) => [edge.guard, edge.to]));
  if (
    fenceTargets.get("CURRENT") !== "alg2_b_envelope_gate" ||
    envelopeTargets.get("STRICT_VALID") !== "alg2_b_compile_migrate" ||
    (graph.incoming.get("alg2_b_compile_migrate") ?? []).some(
      (edge) => edge.from !== "alg2_b_envelope_gate" || edge.guard !== "STRICT_VALID",
    )
  ) issues.push(issue("B_CURRENT_ENVELOPE_DOMINANCE", "CURRENT->STRICT_VALID->compiler"));
  if (envelopeTargets.get("UNKNOWN_FIELD") !== "alg2_b_frame_quarantine") {
    issues.push(issue("B_UNKNOWN_FIELD_ACCEPTED", String(envelopeTargets.get("UNKNOWN_FIELD"))));
  }
  for (const guard of ["MALFORMED", "PARTIAL"]) {
    if (envelopeTargets.get(guard) !== "alg2_b_frame_quarantine") issues.push(issue("B_UNSAFE_FRAME_REACHES_APPLY", guard));
  }
  return issues;
}

export function validateCandidateCompiler(graph) {
  const issues = [];
  for (let index = 0; index < TASK4_CONTRACT.compilerStages.length; index += 1) {
    const from = TASK4_CONTRACT.compilerStages[index];
    const to = TASK4_CONTRACT.compilerStages[index + 1] ?? "alg2_b_compiler_result";
    const guard = index + 1 < TASK4_CONTRACT.compilerStages.length
      ? "deterministic compile stage complete"
      : "emit exact compiler result";
    const outgoing = graph.outgoing.get(from) ?? [];
    if (outgoing.length !== 1 || outgoing[0].to !== to || outgoing[0].guard !== guard) {
      issues.push(issue("B_COMPILER_CHAIN_MISMATCH", `${from}->${to}`));
    }
    const expectedFrom = index === 0 ? "alg2_b_envelope_gate" : TASK4_CONTRACT.compilerStages[index - 1];
    const expectedGuard = index === 0 ? "STRICT_VALID" : "deterministic compile stage complete";
    const incoming = graph.incoming.get(from) ?? [];
    if (incoming.length !== 1 || incoming[0].from !== expectedFrom || incoming[0].guard !== expectedGuard) {
      issues.push(issue("B_COMPILER_INGRESS_MISMATCH", `${from}<-${expectedFrom}`));
    }
    for (const gate of ["alg2_b_complete_fence", "alg2_b_envelope_gate"]) {
      if (isReachableWithout(graph, TASK4_CONTRACT.entry, from, gate)) {
        issues.push(issue("B_COMPILER_FENCE_DOMINANCE", `${from}:required=${gate}`));
      }
    }
  }
  const compilerResultIncoming = graph.incoming.get("alg2_b_compiler_result") ?? [];
  if (
    compilerResultIncoming.length !== 1 ||
    compilerResultIncoming[0].from !== TASK4_CONTRACT.compilerStages.at(-1) ||
    compilerResultIncoming[0].guard !== "emit exact compiler result"
  ) issues.push(issue("B_COMPILER_INGRESS_MISMATCH", "compiler result exact ingress"));
  for (const gate of ["alg2_b_complete_fence", "alg2_b_envelope_gate"]) {
    if (isReachableWithout(graph, TASK4_CONTRACT.entry, "alg2_b_compiler_result", gate)) {
      issues.push(issue("B_COMPILER_FENCE_DOMINANCE", `compiler result:required=${gate}`));
    }
  }
  const compilerResultOutputs = edgeSet(graph.outgoing.get("alg2_b_compiler_result") ?? []);
  if (!sameSet(compilerResultOutputs, expectedEdgeSet([
    ["ACCEPTED", "alg2_b_collision"],
    ["BUFFERED", "alg2_b_status_awaiting"],
    ["QUARANTINED", "alg2_b_frame_quarantine"],
    ["RETRYABLE", "alg2_b_error_classifier"],
    ["REPLAN_REQUIRED", "alg2_b_plan_recovery"],
    ["FAILED", "alg2_b_status_failed"],
  ]))) issues.push(issue("B_COMPILER_CHAIN_MISMATCH", "compiler result exact successor allowlist"));
  return issues;
}

export function validateCandidateLoopBudgets(graph) {
  const issues = [];
  const exact = [
    ["alg2_b_plan_recovery", "REPLAN", "alg2_b_plan_loop_budget"],
    ["alg2_b_plan_recovery", "SPLIT", "alg2_b_plan_loop_budget"],
    ["alg2_b_reservation", "REPLAN", "alg2_b_reservation_loop_budget"],
    ["alg2_b_reservation", "SPLIT", "alg2_b_reservation_loop_budget"],
    ["alg2_b_collision", "SPLIT", "alg2_b_collision_loop_budget"],
    ["alg2_b_collision", "REPLAN", "alg2_b_collision_loop_budget"],
    ["alg2_b_serialize", "RECHECK_ALLOWED", "alg2_b_collision"],
    ["alg2_b_worker_recovery", "RESTORE_ALLOWED", "alg2_b_ready_set"],
  ];
  for (const [from, guard, to] of exact) {
    const matches = (graph.outgoing.get(from) ?? []).filter((edge) => edge.guard === guard);
    if (matches.length !== 1 || matches[0].to !== to) {
      issues.push(issue("B_LOOP_BUDGET_BYPASS", `${from}:${guard}->${to}`));
    }
  }
  for (const [gate, outputs] of [
    ["alg2_b_plan_loop_budget", [["REPLAN_ALLOWED", "alg2_b_plan_build"], ["SPLIT_ALLOWED", "alg2_b_plan_build"], ["EXHAUSTED", "alg2_b_status_failed"]]],
    ["alg2_b_reservation_loop_budget", [["REPLAN_ALLOWED", "alg2_b_plan_build"], ["SPLIT_ALLOWED", "alg2_b_plan_build"], ["EXHAUSTED", "alg2_b_status_partial"]]],
    ["alg2_b_collision_loop_budget", [["SPLIT_ALLOWED", "alg2_b_split"], ["REPLAN_ALLOWED", "alg2_b_plan_build"], ["EXHAUSTED", "alg2_b_status_partial"]]],
    ["alg2_b_worker_recovery", [["RESTORE_ALLOWED", "alg2_b_ready_set"], ["EXHAUSTED", "alg2_b_status_partial"]]],
  ]) {
    if (!sameSet(edgeSet(graph.outgoing.get(gate) ?? []), expectedEdgeSet(outputs))) {
      issues.push(issue("B_LOOP_BUDGET_BYPASS", gate));
    }
  }
  return issues;
}

export function validateCandidateApplyAndStreaming(graph) {
  const issues = [];
  const applyOutputs = graph.outgoing.get("alg2_b_apply") ?? [];
  if (!exactGuardTargetMultiplicity(applyOutputs, [
    ["APPLIED", "alg2_b_apply_join"],
    ["IDEMPOTENT_HIT", "alg2_b_apply_join"],
    ["PRECONDITION_FAILED", "alg2_b_error_classifier"],
    ["TRANSIENT_UNKNOWN", "alg2_b_reconcile"],
    ["REJECTED", "alg2_b_error_classifier"],
  ])) issues.push(issue("B_APPLY_SUCCESSOR_MULTIPLICITY", "exact apply guard-target multiplicity"));
  const validationOutputs = graph.outgoing.get("alg2_b_group_validation") ?? [];
  if (!exactGuardTargetMultiplicity(validationOutputs, [
    ["PASS", "alg2_b_dependency_release"],
    ["FAIL", "alg2_b_error_classifier"],
    ["ERROR", "alg2_b_error_classifier"],
    ["UNKNOWN", "alg2_b_error_classifier"],
  ])) {
    issues.push(issue("B_VALIDATION_RELEASE_ALLOWLIST", "only PASS may release dependencies"));
  }
  const transient = (graph.outgoing.get("alg2_b_apply") ?? []).filter((edge) => edge.guard === "TRANSIENT_UNKNOWN");
  if (transient.length !== 1 || transient[0].to !== "alg2_b_reconcile") {
    issues.push(issue("B_TRANSIENT_UNKNOWN_BLIND_RETRY", "TRANSIENT_UNKNOWN"));
  }
  if (isReachableWithinModule(graph, "alg2_b_presence_tick", "alg2_b_durable_ack", new Set(), "alg2_b_")) {
    issues.push(issue("B_PRESENCE_ADVANCES_DURABLE_ACK", "presence->durable ACK"));
  }
  for (const dispatch of TASK4_CONTRACT.dispatches) {
    if (isReachableWithinModule(graph, "alg2_b_presence_tick", dispatch, new Set(), "alg2_b_")) {
      issues.push(issue("B_PRESENCE_ADVANCES_DURABLE_ACK", `presence sidecar reaches ${dispatch}`));
    }
  }
  const reconnect = graph.outgoing.get("alg2_b_reconnect") ?? [];
  const replay = graph.outgoing.get("alg2_b_replay") ?? [];
  const snapshot = graph.outgoing.get("alg2_b_snapshot_sync") ?? [];
  if (
    reconnect.length !== 1 || reconnect[0].to !== "alg2_b_replay" ||
    replay.length !== 1 || replay[0].to !== "alg2_b_snapshot_sync" ||
    snapshot.length !== 1 || snapshot[0].to !== "alg2_b_last_stable" ||
    (graph.outgoing.get("alg2_b_last_stable") ?? []).length !== 1 ||
    (graph.outgoing.get("alg2_b_last_stable") ?? [])[0]?.to !== "alg2_b_pin_snapshot" ||
    (graph.incoming.get("alg2_b_reconnect") ?? []).length !== 1 ||
    (graph.incoming.get("alg2_b_reconnect") ?? [])[0]?.from !== "alg2_b_resume_compatibility"
  ) issues.push(issue("B_RECONNECT_ORDER_MISMATCH", "replay->snapshot->last stable checkpoint"));
  if (
    isReachableWithout(graph, "alg2_b_reconnect", "alg2_b_ready_set", "alg2_b_pin_snapshot") ||
    isReachableWithout(graph, "alg2_b_reconnect", "alg2_b_reservation", "alg2_b_pin_snapshot")
  ) issues.push(issue("B_RECONNECT_FENCE_BYPASS", "reconnect must re-pin before scheduler"));
  return issues;
}

export function validateCandidateBoundaryAndAuthority(graph) {
  const legalIncoming = new Set([`${TASK4_CONTRACT.callSite}\u0000${TASK4_CONTRACT.entry}\u0000${TASK4_CONTRACT.callLabel}`]);
  const legalOutgoing = new Set(TASK4_CONTRACT.results.map(([from, guard]) => `${from}\u0000${TASK4_CONTRACT.candidateGate}\u0000${guard}`));
  legalOutgoing.add("alg2_b_intake_gate\u0000alg2_cmd_cancel\u0000CANCELLED");
  const issues = [];
  for (const edge of graph.edges) {
    const fromB = edge.from.startsWith("alg2_b_");
    const toB = edge.to.startsWith("alg2_b_");
    if (!fromB && toB && !legalIncoming.has(`${edge.from}\u0000${edge.to}\u0000${edge.guard}`)) {
      issues.push(issue("B_MODULE_BOUNDARY_BYPASS", `${edge.from}->${edge.to}`));
    }
    if (fromB && !toB && !legalOutgoing.has(`${edge.from}\u0000${edge.to}\u0000${edge.guard}`)) {
      issues.push(issue("B_FORBIDDEN_AUTHORITY_PATH", `${edge.from}->${edge.to}`));
    }
    if (fromB && /same-model aesthetic self-polish/i.test(edge.guard) && !/(independent evidence|deterministic diagnostic)/i.test(edge.guard)) {
      issues.push(issue("B_SAME_MODEL_POLISH_FORBIDDEN", edge.id));
    }
  }
  for (const node of graph.nodes.values()) {
    if (!node.id.startsWith("alg2_b_")) continue;
    if (/(?:canonical mutation|commit permit|formal DS promotion|emit RunOutcome)/i.test(node.label) && !/\b(?:no|never|without)\b/i.test(node.label)) {
      issues.push(issue("B_FORBIDDEN_AUTHORITY_PATH", node.id));
    }
  }
  return issues;
}

export function validateCandidateArrows(scene, graph) {
  return scene.elements
    .filter((element) => element.type === "arrow" && element.id.startsWith("alg2_e_b_"))
    .flatMap((element) => [
      ...(element.startBinding?.elementId && element.endBinding?.elementId ? [] : [issue("B_ARROW_UNBOUND", element.id)]),
      ...(graph.labels.get(element.id)?.trim() ? [] : [issue("B_ARROW_UNLABELLED", element.id)]),
    ]);
}

export function validateCandidateEngine(scene, graph, manifest) {
  if (!manifest.candidateEngine) return [issue("B_CANDIDATE_MANIFEST_MISSING", "candidateEngine")];
  const loops = manifest.loops.filter((loop) => TASK4_CONTRACT.loopIds.includes(loop.id));
  const loopIds = new Set(loops.map((loop) => loop.id));
  const geometryScene = geometryArrowScope(scene, (id) => id.startsWith("alg2_e_b_"));
  const issues = [
    ...immutableBDecisionIssues(graph),
    ...validateCandidateIntegration(graph, manifest),
    ...validateCandidateFinalization(graph),
    ...validateCandidateDominators(graph),
    ...validateCandidateFrames(graph),
    ...validateCandidateCompiler(graph),
    ...validateCandidateLoopBudgets(graph),
    ...validateCandidateLoopContracts(graph, manifest),
    ...validateCandidateApplyAndStreaming(graph),
    ...validateCandidateBoundaryAndAuthority(graph),
    ...validateCandidateArrows(scene, graph),
    ...validateArrowThroughNodes(geometryScene),
    ...validateMutuallyExclusiveArrowCrossings(geometryScene, graph),
    ...validateLoops(graph, { loops }),
  ];
  for (const id of TASK4_CONTRACT.loopIds) if (!loopIds.has(id)) issues.push(issue("B_LOOP_MANIFEST_MISSING", id));
  for (const loop of loops) {
    for (const field of ["counter", "limit", "deadline", "backoff", "exhaustionResults"]) {
      if (!loop[field] || (Array.isArray(loop[field]) && loop[field].length === 0)) issues.push(issue("B_LOOP_METADATA_MISSING", `${loop.id}:${field}`));
    }
  }
  return issues;
}

export const TASK5_RESULTS = Object.freeze([
  ["alg2_c_result_committed", "COMMITTED"],
  ["alg2_c_result_preview_ready", "PREVIEW_READY"],
  ["alg2_c_result_rejected", "REJECTED"],
  ["alg2_c_result_cancelled_no_commit", "CANCELLED_NO_COMMIT"],
  ["alg2_c_result_conflict_open", "CONFLICT_OPEN"],
  ["alg2_c_result_blocked", "BLOCKED"],
  ["alg2_c_result_failed_no_commit", "FAILED_NO_COMMIT"],
  ["alg2_c_result_indeterminate", "INDETERMINATE"],
]);

export const TASK5_VALIDATORS = Object.freeze([
  ["alg2_c_v_schema_type", "SCHEMA / TYPE"],
  ["alg2_c_v_patch_operation", "PATCH / OPERATION / PRECONDITION / IDEMPOTENCY"],
  ["alg2_c_v_graph_identity", "GRAPH / REFERENCE / IDENTITY"],
  ["alg2_c_v_authority_policy", "AUTHORITY / POLICY / PROVENANCE"],
  ["alg2_c_v_token_contracts", "TOKEN CONTRACTS"],
  ["alg2_c_v_component_contracts", "COMPONENT / VARIANT / SLOT / STATE"],
  ["alg2_c_v_flow_task", "FLOW / STATE / CONTENT / TASK SUPPORT"],
  ["alg2_c_v_layout_solve", "DETERMINISTIC LAYOUT SOLVE"],
  ["alg2_c_v_geometry_preservation", "LAYOUT / GEOMETRY / PRESERVATION"],
  ["alg2_c_v_responsive_robustness", "RESPONSIVE / CONTENT ROBUSTNESS"],
  ["alg2_c_v_machine_a11y", "MACHINE ACCESSIBILITY"],
  ["alg2_c_v_manual_requirements", "MANUAL-REVIEW REQUIREMENT CONSTRUCTION"],
  ["alg2_c_v_regression_fidelity", "REGRESSION / FIDELITY / COLLATERAL IMPACT"],
]);

export const TASK5_LOOP_CONTRACTS = Object.freeze([
  { id: "alg2_c_loop_validator_retry", from: "alg2_c_validator_retry_budget", to: "alg2_c_validation_dag", budgetLabel: "RETRY_ALLOWED", exhaustedTarget: "alg2_c_status_blocked", counter: "validatorRetryCountByInvocation", limit: "maxValidatorRetriesByTypedClass", deadline: "global C validation deadline", backoff: "typed evaluator backoff; retry only retryable invocation", exhaustionResults: ["BLOCKED"] },
  { id: "alg2_c_loop_full_revalidation", from: "alg2_c_revalidation_request", to: "alg2_c_va000", budgetLabel: "REVALIDATE_FULL_C", exhaustedTarget: "alg2_c_status_blocked", counter: "repairPartialLimitsRebaseValidationCount", limit: "policy max full C revalidations", deadline: "global C decision deadline", backoff: "head-churn and repair no-gain backoff", exhaustionResults: ["BLOCKED", "PREVIEW_READY"] },
  { id: "alg2_c_loop_value_reauthorization", from: "alg2_c_value_reauth_budget", to: "alg2_c_value_policy", budgetLabel: "REAUTHORIZED", exhaustedTarget: "alg2_c_status_blocked", counter: "valueReauthorizationCount", limit: "maxValueReauthorizations", deadline: "selection deadline", backoff: "authority refresh backoff", exhaustionResults: ["BLOCKED"] },
  { id: "alg2_c_loop_cas_reload", from: "alg2_c_cas_reload_budget", to: "alg2_c_cm020", budgetLabel: "RETRY_ALLOWED", exhaustedTarget: "alg2_c_status_indeterminate", counter: "casReloadCount", limit: "maxCommitHeadReloads", deadline: "commit permit deadline", backoff: "canonical-head churn backoff", exhaustionResults: ["INDETERMINATE"] },
  { id: "alg2_c_loop_permit_recheck", from: "alg2_c_permit_lookup", to: "alg2_c_cm090", budgetLabel: "PERMIT_ACQUIRED_RECHECK", exhaustedTarget: "alg2_c_status_indeterminate", counter: "permitRecheckCount", limit: "maxPermitRechecks", deadline: "commit permit deadline", backoff: "permit-state reconciliation backoff", exhaustionResults: ["INDETERMINATE"] },
  { id: "alg2_c_loop_persist_same_key", from: "alg2_c_persist_retry_budget", to: "alg2_c_cm090", budgetLabel: "RETRY_SAME_PERMIT_KEY", exhaustedTarget: "alg2_c_status_failed_no_commit", counter: "definitelyNotPersistedRetryCount", limit: "maxSamePermitPersistenceRetries", deadline: "commit reconciliation deadline", backoff: "store-specific bounded persistence backoff", exhaustionResults: ["FAILED_NO_COMMIT"] },
  { id: "alg2_c_loop_reconcile_authoritative_lookup", from: "alg2_c_reconcile_retry_budget", to: "alg2_c_transaction_lookup", budgetLabel: "RETRY_AUTHORITATIVE_LOOKUP", exhaustedTarget: "alg2_c_status_indeterminate", counter: "indeterminateReconciliationLookupCount", limit: "maxIndeterminateReconciliationLookups", deadline: "commit reconciliation deadline", backoff: "authoritative transaction lookup backoff", exhaustionResults: ["INDETERMINATE"] },
]);

export function exactCDecision(graph, id, pairs, code, issues) {
  if (!exactGuardTargetMultiplicity(graph.outgoing.get(id) ?? [], pairs)) {
    issues.push(issue(code, id));
  }
}

export function exactTupleMultiplicity(actual, expected) {
  const canonical = (tuples) => tuples.map((tuple) => JSON.stringify(tuple)).sort();
  return JSON.stringify(canonical(actual)) === JSON.stringify(canonical(expected));
}

export function validateCIntegration(graph, manifest) {
  const issues = [];
  const c = manifest.decisionCommitEngine;
  if (!c) return [issue("C_MANIFEST_MISSING", "decisionCommitEngine")];
  const calls = graph.outgoing.get("alg2_m_call_c") ?? [];
  if (calls.length !== 1 || calls[0].to !== "alg2_c_va000" || calls[0].guard !== "dispatch DecisionRequest") {
    issues.push(issue("C_M_CALL_BYPASS", "alg2_m_call_c"));
  }
  if (graph.byId.has("alg2_e_m_call_c_result")) issues.push(issue("C_M_CALL_BYPASS", "placeholder shortcut remains"));
  if ((manifest.entries ?? []).includes("alg2_c_va000")) issues.push(issue("C_ENTRY_EXTERNAL_MANIFEST", "alg2_c_va000"));

  const approvedIngress = [
    ["alg2_m_call_c", "alg2_c_va000", "dispatch DecisionRequest"],
    ["alg2_m_resumable_c", "alg2_c_manual_resume_command", "RESUME_MANUAL_REVIEW"],
    ["alg2_m_resumable_c", "alg2_c_value_policy", "RESUME_VALUE_POLICY"],
    ["alg2_m_resumable_c", "alg2_c_approval_command", "RESUME_APPROVAL"],
    ["alg2_async_cancel_before", "alg2_c_status_cancelled_no_commit", "AUTHORITATIVE_CANCELLED_NO_COMMIT"],
    ["alg2_async_cancel_during", "alg2_c_cancel_after_permit_reconcile", "COMMITTING_RECONCILING_RESUME"],
    ["alg2_async_cancel_after", "alg2_c_status_committed", "AUTHORITATIVE_COMMITTED_ROLLBACK_OFFERED"],
  ];
  const actualIngress = graph.edges
    .filter((edge) => !edge.from.startsWith("alg2_c_") && edge.to.startsWith("alg2_c_"))
    .map((edge) => [edge.from, edge.to, edge.guard]);
  if (!exactTupleMultiplicity(actualIngress, approvedIngress)) {
    issues.push(issue("C_BOUNDARY_INGRESS", "fixed M/async/resume allowlist"));
  }
  if (JSON.stringify(c.approvedIngress ?? []) !== JSON.stringify(approvedIngress)) {
    issues.push(issue("C_BOUNDARY_INGRESS", "manifest approved ingress drift"));
  }

  const expectedReturns = TASK5_RESULTS.map(([id, guard]) => [guard, "alg2_m_result_gate", id]);
  const actualReturns = (graph.incoming.get("alg2_m_result_gate") ?? [])
    .filter((edge) => edge.from.startsWith("alg2_c_result_"));
  if (actualReturns.length !== 8) issues.push(issue("C_RESULT_CONTRACT", `returns:${actualReturns.length}/8`));
  for (const [id, guard] of TASK5_RESULTS) {
    const incoming = graph.incoming.get(id) ?? [];
    const outgoing = graph.outgoing.get(id) ?? [];
    if (
      incoming.length !== 1 || incoming[0].from !== "alg2_c_result_router" || incoming[0].guard !== guard ||
      outgoing.length !== 1 || outgoing[0].to !== "alg2_m_result_gate" || outgoing[0].guard !== guard
    ) issues.push(issue("C_RESULT_CONTRACT", id));
  }
  const statusPairs = TASK5_RESULTS.map(([id, guard]) => [guard, "alg2_c_result_freeze", id.replace("alg2_c_result_", "alg2_c_status_")]);
  for (const [, target, statusId] of statusPairs) {
    const outgoing = graph.outgoing.get(statusId) ?? [];
    if (outgoing.length !== 1 || outgoing[0].to !== target) issues.push(issue("C_RESULT_FREEZE_TOPOLOGY", statusId));
  }
  const freezeOutgoing = graph.outgoing.get("alg2_c_result_freeze") ?? [];
  if (freezeOutgoing.length !== 1 || freezeOutgoing[0].to !== "alg2_c_result_router" || freezeOutgoing[0].guard !== "frozen authoritative DecisionResult") {
    issues.push(issue("C_RESULT_FREEZE_TOPOLOGY", "freeze->router"));
  }
  exactCDecision(graph, "alg2_c_result_router", TASK5_RESULTS.map(([id, guard]) => [guard, id]), "C_RESULT_FREEZE_TOPOLOGY", issues);
  const declared = JSON.stringify(c.results ?? []);
  if (declared !== JSON.stringify(TASK5_RESULTS)) issues.push(issue("C_RESULT_CONTRACT", "manifest result algebra drift"));
  if (expectedReturns.length !== 8) issues.push(issue("C_RESULT_CONTRACT", "internal result cardinality"));
  return issues;
}

export function validateCBarrier(graph, manifest) {
  const issues = [];
  const c = manifest.decisionCommitEngine;
  const expectedIds = TASK5_VALIDATORS.map(([id]) => id);
  if (JSON.stringify(c.requiredValidatorIds ?? []) !== JSON.stringify(expectedIds)) {
    issues.push(issue("C_VALIDATOR_CONTRACT", "manifest validator IDs"));
  }
  const incoming = graph.incoming.get("alg2_c_validation_barrier") ?? [];
  if (incoming.length !== 13) issues.push(issue("C_BARRIER_CARDINALITY", `${incoming.length}/13`));
  const sources = incoming.map((edge) => edge.from).sort();
  if (JSON.stringify(sources) !== JSON.stringify([...expectedIds].sort()) || new Set(sources).size !== 13) {
    issues.push(issue("C_BARRIER_CARDINALITY", "exact validator source multiset"));
  }
  for (const [id, family] of TASK5_VALIDATORS) {
    const label = graph.nodes.get(id)?.label ?? "";
    for (const token of [family, "PASS", "FAIL", "SKIPPED", "UNKNOWN", "ERROR", "evidence", "retryCount"]) {
      if (!label.includes(token)) issues.push(issue("C_VALIDATOR_CONTRACT", `${id}:${token}`));
    }
    const results = incoming.filter((edge) => edge.from === id);
    if (results.length !== 1 || !/^terminal CheckExecutionResult \d{2}$/.test(results[0].guard)) {
      issues.push(issue("C_VALIDATOR_CONTRACT", `${id}:terminal result edge`));
    }
  }
  exactCDecision(graph, "alg2_c_coverage", [
    ["COMPLETE", "alg2_c_ev010"], ["REQUIRED_FAIL", "alg2_c_status_blocked"],
    ["REQUIRED_SKIPPED", "alg2_c_validator_retry_budget"], ["REQUIRED_UNKNOWN", "alg2_c_validator_retry_budget"],
    ["REQUIRED_ERROR", "alg2_c_validator_retry_budget"], ["REQUIRED_TIMEOUT", "alg2_c_validator_retry_budget"],
    ["REQUIRED_MISSING", "alg2_c_validator_retry_budget"],
  ], "C_COVERAGE_TOPOLOGY", issues);
  // A bounded retry may eventually produce a fresh COMPLETE result. The exact
  // outgoing topology above is the immutable safety boundary: no incomplete
  // aggregate proceeds directly to eligibility.
  return issues;
}

export function validateCSafetyTopology(graph) {
  const issues = [];
  exactCDecision(graph, "alg2_c_va021", [
    ["NOT_NEEDED", "alg2_c_snapshot"], ["MIGRATED", "alg2_c_snapshot"],
    ["UNSUPPORTED", "alg2_c_status_blocked"], ["LOSSY_REQUIRES_REVIEW", "alg2_c_status_preview_ready"],
    ["ERROR", "alg2_c_status_failed_no_commit"],
  ], "C_MIGRATION_TOPOLOGY", issues);
  exactCDecision(graph, "alg2_c_impact", [
    ["MATCH", "alg2_c_required_constructs"], ["WIDER_WITHIN_GRANT", "alg2_c_required_constructs"],
    ["OUTSIDE_GRANT", "alg2_c_status_blocked"], ["RESOLVER_DIVERGENCE", "alg2_c_status_failed_no_commit"],
    ["INDETERMINATE", "alg2_c_status_indeterminate"],
  ], "C_IMPACT_TOPOLOGY", issues);
  exactCDecision(graph, "alg2_c_evaluator_registry", [
    ["RESOLVED", "alg2_c_validation_dag"], ["REQUIRED_MISSING", "alg2_c_status_blocked"],
    ["VERSION_MISMATCH", "alg2_c_status_blocked"], ["UNCALIBRATED", "alg2_c_status_blocked"],
  ], "C_EVALUATOR_REGISTRY_TOPOLOGY", issues);
  exactCDecision(graph, "alg2_c_preflight", [
    ["CURRENT", "alg2_c_snapshot"], ["STALE_OR_SUPERSEDED", "alg2_c_status_conflict_open"],
    ["CANCELLED", "alg2_c_status_cancelled_no_commit"], ["UNAUTHORIZED", "alg2_c_status_blocked"],
    ["DEPENDENCY_CHANGED", "alg2_m_call_a"], ["CANDIDATE_NOT_FROZEN", "alg2_c_status_blocked"],
    ["INTEGRITY_MISMATCH", "alg2_c_status_failed_no_commit"], ["UNSUPPORTED_SCHEMA", "alg2_c_va021"],
  ], "C_PREFLIGHT_TOPOLOGY", issues);
  exactCDecision(graph, "alg2_c_review_outcome", [
    ["PASS", "alg2_c_review_binding"], ["FAIL", "alg2_c_status_failed_no_commit"],
    ["TIE", "alg2_c_awaiting_manual_review"], ["UNCERTAIN", "alg2_c_awaiting_manual_review"],
    ["ABSTAIN", "alg2_c_awaiting_manual_review"], ["MISSING", "alg2_c_awaiting_manual_review"],
    ["STALE_HASH", "alg2_c_awaiting_manual_review"], ["UNAUTHORIZED", "alg2_c_awaiting_manual_review"],
    ["EXPIRED", "alg2_c_awaiting_manual_review"], ["CANCELLED", "alg2_async_cancel"],
    ["TIMEOUT", "alg2_c_awaiting_manual_review"],
  ], "C_REVIEW_OUTCOME_TOPOLOGY", issues);
  exactCDecision(graph, "alg2_c_ev020", [
    ["CLEAR", "alg2_c_review_requirement"], ["CIRCULAR", "alg2_c_review_requirement"],
    ["CONFLICTING", "alg2_c_review_requirement"], ["UNCALIBRATED", "alg2_c_review_requirement"],
    ["NO_INDEPENDENT_ORACLE", "alg2_c_review_requirement"],
  ], "C_ORACLE_TOPOLOGY", issues);
  exactCDecision(graph, "alg2_c_review_binding", [
    ["VALID", "alg2_c_ev030"], ["STALE_HASH", "alg2_c_status_blocked"],
    ["UNAUTHORIZED", "alg2_c_status_blocked"], ["EXPIRED", "alg2_c_status_blocked"],
  ], "C_REVIEW_BINDING_BYPASS", issues);
  exactCDecision(graph, "alg2_c_manual_resume_command", [
    ["DECIDE", "alg2_c_review_binding"], ["REJECT", "alg2_c_status_rejected"],
    ["STEER", "alg2_m_intent"], ["CANCEL", "alg2_async_cancel"],
    ["TIMEOUT", "alg2_c_awaiting_manual_review"], ["REAUTHORIZE", "alg2_c_review_binding"],
  ], "C_MANUAL_RESUME_TOPOLOGY", issues);
  exactCDecision(graph, "alg2_c_post_gate_context", [
    ["ORIGINAL_PASS", "alg2_c_eligibility"], ["ORIGINAL_REPAIRABLE", "alg2_c_repair_eligibility"],
    ["REPAIR_CHILD_PASS", "alg2_c_repair_compare"], ["REPAIR_CHILD_REPAIRABLE", "alg2_c_repair_compare"],
  ], "C_REPAIR_CHILD_ORDER", issues);
  exactCDecision(graph, "alg2_c_ev030", [
    ["PASS", "alg2_c_post_gate_context"], ["REPAIRABLE_HARD_FAIL", "alg2_c_post_gate_context"],
    ["INELIGIBLE_HARD_FAIL", "alg2_c_status_blocked"], ["BLOCKING_REVIEW", "alg2_c_awaiting_manual_review"],
  ], "C_HARD_GATE_TOPOLOGY", issues);
  exactCDecision(graph, "alg2_c_repair_eligibility", [
    ["ELIGIBLE", "alg2_c_repair_minimal"], ["INELIGIBLE", "alg2_c_status_blocked"],
  ], "C_REPAIR_SAFETY", issues);
  exactCDecision(graph, "alg2_c_repair_compare", [
    ["STRICT_IMPROVEMENT_NO_REGRESSION", "alg2_c_eligibility"], ["NO_GAIN", "alg2_c_status_preview_ready"],
    ["REGRESSION", "alg2_c_status_blocked"], ["OSCILLATION", "alg2_c_status_blocked"],
    ["SCOPE_GROWTH", "alg2_c_status_blocked"], ["BUDGET_EXHAUSTED", "alg2_c_status_blocked"],
    ["RISK_INCREASE", "alg2_c_status_blocked"], ["AESTHETIC_ONLY_CRITIQUE", "alg2_c_status_preview_ready"],
  ], "C_REPAIR_SAFETY", issues);
  exactCDecision(graph, "alg2_c_repair_budget", [
    ["WITHIN_BUDGET", "alg2_c_repair_child"], ["EXHAUSTED", "alg2_c_status_blocked"],
  ], "C_REPAIR_BUDGET_TOPOLOGY", issues);
  exactCDecision(graph, "alg2_c_cardinality", [
    ["ZERO", "alg2_c_status_blocked"], ["ONE", "alg2_c_selection_binding"], ["MANY", "alg2_c_pareto"],
  ], "C_CARDINALITY_TOPOLOGY", issues);
  exactCDecision(graph, "alg2_c_pareto", [
    ["ONE_NONDOMINATED", "alg2_c_selection_binding"], ["MANY_NONDOMINATED", "alg2_c_pairwise"],
    ["NEED_VALUE_POLICY", "alg2_c_value_policy_request"],
  ], "C_PARETO_TOPOLOGY", issues);
  exactCDecision(graph, "alg2_c_pairwise", [
    ["SELECTED", "alg2_c_selection_binding"], ["TIE", "alg2_c_value_policy_request"],
    ["UNCERTAIN", "alg2_c_value_policy_request"], ["ABSTAIN", "alg2_c_value_policy_request"],
    ["NEED_VALUE_POLICY", "alg2_c_value_policy_request"],
  ], "C_PAIRWISE_TOPOLOGY", issues);
  exactCDecision(graph, "alg2_c_value_policy", [
    ["SELECT", "alg2_c_selection_binding"], ["STEER", "alg2_m_intent"],
    ["REJECT", "alg2_c_status_rejected"], ["CANCEL", "alg2_async_cancel"],
    ["TIMEOUT", "alg2_c_value_policy_request"], ["REAUTHORIZE", "alg2_c_value_reauth_budget"],
  ], "C_VALUE_POLICY_TOPOLOGY", issues);
  exactCDecision(graph, "alg2_c_rp050", [
    ["ALLOWED", "alg2_c_repair_budget"], ["SAME_MODEL_SELF_POLISH", "alg2_c_status_blocked"],
    ["HIDDEN_SCALAR_COMPENSATION", "alg2_c_status_blocked"], ["CONTENT_FUNCTION_REMOVAL", "alg2_c_status_blocked"],
    ["IDENTITY_LAUNDERING", "alg2_c_status_blocked"], ["OUT_OF_GRANT_GROWTH", "alg2_c_status_blocked"],
    ["RISK_WIDENING", "alg2_c_status_blocked"],
  ], "C_RP050_TOPOLOGY", issues);
  exactCDecision(graph, "alg2_c_partial_closure", [
    ["DEPENDENCY_CLOSED", "alg2_c_partial_candidate"], ["NOT_CLOSED", "alg2_c_status_preview_ready"],
    ["IMPACT_CHANGED", "alg2_c_status_preview_ready"], ["EMPTY", "alg2_c_status_preview_ready"],
  ], "C_PARTIAL_CLOSURE_TOPOLOGY", issues);
  exactCDecision(graph, "alg2_c_preview_command", [
    ["ACCEPT_ALL", "alg2_c_approval_requirements"], ["ACCEPT_PARTIAL", "alg2_c_partial_closure"],
    ["REJECT", "alg2_c_status_rejected"], ["STEER", "alg2_m_intent"],
    ["CANCEL", "alg2_async_cancel"], ["TAKE_OVER", "alg2_c_awaiting_manual_review"],
  ], "C_PREVIEW_COMMAND_TOPOLOGY", issues);
  exactCDecision(graph, "alg2_c_approval_requirements", [
    ["NOT_REQUIRED", "alg2_c_ap_gate"], ["REQUIRED", "alg2_c_approval_request"], ["FORBIDDEN", "alg2_c_status_blocked"],
  ], "C_APPROVAL_REQUIREMENTS_TOPOLOGY", issues);
  exactCDecision(graph, "alg2_c_approval_command", [
    ["APPROVE", "alg2_c_ap_gate"], ["REJECT", "alg2_c_status_rejected"],
    ["APPROVE_WITH_LIMITS", "alg2_c_limited_transaction"], ["EXPIRE", "alg2_c_status_blocked"],
    ["REVOKE", "alg2_c_status_blocked"], ["CANCEL", "alg2_async_cancel"],
  ], "C_APPROVAL_COMMAND_TOPOLOGY", issues);
  exactCDecision(graph, "alg2_c_ap_gate", [
    ["CURRENT_VALID", "alg2_c_cm020"], ["STALE", "alg2_c_status_blocked"],
    ["UNAUTHORIZED", "alg2_c_status_blocked"], ["EXPIRED", "alg2_c_status_blocked"], ["REVOKED", "alg2_c_status_blocked"],
  ], "C_APPROVAL_GATE_TOPOLOGY", issues);
  for (const [from, edgeId] of [
    ["alg2_c_partial_candidate", "alg2_e_c_partial_revalidate"],
    ["alg2_c_limited_transaction", "alg2_e_c_limits_revalidate"],
    ["alg2_c_safe_rebase", "alg2_e_c_safe_rebase_revalidate"],
    ["alg2_c_repair_child", "alg2_e_c_repair_child_revalidate"],
  ]) {
    const outgoing = graph.outgoing.get(from) ?? [];
    if (outgoing.length !== 1 || outgoing[0].id !== edgeId || outgoing[0].to !== "alg2_c_revalidation_request") {
      issues.push(issue("C_REVALIDATION_BYPASS", from));
    }
  }
  exactCDecision(graph, "alg2_c_cm040", [
    ["UNCHANGED", "alg2_c_cm000"], ["NONNORMATIVE_ALLOWED", "alg2_c_cm000"],
    ["DISJOINT_SAFE", "alg2_c_safe_rebase"], ["OVERLAP_UNSAFE", "alg2_c_conflict_workspace"],
    ["AUTHORITY_OR_POLICY_CHANGED", "alg2_m_call_a"], ["SEMANTIC_UNCERTAINTY", "alg2_c_conflict_workspace"],
    ["INDETERMINATE", "alg2_c_status_indeterminate"],
  ], "C_CONCURRENCY_TOPOLOGY", issues);
  exactCDecision(graph, "alg2_c_cm000", [
    ["HIT", "alg2_c_prior_result_verify"], ["IN_FLIGHT", "alg2_c_inflight_observe"], ["MISS", "alg2_c_cm030"],
  ], "C_IDEMPOTENCY_TOPOLOGY", issues);
  if (isReachable(graph, "alg2_c_prior_result_verify", "alg2_c_cm100") || isReachable(graph, "alg2_c_inflight_observe", "alg2_c_cm100")) {
    issues.push(issue("C_IDEMPOTENCY_TOPOLOGY", "HIT/IN_FLIGHT reaches CM100"));
  }
  exactCDecision(graph, "alg2_c_cm030", [
    ["CURRENT", "alg2_c_cm090"], ["CANCELLED", "alg2_async_cancel"],
    ["SUPERSEDED", "alg2_c_status_conflict_open"], ["GRANT_REVOKED", "alg2_c_status_blocked"],
    ["POLICY_CHANGED", "alg2_c_status_blocked"], ["APPROVAL_INVALID", "alg2_c_status_blocked"],
    ["HASH_CHANGED", "alg2_c_status_conflict_open"], ["READSET_CHANGED", "alg2_c_status_conflict_open"],
    ["EXPIRED", "alg2_c_status_blocked"], ["INDETERMINATE", "alg2_c_status_indeterminate"],
  ], "C_FENCE_TOPOLOGY", issues);
  exactCDecision(graph, "alg2_c_cm090", [
    ["PERMIT_ACQUIRED", "alg2_c_cm100"], ["CAS_MISMATCH", "alg2_c_cas_reload_budget"],
    ["DENIED", "alg2_c_status_blocked"], ["UNKNOWN", "alg2_c_permit_lookup"],
  ], "C_PERMIT_TOPOLOGY", issues);
  exactCDecision(graph, "alg2_c_cas_reload_budget", [
    ["RETRY_ALLOWED", "alg2_c_cm020"], ["EXHAUSTED", "alg2_c_status_indeterminate"],
  ], "C_CAS_RELOAD_BUDGET", issues);
  exactCDecision(graph, "alg2_c_permit_lookup", [
    ["PERMIT_ACQUIRED_RECHECK", "alg2_c_cm090"], ["FOUND_NOT_ACQUIRED", "alg2_c_status_failed_no_commit"],
    ["STILL_INDETERMINATE", "alg2_c_status_indeterminate"],
  ], "C_PERMIT_LOOKUP_TOPOLOGY", issues);
  exactCDecision(graph, "alg2_c_persistence", [
    ["PERSISTED", "alg2_c_read_after_write"], ["ALREADY_PERSISTED", "alg2_c_read_after_write"],
    ["DEFINITELY_NOT_PERSISTED", "alg2_c_persist_retry_budget"], ["UNKNOWN", "alg2_c_transaction_lookup"],
  ], "C_PERSISTENCE_TOPOLOGY", issues);
  exactCDecision(graph, "alg2_c_read_after_write", [
    ["MATCH", "alg2_c_status_committed"], ["MISMATCH", "alg2_c_reconciliation"], ["UNAVAILABLE", "alg2_c_reconciliation"],
  ], "C_PERSISTENCE_TOPOLOGY", issues);
  exactCDecision(graph, "alg2_c_reconciliation", [
    ["FOUND_COMMITTED", "alg2_c_status_committed"], ["FOUND_NOT_COMMITTED", "alg2_c_status_failed_no_commit"],
    ["STILL_INDETERMINATE", "alg2_c_reconcile_retry_budget"],
  ], "C_PERSISTENCE_TOPOLOGY", issues);
  exactCDecision(graph, "alg2_c_reconcile_retry_budget", [
    ["RETRY_AUTHORITATIVE_LOOKUP", "alg2_c_transaction_lookup"], ["EXHAUSTED", "alg2_c_status_indeterminate"],
  ], "C_RECONCILIATION_RETRY_TOPOLOGY", issues);
  exactCDecision(graph, "alg2_c_cancel_after_permit_reconcile", [
    ["EXACT_TRANSACTION_IDEMPOTENCY_LOOKUP", "alg2_c_transaction_lookup"],
  ], "C_CANCEL_AFTER_PERMIT_TOPOLOGY", issues);
  const cancelCommandIds = ["alg2_e_c_review_cancelled", "alg2_e_c_value_cancel", "alg2_e_c_preview_cancel", "alg2_e_c_approval_command_cancel", "alg2_e_c_manual_resume_cancel"];
  for (const edgeId of cancelCommandIds) {
    const edge = graph.edges.find((candidate) => candidate.id === edgeId);
    if (!edge || edge.to !== "alg2_async_cancel" || edge.guard !== "CANCEL" && edge.guard !== "CANCELLED") {
      issues.push(issue("C_CANCEL_OWNERSHIP", edgeId));
    }
  }
  const cm100Ingress = graph.incoming.get("alg2_c_cm100") ?? [];
  if (cm100Ingress.length !== 1 || cm100Ingress[0].from !== "alg2_c_cm090" || cm100Ingress[0].guard !== "PERMIT_ACQUIRED") {
    issues.push(issue("C_CM100_INGRESS", "only CM090.PERMIT_ACQUIRED"));
  }
  if (isReachable(graph, "alg2_async_cancel_during", "alg2_c_status_cancelled_no_commit")) {
    issues.push(issue("C_CANCEL_AFTER_PERMIT_NO_COMMIT", "after-permit cancellation reaches CANCELLED_NO_COMMIT"));
  }
  const committedIncoming = graph.incoming.get("alg2_c_status_committed") ?? [];
  if (!exactGuardTargetMultiplicity(committedIncoming.map((edge) => ({ ...edge, to: edge.from })), [
    ["MATCH", "alg2_c_read_after_write"], ["FOUND_COMMITTED", "alg2_c_reconciliation"],
    ["AUTHORITATIVE_COMMITTED_ROLLBACK_OFFERED", "alg2_async_cancel_after"],
  ])) issues.push(issue("C_COMMITTED_BEFORE_VERIFY", "committed ingress"));
  return issues;
}

export function validateCCommitAndDominance(graph, manifest) {
  const issues = [];
  const cm100s = [...graph.nodes.keys()].filter((id) => id.includes("cm100"));
  if (cm100s.length !== 1 || cm100s[0] !== "alg2_c_cm100") issues.push(issue("C_CANONICAL_OWNER", cm100s.join(",")));
  const label = graph.nodes.get("alg2_c_cm100")?.label ?? "";
  const atomicTokens = ["canonical design version/head", "transaction/idempotency record", "CANONICAL_COMMIT_PERSISTED audit/event", "idempotent outbox"];
  for (const token of [...atomicTokens, "NEVER emits M RunOutcome"]) {
    if (!label.includes(token)) issues.push(issue("C_ATOMIC_CONTRACT", token));
  }
  for (const element of graph.byId.values()) {
    if (element.type !== "text") continue;
    const containerId = element.containerId ?? element.id;
    const container = graph.byId.get(containerId);
    const isCText = containerId.startsWith("alg2_c_") || (
      container?.type === "arrow" &&
      (container.startBinding?.elementId?.startsWith("alg2_c_") || container.endBinding?.elementId?.startsWith("alg2_c_"))
    );
    if (!isCText) continue;
    const id = element.id;
    const text = element.text ?? "";
    const claimsCanonicalMutation = /\b(?:canonical\s+(?:mutation|write)|(?:mutation|write)\s+canonical|writes?\s+canonical|persist(?:s|ing)?\s+canonical|canonical\s+datastore\s+write)\b/i.test(text);
    const claimsAtomicContract = atomicTokens.every((token) => text.includes(token));
    const explicitlyForbidsCanonicalMutation = /\b(?:no|never|cannot|must not|without|forbid(?:den)?)\b[^.\n]{0,80}\bcanonical\s+(?:mutation|write)\b/i.test(text);
    const explicitlyForbidsScalarCompensation = /\b(?:no|never|cannot|must not|without|forbid(?:den)?)\b[^.\n]{0,80}(?:\boverallScore\b|hidden scalar compensation)/i.test(text);
    const explicitlyForbidsCFinalRunOutcome = /\bC\s+(?:never\s+emits?|does\s+not\s+emit|must\s+not\s+emit|cannot\s+emit)\s+(?:the\s+)?final\s+RunOutcome\b/i.test(text);
    const affirmsMSoleFinalOwner = /\bM\s+(?:remains|is)\s+the\s+sole\s+(?:terminal\s+)?owner\b/i.test(text);
    const preservesCM100NegativeContract = containerId === "alg2_c_cm100" && /\bNEVER\s+emits\s+M\s+RunOutcome\b/.test(text);
    const claimsPositiveCFinalRunOutcome =
      /\bC\s+(?:(?:will|can|may|shall|must|does)\s+)?(?:emit(?:s|ted|ting)?|own(?:s|ed|ing)?|produc(?:e|es|ed|ing)|return(?:s|ed|ing)?|finaliz(?:e|es|ed|ing))\s+(?:(?:a|an|the)\s+)?(?:final\s+)?RunOutcome\b/i.test(text) ||
      /\b(?:the\s+)?final\s+RunOutcome\s+(?:is|was|will\s+be)\s+(?:emitted|owned|produced|returned|finalized)\s+by\s+C\b/i.test(text) ||
      /\bC\s+(?:is|remains|becomes)\s+(?:the\s+)?(?:sole\s+)?(?:terminal\s+)?owner\s+of\s+(?:the\s+)?final\s+RunOutcome\b/i.test(text) ||
      /\bC\s+(?:is|remains|becomes)\s+(?:the\s+)?final\s+RunOutcome\s+owner\b/i.test(text);
    if (containerId !== "alg2_c_cm100" && ((claimsCanonicalMutation && !explicitlyForbidsCanonicalMutation) || claimsAtomicContract)) {
      issues.push(issue("C_CANONICAL_OWNER", id));
    }
    if ((/\boverallScore\b/i.test(text) || /hidden scalar compensation/i.test(text)) && !explicitlyForbidsScalarCompensation) {
      issues.push(issue("C_SCALAR_COMPENSATION", id));
    }
    if (/\bRunOutcome\b/.test(text) && (claimsPositiveCFinalRunOutcome || (!preservesCM100NegativeContract && !(explicitlyForbidsCFinalRunOutcome && affirmsMSoleFinalOwner)))) {
      issues.push(issue("C_FINAL_OWNER_VIOLATION", id));
    }
    if (/\bM\s+terminal\s+owner\b/i.test(text)) {
      issues.push(issue("C_FINAL_OWNER_VIOLATION", id));
    }
  }
  for (const [id] of TASK5_RESULTS) {
    const resultLabel = graph.nodes.get(id)?.label ?? "";
    if (!/^DecisionResult\./.test(resultLabel) || /RunOutcome/.test(resultLabel)) {
      issues.push(issue("C_FINAL_OWNER_VIOLATION", id));
    }
  }
  const requiredDominators = [
    "alg2_c_preflight", "alg2_c_validation_barrier", "alg2_c_coverage", "alg2_c_ev030",
    "alg2_c_eligibility", "alg2_c_selection_binding", "alg2_c_preview_command", "alg2_c_ap_gate",
    "alg2_c_cm020", "alg2_c_cm040", "alg2_c_cm000", "alg2_c_cm030", "alg2_c_cm090",
  ];
  for (const gate of requiredDominators) {
    if (isCReachableWithout(graph, "alg2_c_va000", "alg2_c_cm100", gate)) issues.push(issue("C_GATE_DOMINANCE", gate));
  }
  if ((graph.outgoing.get("alg2_c_cm100") ?? []).some((edge) => edge.to === "alg2_m_terminal")) {
    issues.push(issue("C_FINAL_OWNER_VIOLATION", "CM100 emits M RunOutcome directly"));
  }
  if (manifest.decisionCommitEngine?.canonicalMutation !== "alg2_c_cm100") issues.push(issue("C_CANONICAL_OWNER", "manifest"));
  return issues;
}

export function validateCLoops(graph, manifest) {
  const issues = [];
  const c = manifest.decisionCommitEngine;
  const expectedIds = TASK5_LOOP_CONTRACTS.map((loop) => loop.id);
  if (JSON.stringify(c.loopIds ?? []) !== JSON.stringify(expectedIds)) issues.push(issue("C_LOOP_ID_SET_MISMATCH", "decisionCommitEngine.loopIds"));
  const actual = (manifest.loops ?? []).filter((loop) => loop.id.startsWith("alg2_c_"));
  const byId = new Map(actual.map((loop) => [loop.id, loop]));
  if (actual.length !== TASK5_LOOP_CONTRACTS.length) issues.push(issue("C_LOOP_CONTRACT_MISMATCH", "cardinality"));
  for (const loop of TASK5_LOOP_CONTRACTS) if (JSON.stringify(byId.get(loop.id)) !== JSON.stringify(loop)) issues.push(issue("C_LOOP_CONTRACT_MISMATCH", loop.id));
  const removed = new Set(TASK5_LOOP_CONTRACTS.map((loop) => `${loop.from}\u0000${loop.to}\u0000${loop.budgetLabel}`));
  const nodes = [...graph.nodes.keys()].filter((id) => id.startsWith("alg2_c_"));
  const adjacency = new Map(nodes.map((id) => [id, []]));
  for (const edge of graph.edges) {
    if (!adjacency.has(edge.from) || !adjacency.has(edge.to) || removed.has(`${edge.from}\u0000${edge.to}\u0000${edge.guard}`)) continue;
    adjacency.get(edge.from).push(edge.to);
  }
  const visiting = new Set();
  const visited = new Set();
  function cycle(node) {
    if (visiting.has(node)) return true;
    if (visited.has(node)) return false;
    visiting.add(node);
    for (const next of adjacency.get(node) ?? []) if (cycle(next)) return true;
    visiting.delete(node);
    visited.add(node);
    return false;
  }
  if (nodes.some((node) => cycle(node))) issues.push(issue("C_UNDECLARED_CYCLE", "C executable graph"));
  return issues;
}

export function validateDecisionCommitEngine(scene, graph, manifest) {
  const c = manifest.decisionCommitEngine;
  if (!c) return [issue("C_MANIFEST_MISSING", "decisionCommitEngine")];
  const cDecisions = manifest.decisions.filter((decision) => decision.id.startsWith("alg2_c_"));
  const cLoops = manifest.loops.filter((loop) => loop.id.startsWith("alg2_c_"));
  const geometryScene = geometryArrowScope(scene, (id) => id.startsWith("alg2_e_c_"));
  return [
    ...validateCIntegration(graph, manifest),
    ...validateCBarrier(graph, manifest),
    ...validateCSafetyTopology(graph),
    ...validateCCommitAndDominance(graph, manifest),
    ...validateCLoops(graph, manifest),
    ...validateDecisionGuards(graph, { decisions: cDecisions }),
    ...validateLoops(graph, { loops: cLoops }),
    ...validateArrowThroughNodes(geometryScene),
    ...validateMutuallyExclusiveArrowCrossings(geometryScene, graph),
  ];
}

export function validateNoBypassToCommit(graph, manifest) {
  const target = manifest.canonicalMutationNodes[0];
  const required = [
    "alg2_c_preflight",
    "alg2_c_validation_barrier",
    "alg2_c_coverage",
    "alg2_c_ev030",
    "alg2_c_eligibility",
    "alg2_c_selection_binding",
    "alg2_c_preview_command",
    "alg2_c_ap_gate",
    "alg2_c_cm020",
    "alg2_c_cm040",
    "alg2_c_cm000",
    "alg2_c_cm030",
    "alg2_c_cm090",
  ];
  const freshCEntry = manifest.decisionCommitEngine?.entry ?? "alg2_c_va000";
  return required.flatMap((gate) =>
    isCReachableWithout(graph, freshCEntry, target, gate)
      ? [issue("COMMIT_GATE_BYPASS", `required-dominator=${gate}`)]
      : [],
  );
}
