import { issue, task6ExactJsonEqual } from "./validate-algorithm-v0.2.core.mjs";
import { validateTask6ActualReachability } from "./validate-algorithm-v0.2.graph-theory.mjs";
import {
  validateTask6Boundaries,
  validateTask6LoopOracle,
  validateTask6PhysicalGraph,
  validateTask6SupportingSourceFamilies,
} from "./validate-algorithm-v0.2.graph-validation.mjs";
import { analyzeArrowThroughNodes, buildGraph } from "./validate-algorithm-v0.2.implementation.mjs";
import {
  task6MutationInvariant,
  validateTask6DecisionOracle,
} from "./validate-algorithm-v0.2.mutation-invariants.mjs";
import { TASK6_FAITHFUL_GRAPH_MUTATION_ORACLE, TASK6_MUTATION_SEMANTIC_ORACLE } from "./validate-algorithm-v0.2.oracles.generated.mjs";
import { validateTask6ScenePrimitives } from "./validate-algorithm-v0.2.scene-validation.mjs";

export const TASK6_FAITHFUL_GRAPH_MUTATION_NUMBERS = Object.freeze([
  2, 3, 8, 9, 10, 13, 14, 15, 16, 18, 19, 20, 21, 22, 23, 24, 25,
  26, 28, 29, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 45,
  46, 47, 48, 49, 50, 51, 52, 53, 55, 56, 57, 58, 59, 60,
  62, 63, 64, 65, 68, 71, 72, 73, 74, 75, 76, 77, 79, 81, 82, 83, 84, 87, 88, 89,
  91, 92, 93, 94, 95, 97, 98, 99, 100, 101, 103, 107, 111, 121, 122, 123,
  85, 90, 96, 120, 124, 126, 127, 128, 130, 139, 145, 146, 148, 165, 193, 221, 237,
]);

export function validateTask6GraphMutation(scene, manifest) {
  const graph = buildGraph(scene);
  return [
    ...(graph.rawSceneIssues ?? []),
    ...validateTask6DecisionOracle(graph, manifest),
    ...validateTask6LoopOracle(graph, manifest),
    ...validateTask6Boundaries(graph, manifest),
    ...validateTask6PhysicalGraph(graph, manifest),
  ];
}

export const TASK6_FAITHFUL_GRAPH_MUTATION_BY_NUMBER = new Map(
  TASK6_FAITHFUL_GRAPH_MUTATION_ORACLE,
);

export const TASK6_GRAPH_MUTATION_DIRECT_CODES = new Map([
  [2, "TASK6_EDGE_COUNT_MISMATCH"],
  [3, "TASK6_CLOSED_INGRESS_VIOLATION"],
  [92, "TASK6_MUTATION_092_MODEL_ONLY_PROPOSED_OR_DUPLICATE_LINEAGE_REACHING_CONFIRMED"],
  [121, "TASK6_NONDECISION_CONTRACT_MISMATCH"],
  [122, "TASK6_EDGE_ORDER_MISMATCH"],
  [123, "TASK6_SINK_HAS_EGRESS"],
  [148, "TASK6_MUTATION_148_CANCEL_DELIVERY_OR_TIMEOUT_DELIVERY_PROJECTING_A_DOMAIN"],
  [165, "TASK6_OWNED_SOURCE_UNREACHABLE"],
]);

export function task6FaithfulGraphMutationTarget(number) {
  if (number === 26) return "TASK6_GRAPH_NODE:alg2_rb_cm100";
  if (number === 55) return "TASK6_SCENE_GEOMETRY:alg2_mm_load_validate";
  if (number === 57) {
    return "TASK6_GRAPH_EDGE:alg2_mm_confirmation_retry_budget:EXHAUSTED_EXPIRE:alg2_mm_expiry_prepare=>ABSENT";
  }
  const attack = TASK6_FAITHFUL_GRAPH_MUTATION_BY_NUMBER.get(number);
  if (!attack) return undefined;
  const [kind, from, guard, oldTarget, newTarget] = attack;
  if (kind === "add") {
    return `TASK6_GRAPH_EDGE:${from}:${guard}:ABSENT=>${newTarget}`;
  }
  if (kind === "relabel") {
    return `TASK6_GRAPH_EDGE:${from}:${guard}=>${newTarget}:${oldTarget}`;
  }
  return `TASK6_GRAPH_EDGE:${from}:${guard}:${oldTarget}=>${newTarget ?? "ABSENT"}`;
}

export function task6GraphTupleCount(graph, from, guard, to) {
  return (graph.outgoing.get(from) ?? []).filter(
    (edge) => edge.guard === guard && edge.to === to,
  ).length;
}

export function task6SceneArrowTuple(scene, arrow) {
  const label = scene.elements.find(
    ({ containerId, type }) => type === "text" && containerId === arrow.id,
  );
  return [
    arrow.startBinding?.elementId,
    label?.originalText ?? label?.text,
    arrow.endBinding?.elementId,
  ];
}

