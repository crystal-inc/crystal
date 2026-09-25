import { issue, sha256Json } from "./validate-algorithm-v0.2.core.mjs";
import { task6CrossArrowGeometry } from "./validate-algorithm-v0.2.geometry.mjs";
import { task6PhysicalSourceContracts } from "./validate-algorithm-v0.2.physical-contracts.mjs";
import { SHAPES, validateRawSceneElementIds } from "./validate-algorithm-v0.2.implementation.mjs";
import { TASK6_RESULT_GATE_BASELINE_BINDINGS, TASK6_SCENE_CONTRACT } from "./validate-algorithm-v0.2.oracles.generated.mjs";
import {
  hasBoundElement,
  task6ArrowId,
  task6NodeId,
} from "./validate-algorithm-v0.2.scene-primitives.mjs";

const TASK7_EXTENSION_IDS = new Set([
  "alg2_contract_run",
  "alg2_contract_run-label",
  "alg2_contract_context",
  "alg2_contract_context-label",
  "alg2_contract_candidate",
  "alg2_contract_candidate-label",
  "alg2_contract_patch",
  "alg2_contract_patch-label",
  "alg2_contract_evaluation",
  "alg2_contract_evaluation-label",
  "alg2_contract_commit",
  "alg2_contract_commit-label",
  "alg2_contract_saga",
  "alg2_contract_saga-label",
  "alg2_invariants",
  "alg2_invariants-label",
  "alg2_observability",
  "alg2_observability-label",
]);

const TASK7_BRIDGE_TEXT = "RunOutcomeProjection.BRIDGE_PARTIAL\nfrom verified Task 6 resource truth";
const TASK6_BRIDGE_TEXT = "DecisionResult.BRIDGE_PARTIAL";
const TASK7_RUN_OUTCOME_TEXT = `RunOutcomeCode (terminal; exactly one)

COMMITTED | PREVIEW_READY | PARTIAL_VALID
REJECTED | ABSTAINED | CANCELLED_NO_COMMIT
CONFLICT_OPEN | BLOCKED | FAILED_NO_COMMIT
INDETERMINATE | BRIDGE_PARTIAL

Carries derivedCanonicalVersionChanged computed from CanonicalVersionTruth; boolean is not authoritative; result/candidate IDs;
conflict/diagnostic/review IDs; recovery options;
audit event IDs; optional resume command.
COMMITTED remains authoritative after persistence.`;
const TASK6_RUN_OUTCOME_TEXT = `RunOutcomeCode (terminal; exactly one)

COMMITTED | PREVIEW_READY | PARTIAL_VALID
REJECTED | ABSTAINED | CANCELLED_NO_COMMIT
CONFLICT_OPEN | BLOCKED | FAILED_NO_COMMIT
INDETERMINATE | BRIDGE_PARTIAL

Carries canonicalVersionChanged; result/candidate IDs;
conflict/diagnostic/review IDs; recovery options;
audit event IDs; optional resume command.
COMMITTED remains authoritative after persistence.`;
const TASK6_RAW_ORDERED_SHA256 = "3367380a5d0c3f71f176aa840f0616f6c9048b7ee497b60fd7b0bd16f0eb6612";
const TASK6_CANONICAL_SHA256 = "241ce29a3eae15cce8d80df98df327395de5b90124fdcb6ecd11322eb7d924f3";
const TASK6_ID_TYPE_SHA256 = "7b4b760fd904e5274bd040a39b297e871d7a542f708c1970c3a04ad9b6ba544b";
const TASK6_VOLATILE_HISTORY_FIELDS = ["version", "versionNonce", "updated"];
const TASK6_VOLATILE_HISTORY_ELEMENT_IDS = new Set([
  "alg2_zone_contracts",
  "alg2_m_out_bridge-label",
]);