export function task6AddLiteralBoundArrow(scene, { id, from, to, label }) {
  scene.elements.push(
    {
      id,
      type: "arrow",
      x: 0,
      y: 0,
      width: 10,
      height: 10,
      points: [[0, 0], [10, 10]],
      startBinding: { elementId: from },
      endBinding: { elementId: to },
    },
    {
      id: `${id}-label`,
      type: "text",
      x: 0,
      y: 0,
      width: 100,
      height: 20,
      text: label,
      originalText: label,
      containerId: id,
      fontFamily: 3,
      fontSize: 14,
      roughness: 0,
    },
  );
}

export function task6ApplyLiteralGraphMutation(scene, number, attack) {
  if (number === 26) {
    scene.elements.push({
      id: "alg2_rb_cm100",
      type: "rectangle",
      x: 0,
      y: 0,
      width: 160,
      height: 80,
      boundElements: [],
    });
    return;
  }
  if (number === 55) {
    const arrow = scene.elements.find(
      ({ id, points, type }) =>
        type === "arrow" &&
        id.startsWith("alg2_e_mm_") &&
        Array.isArray(points) &&
        points.length >= 2,
    );
    const shape = scene.elements.find(
      ({ id, type }) => id === "alg2_mm_load_validate" && type === "rectangle",
    );
    task6MutationInvariant(arrow && shape, `mutation ${number} geometry witness missing`);
    arrow.points.splice(1, 0, [
      shape.x + shape.width / 2 - arrow.x,
      shape.y + shape.height / 2 - arrow.y,
    ]);
    return;
  }
  if (number === 57) {
    const tuple = [
      "alg2_mm_confirmation_retry_budget",
      "EXHAUSTED_EXPIRE",
      "alg2_mm_expiry_prepare",
    ];
    const arrow = scene.elements.find(
      (element) =>
        element.type === "arrow" &&
        task6ExactJsonEqual(task6SceneArrowTuple(scene, element), tuple),
    );
    task6MutationInvariant(arrow, `mutation ${number} graph edge missing`);
    scene.elements.splice(scene.elements.indexOf(arrow), 1);
    const labelIndex = scene.elements.findIndex(
      ({ containerId }) => containerId === arrow.id,
    );
    task6MutationInvariant(labelIndex >= 0, `mutation ${number} graph label missing`);
    scene.elements.splice(labelIndex, 1);
    return;
  }
  task6MutationInvariant(attack, `mutation ${number} graph oracle missing`);
  const [kind, from, guard, oldTarget, newTarget] = attack;
  if (kind === "add") {
    task6AddLiteralBoundArrow(scene, {
      id: `alg2_e_task6_mutation_${number}`,
      from,
      to: newTarget,
      label: guard,
    });
    return;
  }
  const arrow = scene.elements.find(
    (element) =>
      element.type === "arrow" &&
      task6ExactJsonEqual(
        task6SceneArrowTuple(scene, element),
        [from, guard, oldTarget],
      ),
  );
  task6MutationInvariant(arrow, `mutation ${number} graph edge missing`);
  if (kind === "relabel") {
    const label = scene.elements.find(
      ({ containerId, type }) => type === "text" && containerId === arrow.id,
    );
    task6MutationInvariant(label, `mutation ${number} graph label missing`);
    label.text = newTarget;
    label.originalText = newTarget;
    return;
  }
  if (kind === "remove") {
    scene.elements.splice(scene.elements.indexOf(arrow), 1);
    const labelIndex = scene.elements.findIndex(
      ({ containerId }) => containerId === arrow.id,
    );
    task6MutationInvariant(labelIndex >= 0, `mutation ${number} graph label missing`);
    scene.elements.splice(labelIndex, 1);
    return;
  }
  task6MutationInvariant(kind === "retarget", `mutation ${number} graph op ${kind}`);
  arrow.endBinding.elementId = newTarget;
}

export function task6HasOnlyExactGraphMutation(scene, baselineScene, number, attack) {
  if (!baselineScene) return false;
  let expectedScene;
  try {
    expectedScene = structuredClone(baselineScene);
    task6ApplyLiteralGraphMutation(expectedScene, number, attack);
  } catch {
    return false;
  }
  return task6ExactJsonEqual(scene, expectedScene);
}

export function task6HasExactGraphMutation(scene, graph, number, attack) {
  if (number === 26) return graph.nodes.has("alg2_rb_cm100");
  if (number === 55) {
    return analyzeArrowThroughNodes(scene).some(
      ({ node }) => node === "alg2_mm_load_validate",
    );
  }
  if (number === 57) {
    return task6GraphTupleCount(
      graph,
      "alg2_mm_confirmation_retry_budget",
      "EXHAUSTED_EXPIRE",
      "alg2_mm_expiry_prepare",
    ) === 0;
  }
  if (!attack) return false;
  const [kind, from, guard, oldTarget, newTarget] = attack;
  if (kind === "add") {
    return task6GraphTupleCount(graph, from, guard, newTarget) === 1;
  }
  if (kind === "relabel") {
    return (
      task6GraphTupleCount(graph, from, guard, oldTarget) === 0 &&
      task6GraphTupleCount(graph, from, newTarget, oldTarget) === 1
    );
  }
  if (kind === "remove") {
    return task6GraphTupleCount(graph, from, guard, oldTarget) === 0;
  }
  return (
    kind === "retarget" &&
    task6GraphTupleCount(graph, from, guard, oldTarget) === 0 &&
    task6GraphTupleCount(graph, from, guard, newTarget) === 1
  );
}

export function task6GraphMutationUnderlyingMatch(findings, number, attack) {
  if (number === 26) {
    return findings.find(
      ({ code, detail }) => code === "TASK6_UNDECLARED_NODE" && detail === "alg2_rb_cm100",
    );
  }
  if (number === 55) {
    return findings.find(
      ({ code, detail }) =>
        code === "ARROW_THROUGH_UNRELATED_NODE" &&
        detail ===
          "alg2_e_mm_claim_result__claimed__lease_fence:alg2_mm_load_validate",
    );
  }
  if (number === 121) {
    return findings.find(
      ({ code, detail }) =>
        code === "TASK6_NONDECISION_CONTRACT_MISMATCH" &&
        detail === "alg2_mm_expiry_prepare",
    );
  }
  if (number === 123) {
    return findings.find(
      ({ code, detail }) =>
        code === "TASK6_SINK_HAS_EGRESS" && detail === "alg2_mm_paused_delivery",
    );
  }
  if (number === 165) {
    return findings.find(
      ({ code, detail }) =>
        code === "TASK6_OWNED_SOURCE_UNREACHABLE" &&
        detail.split(",").includes("alg2_mm_claim"),
    );
  }
  const source = number === 57
    ? "alg2_mm_confirmation_retry_budget"
    : attack?.[1];
  return findings.find(
    ({ code, detail }) =>
      code === "TASK6_PHYSICAL_SOURCE_CONTRACT_MISMATCH" && detail === source,
  );
}

export function validateTask6FaithfulGraphMutation(
  scene,
  manifest,
  number,
  options = {},
) {
  if (!TASK6_FAITHFUL_GRAPH_MUTATION_NUMBERS.includes(number)) {
    return [issue("TASK6_FAITHFUL_GRAPH_MUTATION_UNKNOWN", String(number))];
  }
  const attack = TASK6_FAITHFUL_GRAPH_MUTATION_BY_NUMBER.get(number);
  const graph = buildGraph(scene);
  if (!task6HasExactGraphMutation(scene, graph, number, attack)) {
    return [];
  }
  if (!options.baselineScene) {
    return [
      issue(
        "TASK6_MUTATION_BASELINE_REQUIRED",
        `${number}:${task6FaithfulGraphMutationTarget(number)}`,
      ),
    ];
  }
  if (!task6HasOnlyExactGraphMutation(
    scene,
    options.baselineScene,
    number,
    attack,
  )) {
    return [
      issue(
        "TASK6_MUTATION_OPERATOR_MISMATCH",
        `${number}:${task6FaithfulGraphMutationTarget(number)}`,
      ),
    ];
  }
  const recompute = options.recomputeGraph ?? ((candidateScene, candidateGraph, candidateManifest) => [
    ...validateTask6GraphMutation(candidateScene, candidateManifest),
    ...validateTask6SupportingSourceFamilies(candidateGraph, candidateManifest),
    ...validateTask6ActualReachability(candidateGraph, candidateManifest),
    ...(number === 55
      ? validateTask6ScenePrimitives(candidateScene, candidateGraph, candidateManifest)
      : []),
  ]);
  const underlying = recompute(scene, graph, manifest);
  const exactUnderlying = task6GraphMutationUnderlyingMatch(
    underlying,
    number,
    attack,
  );
  if (!exactUnderlying) {
    return [
      issue(
        "TASK6_MUTATION_TARGET_VALIDATOR_DID_NOT_REJECT",
        `${number}:${task6FaithfulGraphMutationTarget(number)}`,
      ),
    ];
  }
  const row = TASK6_MUTATION_SEMANTIC_ORACLE.find(
    (candidate) => candidate.number === number,
  );
  const code = number === 55
    ? "TASK6_SCENE_QUALITY_MISMATCH"
    : TASK6_GRAPH_MUTATION_DIRECT_CODES.get(number) ?? row?.expectedCode ??
      `TASK6_MUTATION_${String(number).padStart(3, "0")}_GRAPH_WITNESS`;
  return [issue(code, task6FaithfulGraphMutationTarget(number)), exactUnderlying];
}