function task6SceneSlice(scene, issues) {
  const presentIds = new Set(
    scene.elements
      .filter(({ id }) => TASK7_EXTENSION_IDS.has(id))
      .map(({ id }) => id),
  );
  const hasKnownExtension = presentIds.size > 0;
  const hasFullExtension = presentIds.size === TASK7_EXTENSION_IDS.size;
  if (hasKnownExtension && !hasFullExtension) {
    issues.push(issue(
      "TASK6_KNOWN_TASK7_EXTENSION_PARTIAL",
      `${presentIds.size}/${TASK7_EXTENSION_IDS.size}`,
    ));
  }

  const elements = scene.elements
    .filter(({ id }) => !TASK7_EXTENSION_IDS.has(id))
    .map((element) => structuredClone(element));
  const bridge = elements.find(({ id }) => id === "alg2_m_out_bridge-label");
  const runOutcome = elements.find(({ id }) => id === "alg2_run_outcome_contract-label");
  if (hasFullExtension) {
    if (
      !bridge ||
      bridge.text !== TASK7_BRIDGE_TEXT ||
      bridge.originalText !== TASK7_BRIDGE_TEXT
    ) {
      issues.push(issue(
        "TASK6_APPROVED_TASK7_OVERLAY_MISMATCH",
        "alg2_m_out_bridge-label",
      ));
    } else {
      bridge.text = TASK6_BRIDGE_TEXT;
      bridge.originalText = TASK6_BRIDGE_TEXT;
    }
    if (
      !runOutcome ||
      runOutcome.text !== TASK7_RUN_OUTCOME_TEXT ||
      runOutcome.originalText !== TASK7_RUN_OUTCOME_TEXT
    ) {
      issues.push(issue(
        "TASK6_APPROVED_TASK7_OVERLAY_MISMATCH",
        "alg2_run_outcome_contract-label",
      ));
    } else {
      runOutcome.text = TASK6_RUN_OUTCOME_TEXT;
      runOutcome.originalText = TASK6_RUN_OUTCOME_TEXT;
    }
  }
  return { elements, hasFullExtension, hasKnownExtension };
}

function normalizeTask6FullScene(elements, { stripVolatileHistory }) {
  return elements.map((element) => {
    const normalized = structuredClone(element);
    if (normalized.id === "alg2_zone_contracts") {
      normalized.width = 11600;
      normalized.height = 60560;
    }
    if (stripVolatileHistory && TASK6_VOLATILE_HISTORY_ELEMENT_IDS.has(normalized.id)) {
      for (const field of TASK6_VOLATILE_HISTORY_FIELDS) delete normalized[field];
    }
    return normalized;
  });
}

export function validateTask6BaselineImmutability(scene, manifest) {
  const issues = [];
  const task6Slice = task6SceneSlice(scene, issues);
  const task6Elements = task6Slice.elements;
  const manifestSceneContract = manifest?.task6Oracle?.sceneContract;
  if (!manifestSceneContract) {
    issues.push(issue("TASK6_SCENE_CONTRACT_MISSING", "task6Oracle.sceneContract"));
  } else if (sha256Json(manifestSceneContract) !== TASK6_SCENE_CONTRACT.manifestSha256) {
    issues.push(issue("TASK6_SCENE_CONTRACT_MISMATCH", "task6Oracle.sceneContract"));
  }
  const resultGate = task6Elements.find(({ id }) => id === "alg2_m_result_gate");
  const expectedTask6Binding = {
    id: TASK6_SCENE_CONTRACT.resultGateIngressId,
    type: "arrow",
  };
  const expectedBindings = [
    ...TASK6_RESULT_GATE_BASELINE_BINDINGS,
    expectedTask6Binding,
  ];

  if (!resultGate) {
    issues.push(issue("TASK6_RESULT_GATE_MISSING", "alg2_m_result_gate"));
  } else {
    const actualBindings = resultGate.boundElements ?? [];
    const actualBaselineBindings = actualBindings.slice(
      0,
      TASK6_RESULT_GATE_BASELINE_BINDINGS.length,
    );
    if (
      JSON.stringify(actualBaselineBindings) !==
      JSON.stringify(TASK6_RESULT_GATE_BASELINE_BINDINGS)
    ) {
      issues.push(
        issue(
          "TASK6_RESULT_GATE_BASELINE_BINDINGS_MISMATCH",
          "alg2_m_result_gate",
        ),
      );
    }
    if (JSON.stringify(actualBindings) !== JSON.stringify(expectedBindings)) {
      issues.push(
        issue(
          "TASK6_RESULT_GATE_TASK6_BINDING_MISMATCH",
          TASK6_SCENE_CONTRACT.resultGateIngressId,
        ),
      );
    }
  }

  const normalizedTask6Elements = normalizeTask6FullScene(task6Elements, {
    stripVolatileHistory: false,
  });
  const rawOrderedSha256 = sha256Json(normalizedTask6Elements);
  const canonicalSha256 = sha256Json(normalizeTask6FullScene(task6Elements, {
    stripVolatileHistory: true,
  }));
  const idTypeSha256 = sha256Json(task6Elements.map(({ id, type }) => ({ id, type })));
  if (canonicalSha256 !== TASK6_CANONICAL_SHA256) {
    issues.push(issue(
      "TASK6_CANONICAL_SCENE_IMMUTABILITY_MISMATCH",
      `${canonicalSha256}/${TASK6_CANONICAL_SHA256}`,
    ));
  }
  if (rawOrderedSha256 !== TASK6_RAW_ORDERED_SHA256 && canonicalSha256 !== TASK6_CANONICAL_SHA256) {
    issues.push(issue(
      "TASK6_RAW_SCENE_IMMUTABILITY_MISMATCH",
      `${rawOrderedSha256}/${TASK6_RAW_ORDERED_SHA256}`,
    ));
  }
  if (idTypeSha256 !== TASK6_ID_TYPE_SHA256) {
    issues.push(issue(
      "TASK6_ID_TYPE_ORDER_MISMATCH",
      `${idTypeSha256}/${TASK6_ID_TYPE_SHA256}`,
    ));
  }

  const baselineElements = task6Elements
    .filter(
      ({ id }) =>
        id === "alg2_m_result_gate" || (!task6NodeId(id) && !task6ArrowId(id)),
    )
    .map((element) => {
      const normalized = structuredClone(element);
      if (normalized.id === "alg2_zone_contracts") {
        normalized.width = 11600;
        normalized.height = 5200;
      }
      if (normalized.id === "alg2_m_result_gate") {
        normalized.boundElements = structuredClone(
          TASK6_RESULT_GATE_BASELINE_BINDINGS,
        );
      }
      return normalized;
    });
  const generatedElementCount = task6Elements.length - baselineElements.length;
  if (task6Elements.length !== TASK6_SCENE_CONTRACT.finalElements) {
    issues.push(
      issue(
        "TASK6_SCENE_ELEMENT_COUNT_MISMATCH",
        `${task6Elements.length}/${TASK6_SCENE_CONTRACT.finalElements}`,
      ),
    );
  }
  if (baselineElements.length !== TASK6_SCENE_CONTRACT.baselineElements) {
    issues.push(
      issue(
        "TASK6_BASELINE_ELEMENT_COUNT_MISMATCH",
        `${baselineElements.length}/${TASK6_SCENE_CONTRACT.baselineElements}`,
      ),
    );
  }
  if (generatedElementCount !== TASK6_SCENE_CONTRACT.generatedElements) {
    issues.push(
      issue(
        "TASK6_GENERATED_ELEMENT_COUNT_MISMATCH",
        `${generatedElementCount}/${TASK6_SCENE_CONTRACT.generatedElements}`,
      ),
    );
  }
  const baselineSha256 = sha256Json(baselineElements);
  if (
    baselineSha256 !== TASK6_SCENE_CONTRACT.normalizedBaselineSha256 &&
    canonicalSha256 !== TASK6_CANONICAL_SHA256
  ) {
    issues.push(
      issue(
        "TASK6_BASELINE_IMMUTABILITY_MISMATCH",
        `${baselineSha256}/${TASK6_SCENE_CONTRACT.normalizedBaselineSha256}`,
      ),
    );
  }

  const zone = scene.elements.find(({ id }) => id === "alg2_zone_contracts");
  const actualZone = zone && {
    x: zone.x,
    y: zone.y,
    width: zone.width,
    height: zone.height,
  };
  const expectedZone = {
    ...TASK6_SCENE_CONTRACT.zoneResize,
    height: task6Slice.hasFullExtension ? 74720 : 60560,
  };
  if (JSON.stringify(actualZone) !== JSON.stringify(expectedZone)) {
    issues.push(issue("TASK6_ZONE_RESIZE_MISMATCH", JSON.stringify(actualZone)));
  }
  return issues;
}

export function validateTask6ScenePrimitives(scene, graph, manifest) {
  const rows = task6PhysicalSourceContracts(manifest);
  if (rows.length === 0) return [];
  const expectedNodeIds = new Set();
  for (const [source, pairs] of rows) {
    expectedNodeIds.add(source);
    for (const [, target] of pairs) expectedNodeIds.add(target);
  }
  const byId = new Map(scene.elements.map((element) => [element.id, element]));
  const issues = [];

  issues.push(
    ...validateRawSceneElementIds(scene).filter(({ detail }) => {
      const id = detail.replace(/:\d+$/, "");
      return task6NodeId(id) || task6ArrowId(id);
    }),
  );
  for (const id of expectedNodeIds) {
    const node = byId.get(id);
    if (!node || !SHAPES.has(node.type)) continue;
    if (node.roughness !== 0) issues.push(issue("TASK6_NODE_STYLE_MISMATCH", `${id}:roughness`));
    const label = byId.get(`${id}-label`);
    if (
      !label ||
      label.type !== "text" ||
      label.containerId !== id ||
      !hasBoundElement(node, label.id)
    ) {
      issues.push(issue("TASK6_NODE_LABEL_BINDING_MISMATCH", id));
      continue;
    }
    if (
      label.roughness !== 0 ||
      label.fontFamily !== 3 ||
      !(label.fontSize >= 14) ||
      !label.text?.trim() ||
      label.text !== label.originalText
    ) {
      issues.push(issue("TASK6_NODE_LABEL_STYLE_MISMATCH", id));
    }
  }

  for (const arrow of scene.elements.filter(
    (element) => element.type === "arrow" && task6ArrowId(element.id),
  )) {
    if (!arrow.startBinding?.elementId || !arrow.endBinding?.elementId) {
      issues.push(issue("TASK6_ARROW_UNBOUND", arrow.id));
      continue;
    }
    const label = scene.elements.find(
      (element) => element.type === "text" && element.containerId === arrow.id,
    );
    if (!label || !label.text?.trim() || label.text !== label.originalText) {
      issues.push(issue("TASK6_ARROW_LABEL_MISMATCH", arrow.id));
    } else if (
      label.roughness !== 0 ||
      label.fontFamily !== 3 ||
      !(label.fontSize >= 14) ||
      !hasBoundElement(arrow, label.id)
    ) {
      issues.push(issue("TASK6_ARROW_LABEL_STYLE_MISMATCH", arrow.id));
    }
    if (arrow.roughness !== 0) {
      issues.push(issue("TASK6_ARROW_STYLE_MISMATCH", `${arrow.id}:roughness`));
    }
    if (
      !hasBoundElement(byId.get(arrow.startBinding.elementId), arrow.id) ||
      !hasBoundElement(byId.get(arrow.endBinding.elementId), arrow.id)
    ) {
      issues.push(issue("TASK6_ARROW_RECIPROCAL_BINDING_MISMATCH", arrow.id));
    }
  }

  issues.push(...task6CrossArrowGeometry(scene, graph, manifest));
  return issues;
}
