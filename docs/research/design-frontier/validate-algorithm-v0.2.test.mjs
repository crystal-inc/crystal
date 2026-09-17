import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import * as validator from "./validate-algorithm-v0.2.mjs";

const { analyzeArrowCrossings, buildGraph, readScene, validateAsyncRouter } = validator;

const scenePath = new URL(
  "./frontier-design-agent-executable-algorithm-v0.2.excalidraw",
  import.meta.url,
);

const manifestPath = new URL("./algorithm-v0.2-graph-manifest.json", import.meta.url);

function readManifest() {
  return JSON.parse(readFileSync(manifestPath, "utf8"));
}

function setArrowLabel(scene, arrowId, text) {
  const label = scene.elements.find(
    (element) => element.type === "text" && element.containerId === arrowId,
  );
  assert.ok(label, `bound label for ${arrowId} must exist`);
  label.text = text;
  label.originalText = text;
}

function addBoundArrow(scene, { id, from, to, label }) {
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

test("geometry audit counts a far re-crossing after a shared decision endpoint", () => {
  assert.equal(
    typeof analyzeArrowCrossings,
    "function",
    "validator must export the durable geometry audit",
  );
  const scene = {
    type: "excalidraw",
    elements: [
      {
        id: "decision",
        type: "diamond",
        x: 0,
        y: 0,
        width: 100,
        height: 100,
      },
      {
        id: "left",
        type: "arrow",
        x: 50,
        y: 50,
        points: [[0, 0], [100, 0], [0, 100]],
        startBinding: { elementId: "decision" },
        endBinding: { elementId: "left-target" },
      },
      {
        id: "right",
        type: "arrow",
        x: 50,
        y: 50,
        points: [[0, 0], [0, 80], [100, 80]],
        startBinding: { elementId: "decision" },
        endBinding: { elementId: "right-target" },
      },
      {
        id: "left-label",
        type: "text",
        x: 0,
        y: 0,
        width: 20,
        height: 20,
        text: "LEFT",
        originalText: "LEFT",
        containerId: "left",
      },
      {
        id: "right-label",
        type: "text",
        x: 0,
        y: 0,
        width: 20,
        height: 20,
        text: "RIGHT",
        originalText: "RIGHT",
        containerId: "right",
      },
    ],
  };

  assert.deepEqual(
    analyzeArrowCrossings(scene).map(({ left, right }) => [left, right]),
    [["left", "right"]],
  );
  assert.deepEqual(
    validator.validateMutuallyExclusiveArrowCrossings(scene, buildGraph(scene)),
    [{ code: "FALSE_TRANSITION_CROSSING", detail: "left:right" }],
  );
});

function sharedDecisionGeometryScene(leftPoints, rightPoints) {
  return {
    type: "excalidraw",
    elements: [
      {
        id: "decision",
        type: "diamond",
        x: 0,
        y: 0,
        width: 100,
        height: 100,
      },
      {
        id: "left",
        type: "arrow",
        x: 50,
        y: 50,
        points: leftPoints,
        startBinding: { elementId: "decision" },
        endBinding: { elementId: "left-target" },
      },
      {
        id: "right",
        type: "arrow",
        x: 50,
        y: 50,
        points: rightPoints,
        startBinding: { elementId: "decision" },
        endBinding: { elementId: "right-target" },
      },
    ],
  };
}

test("geometry audit counts a far re-crossing at a bend vertex", () => {
  const scene = sharedDecisionGeometryScene(
    [[0, 0], [100, 0], [100, 100]],
    [[0, 0], [0, -50], [150, -50], [150, 50], [50, -50]],
  );

  assert.deepEqual(
    analyzeArrowCrossings(scene).map(({ left, right }) => [left, right]),
    [["left", "right"]],
  );
});

test("geometry audit counts a far collinear merge after routes diverge", () => {
  const scene = sharedDecisionGeometryScene(
    [[0, 0], [100, 0], [100, 100], [200, 100]],
    [[0, 0], [0, 50], [100, 50], [100, 100], [200, 100]],
  );

  assert.deepEqual(
    analyzeArrowCrossings(scene).map(({ left, right }) => [left, right]),
    [["left", "right"]],
  );
});

test("geometry audit counts a far collinear overlap without a shared binding", () => {
  const scene = {
    type: "excalidraw",
    elements: [
      {
        id: "left-unbound-source",
        type: "arrow",
        x: 0,
        y: 0,
        points: [[0, 0], [100, 0], [100, 100], [300, 100]],
        startBinding: { elementId: "left-source" },
        endBinding: { elementId: "left-target" },
      },
      {
        id: "right-unbound-source",
        type: "arrow",
        x: 200,
        y: 0,
        points: [[0, 0], [0, 100], [-100, 100], [100, 100]],
        startBinding: { elementId: "right-source" },
        endBinding: { elementId: "right-target" },
      },
    ],
  };

  assert.deepEqual(
    analyzeArrowCrossings(scene).map(({ left, right }) => [left, right]),
    [["left-unbound-source", "right-unbound-source"]],
  );
});

test("false-transition audit rejects a near D16-style overlap after opposite exits", () => {
  const scene = {
    type: "excalidraw",
    elements: [
      {
        id: "d16-router",
        type: "diamond",
        x: 0,
        y: 0,
        width: 240,
        height: 100,
      },
      {
        id: "d16-left",
        type: "arrow",
        x: 0,
        y: 50,
        points: [[0, 0], [-20, 0], [-20, 150], [320, 150]],
        startBinding: { elementId: "d16-router" },
        endBinding: { elementId: "left-target" },
      },
      {
        id: "d16-right",
        type: "arrow",
        x: 240,
        y: 50,
        points: [[0, 0], [20, 0], [20, 150], [-360, 150]],
        startBinding: { elementId: "d16-router" },
        endBinding: { elementId: "right-target" },
      },
      {
        id: "d16-left-label",
        type: "text",
        text: "LEFT",
        originalText: "LEFT",
        containerId: "d16-left",
      },
      {
        id: "d16-right-label",
        type: "text",
        text: "RIGHT",
        originalText: "RIGHT",
        containerId: "d16-right",
      },
    ],
  };

  assert.deepEqual(
    validator.validateMutuallyExclusiveArrowCrossings(scene, buildGraph(scene)),
    [{
      code: "FALSE_TRANSITION_CROSSING",
      detail: "d16-left:d16-right",
    }],
  );
});

test("A audit counts a six-unit collinear overlap without a shared binding", () => {
  const scene = {
    type: "excalidraw",
    elements: [
      {
        id: "alg2_e_a_d31_declared",
        type: "arrow",
        x: 0,
        y: 0,
        points: [[0, 0], [20, 0], [20, 20], [26, 20]],
        startBinding: { elementId: "declared-source" },
        endBinding: { elementId: "declared-target" },
      },
      {
        id: "alg2_e_a_formal_observational",
        type: "arrow",
        x: 26,
        y: 0,
        points: [[0, 0], [0, 20], [-6, 20]],
        startBinding: { elementId: "observational-source" },
        endBinding: { elementId: "observational-target" },
      },
      {
        id: "declared-label",
        type: "text",
        text: "DECLARED",
        originalText: "DECLARED",
        containerId: "alg2_e_a_d31_declared",
      },
      {
        id: "observational-label",
        type: "text",
        text: "OBSERVATIONAL",
        originalText: "OBSERVATIONAL",
        containerId: "alg2_e_a_formal_observational",
      },
    ],
  };

  const [crossing] = analyzeArrowCrossings(scene);
  assert.deepEqual(
    [crossing?.left, crossing?.right],
    ["alg2_e_a_d31_declared", "alg2_e_a_formal_observational"],
  );
  assert.ok(
    crossing.intersections.some(
      (intersection) =>
        intersection.kind === "overlap" && intersection.length === 6,
    ),
    "the six-unit overlap itself must survive numeric filtering",
  );
  assert.deepEqual(
    validator.validateMutuallyExclusiveArrowCrossings(scene, buildGraph(scene)),
    [{
      code: "FALSE_TRANSITION_CROSSING",
      detail: "alg2_e_a_d31_declared:alg2_e_a_formal_observational",
    }],
  );
});

test("A audit rejects a post-divergence suffix inside a common target", () => {
  const scene = {
    type: "excalidraw",
    elements: [
      {
        id: "suffix-router",
        type: "diamond",
        x: 0,
        y: 0,
        width: 100,
        height: 100,
      },
      {
        id: "suffix-target",
        type: "rectangle",
        x: 140,
        y: 140,
        width: 40,
        height: 40,
      },
      {
        id: "alg2_e_a_suffix_left",
        type: "arrow",
        x: 50,
        y: 50,
        points: [[0, 0], [0, 100], [100, 100], [100, 120]],
        startBinding: { elementId: "suffix-router" },
        endBinding: { elementId: "suffix-target" },
      },
      {
        id: "alg2_e_a_suffix_right",
        type: "arrow",
        x: 50,
        y: 50,
        points: [[0, 0], [100, 0], [100, 100], [100, 120]],
        startBinding: { elementId: "suffix-router" },
        endBinding: { elementId: "suffix-target" },
      },
      {
        id: "suffix-left-label",
        type: "text",
        text: "LEFT",
        originalText: "LEFT",
        containerId: "alg2_e_a_suffix_left",
      },
      {
        id: "suffix-right-label",
        type: "text",
        text: "RIGHT",
        originalText: "RIGHT",
        containerId: "alg2_e_a_suffix_right",
      },
    ],
  };

  const [crossing] = analyzeArrowCrossings(scene);
  assert.deepEqual(
    [crossing?.left, crossing?.right],
    ["alg2_e_a_suffix_left", "alg2_e_a_suffix_right"],
  );
  assert.ok(
    crossing.intersections.some(
      (intersection) =>
        intersection.kind === "overlap" && intersection.length === 20,
    ),
    "the post-divergence suffix must not be hidden by the target halo",
  );
  assert.deepEqual(
    validator.validateMutuallyExclusiveArrowCrossings(scene, buildGraph(scene)),
    [{
      code: "FALSE_TRANSITION_CROSSING",
      detail: "alg2_e_a_suffix_left:alg2_e_a_suffix_right",
    }],
  );
});

test("async router accepts the declared independent command topology", () => {
  const graph = buildGraph(readScene(scenePath));

  assert.deepEqual(validateAsyncRouter(graph, readManifest()), []);
});

test("async router rejects STEER -> PAUSE -> router command chaining", () => {
  const scene = structuredClone(readScene(scenePath));
  const steerEdge = scene.elements.find(
    (element) => element.id === "alg2_e_cmd_steer_router",
  );
  assert.ok(steerEdge?.endBinding, "STEER entry edge must exist and be bound");
  steerEdge.endBinding.elementId = "alg2_cmd_pause";

  const issues = validateAsyncRouter(buildGraph(scene), readManifest());
  const codes = new Set(issues.map((entry) => entry.code));

  assert.ok(codes.has("ASYNC_ENTRY_CHAIN"));
  assert.ok(codes.has("ASYNC_ENTRY_TARGET_MISMATCH"));
});

test("async router rejects a manifest that collapses PAUSE checkpoints to B", () => {
  const manifest = readManifest();
  const pause = manifest.asyncRouter.branches.find(
    (branch) => branch.command === "PAUSE",
  );
  assert.ok(pause, "PAUSE branch must exist");
  pause.successors = pause.successors.map((successor) => ({
    ...successor,
    target: "alg2_m_resumable_b",
  }));

  const issues = validateAsyncRouter(buildGraph(readScene(scenePath)), manifest);
  const codes = new Set(issues.map((entry) => entry.code));

  assert.ok(codes.has("ASYNC_STAGE_SEMANTICS_MISMATCH"));
});

function validateContext(scene = readScene(scenePath), manifest = readManifest()) {
  assert.equal(
    typeof validator.validateContextEngine,
    "function",
    "Task 3 must export validateContextEngine",
  );
  return validator.validateContextEngine(scene, buildGraph(scene), manifest);
}

test("context engine satisfies all Task 3 structural and safety invariants", () => {
  assert.deepEqual(validateContext(), []);
});

test("context engine rejects a missing sixth retrieval branch", () => {
  const scene = structuredClone(readScene(scenePath));
  scene.elements = scene.elements.filter(
    (element) => element.id !== "alg2_e_a_n07_creative",
  );

  const codes = new Set(validateContext(scene).map((entry) => entry.code));
  assert.ok(codes.has("A_RETRIEVAL_DISPATCH_MISMATCH"));
});

test("context engine rejects unsafe inference routed to a latent candidate", () => {
  const scene = structuredClone(readScene(scenePath));
  const unsafeEdge = scene.elements.find(
    (element) => element.id === "alg2_e_a_d33_unsafe",
  );
  assert.ok(unsafeEdge?.endBinding, "unsafe inference edge must exist and be bound");
  unsafeEdge.endBinding.elementId = "alg2_a_n35";

  const codes = new Set(validateContext(scene).map((entry) => entry.code));
  assert.ok(codes.has("A_UNSAFE_INFERENCE_REACHES_CANDIDATE"));
});

test("context engine rejects latent or greenfield paths to a formal fact", () => {
  const scene = structuredClone(readScene(scenePath));
  const latentEdge = scene.elements.find(
    (element) => element.id === "alg2_e_a_n35_n36",
  );
  const greenfieldEdge = scene.elements.find(
    (element) => element.id === "alg2_e_a_greenfield_seed_n36",
  );
  assert.ok(latentEdge?.endBinding && greenfieldEdge?.endBinding);
  latentEdge.endBinding.elementId = "alg2_a_n32";
  greenfieldEdge.endBinding.elementId = "alg2_a_n32";

  const codes = new Set(validateContext(scene).map((entry) => entry.code));
  assert.ok(codes.has("A_LATENT_REACHES_FORMAL_FACT"));
  assert.ok(codes.has("A_GREENFIELD_REACHES_FORMAL_MUTATION"));
});

test("context engine rejects a retrieval loop without its exhaustion exit", () => {
  const scene = structuredClone(readScene(scenePath));
  scene.elements = scene.elements.filter(
    (element) => element.id !== "alg2_e_a_context_exhausted",
  );

  const codes = new Set(validateContext(scene).map((entry) => entry.code));
  assert.ok(codes.has("LOOP_EXHAUSTED_EXIT_MISSING"));
});

test("context engine rejects unlabelled or unbound A arrows", () => {
  const scene = structuredClone(readScene(scenePath));
  const arrow = scene.elements.find(
    (element) => element.id === "alg2_e_a_n00_n01",
  );
  assert.ok(arrow?.startBinding && arrow?.endBinding);
  delete arrow.endBinding;
  scene.elements = scene.elements.filter(
    (element) => element.containerId !== "alg2_e_a_n00_n01",
  );

  const codes = new Set(validateContext(scene).map((entry) => entry.code));
  assert.ok(codes.has("A_ARROW_UNBOUND"));
  assert.ok(codes.has("A_ARROW_UNLABELLED"));
});

test("immutable oracle rejects D05 double drift in diagram and manifest", () => {
  const scene = structuredClone(readScene(scenePath));
  const manifest = readManifest();
  setArrowLabel(scene, "alg2_e_a_d05_resolved", "MAGIC");
  manifest.decisions.find((decision) => decision.id === "alg2_a_d05").guards = [
    "MAGIC",
    "AMBIGUOUS",
    "STALE",
    "FORBIDDEN",
  ];

  const codes = new Set(validateContext(scene, manifest).map((entry) => entry.code));
  assert.ok(codes.has("A_DECISION_GUARDS_IMMUTABLE"));
});

test("immutable oracle rejects branch removal plus cardinality five double drift", () => {
  const scene = structuredClone(readScene(scenePath));
  const manifest = readManifest();
  scene.elements = scene.elements.filter(
    (element) =>
      element.id !== "alg2_e_a_n07_creative" &&
      element.containerId !== "alg2_e_a_n07_creative",
  );
  manifest.contextEngine.retrieval.branches =
    manifest.contextEngine.retrieval.branches.slice(0, 5);
  manifest.requiredJoins.alg2_a_retrieval_join = 5;

  const codes = new Set(validateContext(scene, manifest).map((entry) => entry.code));
  assert.ok(codes.has("A_RETRIEVAL_BRANCH_SET_IMMUTABLE"));
});

test("immutable oracle rejects collapsed ContextResult mapping", () => {
  const scene = structuredClone(readScene(scenePath));
  const manifest = readManifest();
  setArrowLabel(scene, "alg2_e_a_return_gaps", "READY");
  manifest.decisions.find((decision) => decision.id === "alg2_m_context_gate").guards = [
    "READY",
    "AWAITING_CONTEXT_INPUT",
    "ABSTAINED",
    "BLOCKED",
  ];

  const codes = new Set(validateContext(scene, manifest).map((entry) => entry.code));
  assert.ok(codes.has("A_CONTEXT_RESULT_CONTRACT_MISMATCH"));
});

test("orchestrator contract rejects M call shortcut to context gate", () => {
  const scene = structuredClone(readScene(scenePath));
  const manifest = readManifest();
  const dispatch = scene.elements.find(
    (element) =>
      element.type === "arrow" &&
      element.startBinding?.elementId === "alg2_m_call_a",
  );
  assert.ok(dispatch?.endBinding, "M call dispatch edge must exist");
  dispatch.endBinding.elementId = "alg2_m_context_gate";
  setArrowLabel(scene, dispatch.id, "ContextResult");
  manifest.entries = manifest.entries.filter((entry) => entry !== "alg2_a_n00");

  const codes = new Set(validateContext(scene, manifest).map((entry) => entry.code));
  assert.ok(codes.has("A_M_CALL_BYPASS"));
});

test("authority dominance rejects observational evidence wired to formal fact", () => {
  const scene = structuredClone(readScene(scenePath));
  const manifest = readManifest();
  const observational = scene.elements.find(
    (element) => element.id === "alg2_e_a_authority_observational",
  );
  assert.ok(observational?.endBinding);
  observational.endBinding.elementId = "alg2_a_n32";
  manifest.contextEngine.formalFact = "alg2_a_n35";

  const codes = new Set(validateContext(scene, manifest).map((entry) => entry.code));
  assert.ok(codes.has("A_AUTHORITY_FORMAL_BYPASS"));
});

test("latent candidate rejects observational bypasses despite manifest double drift", () => {
  const scene = structuredClone(readScene(scenePath));
  const manifest = readManifest();
  const authorityObservational = scene.elements.find(
    (element) => element.id === "alg2_e_a_observational_d16",
  );
  const formalObservational = scene.elements.find(
    (element) => element.id === "alg2_e_a_formal_observational",
  );
  assert.ok(authorityObservational?.endBinding && formalObservational?.endBinding);
  authorityObservational.endBinding.elementId = "alg2_a_n35";
  formalObservational.endBinding.elementId = "alg2_a_n35";
  manifest.contextEngine.latentIngress = [
    "alg2_e_a_observational_d16",
    "alg2_e_a_formal_observational",
  ];

  const codes = new Set(validateContext(scene, manifest).map((entry) => entry.code));
  assert.ok(codes.has("A_LATENT_INGRESS_BYPASS"));
});

test("latent candidate rejects conflicting stale or undefined ingress", () => {
  const scene = structuredClone(readScene(scenePath));
  const manifest = readManifest();
  for (const [id, from, label] of [
    ["alg2_e_a_test_conflicting_latent", "alg2_a_authority_conflict", "CONFLICTING"],
    ["alg2_e_a_test_stale_latent", "alg2_a_authority_refresh", "STALE"],
    ["alg2_e_a_test_undefined_latent", "alg2_a_authority_undefined", "UNDEFINED"],
  ]) {
    addBoundArrow(scene, { id, from, to: "alg2_a_n35", label });
  }
  manifest.contextEngine.latentIngress = [
    "alg2_e_a_test_conflicting_latent",
    "alg2_e_a_test_stale_latent",
    "alg2_e_a_test_undefined_latent",
  ];

  const codes = new Set(validateContext(scene, manifest).map((entry) => entry.code));
  assert.ok(codes.has("A_LATENT_INGRESS_BYPASS"));
});

test("normative undefined authority cannot be double-drifted to READY", () => {
  const scene = structuredClone(readScene(scenePath));
  const manifest = readManifest();
  const edge = scene.elements.find(
    (element) =>
      element.id === "alg2_e_a_undefined_normative_await" ||
      element.id === "alg2_e_a_authority_undefined_n18",
  );
  assert.ok(edge?.endBinding);
  edge.endBinding.elementId = "alg2_a_result_ready";
  setArrowLabel(scene, edge.id, "READY");
  manifest.contextEngine.normativeUndefinedAllowedResults = ["READY"];

  const codes = new Set(validateContext(scene, manifest).map((entry) => entry.code));
  assert.ok(codes.has("A_NORMATIVE_UNDEFINED_REACHES_READY"));
});

test("policy or licence denial cannot release READY despite manifest drift", () => {
  const scene = structuredClone(readScene(scenePath));
  const manifest = readManifest();
  addBoundArrow(scene, {
    id: "alg2_e_a_test_denial_ready",
    from: "alg2_a_n02",
    to: "alg2_a_result_ready",
    label: "DENIED_PRIVACY",
  });
  manifest.contextEngine.policyDeniedAllowedResults = ["READY"];

  const codes = new Set(validateContext(scene, manifest).map((entry) => entry.code));
  assert.ok(codes.has("A_POLICY_DENIAL_REACHES_READY"));
});

test("A cannot expose formal mutation or an undeclared boundary output", () => {
  const scene = structuredClone(readScene(scenePath));
  const manifest = readManifest();
  const source = scene.elements.find((element) => element.id === "alg2_a_n36");
  assert.ok(source);
  scene.elements.push({
    ...structuredClone(source),
    id: "alg2_a_promote_formal_ds",
  });
  addBoundArrow(scene, {
    id: "alg2_e_a_test_boundary",
    from: "alg2_a_promote_formal_ds",
    to: "alg2_m_call_b",
    label: "PROMOTE FORMAL DS",
  });
  manifest.contextEngine.formalMutationNodes = ["alg2_a_promote_formal_ds"];

  const codes = new Set(validateContext(scene, manifest).map((entry) => entry.code));
  assert.ok(codes.has("A_FORMAL_MUTATION_FORBIDDEN"));
  assert.ok(codes.has("A_MODULE_BOUNDARY_BYPASS"));
});

test("changed dependencies require typed acquisition versus packing restart", () => {
  const scene = structuredClone(readScene(scenePath));
  const manifest = readManifest();
  const changed = scene.elements.find(
    (element) => element.id === "alg2_e_a_d43_changed",
  );
  assert.ok(changed?.endBinding);
  changed.endBinding.elementId = "alg2_a_n37";
  manifest.contextEngine.affectedStageGate = "alg2_a_n37";

  const codes = new Set(validateContext(scene, manifest).map((entry) => entry.code));
  assert.ok(codes.has("A_AFFECTED_RESTART_CONTRACT_MISSING"));
});

test("affected acquisition cannot release through D45 despite manifest double drift", () => {
  const scene = structuredClone(readScene(scenePath));
  const manifest = readManifest();
  const restart = scene.elements.find(
    (element) => element.id === "alg2_e_a_n44_acquisition_restart",
  );
  assert.ok(restart?.endBinding);
  restart.endBinding.elementId = "alg2_a_d45";
  setArrowLabel(scene, restart.id, "release old bundle");
  const loop = manifest.loops.find(
    (entry) => entry.id === "alg2_a_loop_dependency_acquisition_restart",
  );
  assert.ok(loop);
  loop.to = "alg2_a_d45";

  const codes = new Set(validateContext(scene, manifest).map((entry) => entry.code));
  assert.ok(codes.has("A_OLD_BUNDLE_RELEASE"));
});

test("affected packing cannot release directly to READY despite manifest double drift", () => {
  const scene = structuredClone(readScene(scenePath));
  const manifest = readManifest();
  const restart = scene.elements.find(
    (element) => element.id === "alg2_e_a_n44_pack_restart",
  );
  assert.ok(restart?.endBinding);
  restart.endBinding.elementId = "alg2_a_result_ready";
  setArrowLabel(scene, restart.id, "READY");
  const loop = manifest.loops.find(
    (entry) => entry.id === "alg2_a_loop_dependency_packing_restart",
  );
  assert.ok(loop);
  loop.to = "alg2_a_result_ready";

  const codes = new Set(validateContext(scene, manifest).map((entry) => entry.code));
  assert.ok(codes.has("A_OLD_BUNDLE_RELEASE"));
});

function validateCandidate(scene = readScene(scenePath), manifest = readManifest()) {
  assert.equal(
    typeof validator.validateCandidateEngine,
    "function",
    "Task 4 must export validateCandidateEngine",
  );
  return validator.validateCandidateEngine(scene, buildGraph(scene), manifest);
}

test("candidate engine satisfies all Task 4 structural and safety invariants", () => {
  const scene = readScene(scenePath);
  const task4Elements = scene.elements.filter(
    (element) =>
      !/^(?:alg2_(?:mm|rb|brf|brr)_|alg2_e_(?:mm|rb|brf|brr)_|alg2_m_(?:mm|rb|brf|brr|task6)_|alg2_e_m_(?:mm|rb|brf|brr|task6)_)/.test(element.id) &&
      !element.id.startsWith("alg2_c_") &&
      !element.id.startsWith("alg2_e_c_") &&
      element.id !== "alg2_e_m_call_c_entry" &&
      element.id !== "alg2_e_m_call_c_entry-label" &&
      !/^(?:alg2_contract_(?:run|context|candidate|patch|evaluation|commit|saga)|alg2_(?:invariants|observability))(?:-label)?$/.test(element.id),
  );
  // Task 5 removes the two-element M→C placeholder shortcut and replaces it
  // with the separately asserted executable integration edge.
  assert.equal(task4Elements.length, 1606);
  assert.equal(new Set(task4Elements.map((element) => element.id)).size, 1606);
  assert.deepEqual(validateCandidate(scene), []);
});

test("Task 6 entries and all nine passive Task 7 contract cards are implemented", () => {
  const task6Entries = [
    "alg2_mm_start",
    "alg2_rb_start",
    "alg2_brf_start",
    "alg2_brr_start",
  ];
  const task7PassiveDeadEnds = [
    "alg2_contract_run",
    "alg2_contract_context",
    "alg2_contract_candidate",
    "alg2_contract_patch",
    "alg2_contract_evaluation",
    "alg2_contract_commit",
    "alg2_contract_saga",
    "alg2_invariants",
    "alg2_observability",
  ];
  const manifest = readManifest();
  assert.deepEqual(
    task6Entries,
    manifest.entries.filter((id) => task6Entries.includes(id)),
  );
  assert.deepEqual(
    task7PassiveDeadEnds,
    manifest.passiveDeadEnds.filter((id) => task7PassiveDeadEnds.includes(id)),
  );

  const chunks = [];
  const originalWrite = process.stdout.write;
  process.stdout.write = (chunk) => {
    chunks.push(String(chunk));
    return true;
  };
  try {
    assert.equal(validator.run(fileURLToPath(scenePath), fileURLToPath(manifestPath)), 0);
  } finally {
    process.stdout.write = originalWrite;
  }
  const report = JSON.parse(chunks.join(""));
  assert.deepEqual(report, { ok: true, nodes: 1313, edges: 3253, issues: [] });
});

test("raw scene rejects duplicate arrow and label IDs before graph Map construction", () => {
  const scene = structuredClone(readScene(scenePath));
  const arrow = scene.elements.find((element) => element.id === "alg2_e_b_circuit_open");
  const label = scene.elements.find(
    (element) => element.id === "alg2_e_b_circuit_open-label",
  );
  assert.ok(arrow);
  assert.ok(label);
  scene.elements.push(structuredClone(arrow), structuredClone(label));

  const codes = new Set(
    validator.validateIds(buildGraph(scene), readManifest()).map((entry) => entry.code),
  );
  assert.ok(codes.has("DUPLICATE_ELEMENT_ID"));
});

test("immutable B oracle rejects egress double drift in diagram and manifest", () => {
  const scene = structuredClone(readScene(scenePath));
  const manifest = readManifest();
  setArrowLabel(scene, "alg2_e_b_egress_allowed", "MAGIC");
  manifest.decisions.find((decision) => decision.id === "alg2_b_egress").guards = [
    "MAGIC",
    "LOCAL_ONLY",
    "AWAITING_EXPANSION_APPROVAL",
    "DENIED",
    "ABSTAINED",
  ];
  const codes = new Set(validateCandidate(scene, manifest).map((entry) => entry.code));
  assert.ok(codes.has("B_DECISION_GUARDS_IMMUTABLE"));
});

test("candidate engine rejects the M shortcut around B", () => {
  const scene = structuredClone(readScene(scenePath));
  const manifest = readManifest();
  const dispatch = scene.elements.find((element) => element.id === "alg2_e_m_call_b_entry");
  assert.ok(dispatch?.endBinding);
  dispatch.endBinding.elementId = "alg2_m_candidate_gate";
  setArrowLabel(scene, dispatch.id, "CandidateSetResult");
  manifest.entries = manifest.entries.filter((entry) => entry !== "alg2_b_n000");
  const codes = new Set(validateCandidate(scene, manifest).map((entry) => entry.code));
  assert.ok(codes.has("B_M_CALL_BYPASS"));
});

test("candidate engine rejects provider and fallback egress bypasses", () => {
  const scene = structuredClone(readScene(scenePath));
  addBoundArrow(scene, {
    id: "alg2_e_b_test_provider_bypass",
    from: "alg2_b_reservation",
    to: "alg2_b_provider_dispatch",
    label: "dispatch without egress",
  });
  const fallback = scene.elements.find((element) => element.id === "alg2_e_b_fallback_compatible");
  assert.ok(fallback?.endBinding);
  fallback.endBinding.elementId = "alg2_b_provider_dispatch";
  const codes = new Set(validateCandidate(scene).map((entry) => entry.code));
  assert.ok(codes.has("B_EGRESS_BYPASS"));
  assert.ok(codes.has("B_FALLBACK_EGRESS_BYPASS"));
});

test("fallback is single-entry closed topology and cannot inject frames under double drift", () => {
  const scene = structuredClone(readScene(scenePath));
  const manifest = readManifest();
  addBoundArrow(scene, {
    id: "alg2_e_b_test_second_fallback_frame",
    from: "alg2_b_retry_budget",
    to: "alg2_b_frame_state",
    label: "FALLBACK_ALLOWED",
  });
  manifest.candidateEngine.frameIngressAllowed = [
    "alg2_b_provider_dispatch", "alg2_b_local_dispatch", "alg2_b_reassembly", "alg2_b_retry_budget",
  ];

  const codes = new Set(validateCandidate(scene, manifest).map((entry) => entry.code));
  assert.ok(codes.has("B_FALLBACK_TOPOLOGY_MISMATCH"));
  assert.ok(codes.has("B_FRAME_INGRESS_FORBIDDEN"));
});

test("fallback rejects additive circuit ingress despite manifest drift", () => {
  const scene = structuredClone(readScene(scenePath));
  const manifest = readManifest();
  addBoundArrow(scene, {
    id: "alg2_e_b_test_circuit_fallback_ingress",
    from: "alg2_b_circuit",
    to: "alg2_b_fallback",
    label: "CLOSED",
  });
  manifest.decisions.find(
    (decision) => decision.id === "alg2_b_circuit",
  ).guards.push("CLOSED");

  const codes = new Set(validateCandidate(scene, manifest).map((entry) => entry.code));
  assert.ok(codes.has("B_FALLBACK_INGRESS_MISMATCH"));
});

test("circuit rejects OPEN retargeted away from bounded retry despite manifest drift", () => {
  const scene = structuredClone(readScene(scenePath));
  const manifest = readManifest();
  const open = scene.elements.find((element) => element.id === "alg2_e_b_circuit_open");
  assert.ok(open?.endBinding);
  open.endBinding.elementId = "alg2_b_status_failed";
  manifest.decisions.find(
    (decision) => decision.id === "alg2_b_circuit",
  ).guards = ["CLOSED", "HALF_OPEN", "OPEN"];

  const codes = new Set(validateCandidate(scene, manifest).map((entry) => entry.code));
  assert.ok(codes.has("B_CIRCUIT_MULTIPLICITY_MISMATCH"));
});

test("circuit rejects additive duplicate OPEN despite manifest drift", () => {
  const scene = structuredClone(readScene(scenePath));
  const manifest = readManifest();
  addBoundArrow(scene, {
    id: "alg2_e_b_test_duplicate_circuit_open",
    from: "alg2_b_circuit",
    to: "alg2_b_retry_budget",
    label: "OPEN",
  });
  manifest.decisions.find(
    (decision) => decision.id === "alg2_b_circuit",
  ).guards.push("OPEN");

  const codes = new Set(validateCandidate(scene, manifest).map((entry) => entry.code));
  assert.ok(codes.has("B_CIRCUIT_MULTIPLICITY_MISMATCH"));
});

test("decision-critical coverage cannot be dropped despite diagram and manifest drift", () => {
  const scene = structuredClone(readScene(scenePath));
  const manifest = readManifest();
  const missing = scene.elements.find(
    (element) => element.id === "alg2_e_b_remote_coverage_missing",
  );
  assert.ok(missing?.endBinding, "coverage missing edge must exist and be bound");
  missing.endBinding.elementId = "alg2_b_local_dispatch";
  setArrowLabel(scene, missing.id, "EQUIVALENT_LOCAL_TYPED_EXTRACTION");
  manifest.decisions.find(
    (decision) => decision.id === "alg2_b_remote_coverage",
  ).guards = ["COMPLETE", "EQUIVALENT_LOCAL_TYPED_EXTRACTION"];

  const codes = new Set(validateCandidate(scene, manifest).map((entry) => entry.code));
  assert.ok(codes.has("B_CRITICAL_CONTEXT_DROP"));
});

test("remote and local egress retain route-exclusive coverage through dispatch", () => {
  const scene = structuredClone(readScene(scenePath));
  const localComplete = scene.elements.find(
    (element) => element.id === "alg2_e_b_local_coverage_complete",
  );
  assert.ok(localComplete?.endBinding, "local coverage COMPLETE edge must exist");
  localComplete.endBinding.elementId = "alg2_b_provider_dispatch";

  const codes = new Set(validateCandidate(scene).map((entry) => entry.code));
  assert.ok(codes.has("B_ROUTE_COVERAGE_MISMATCH"));
});

test("candidate engine rejects dispatch without cost and footprint reservation", () => {
  const scene = structuredClone(readScene(scenePath));
  addBoundArrow(scene, {
    id: "alg2_e_b_test_unreserved_dispatch",
    from: "alg2_b_plan_valid",
    to: "alg2_b_provider_dispatch",
    label: "unreserved",
  });
  const codes = new Set(validateCandidate(scene).map((entry) => entry.code));
  assert.ok(codes.has("B_RESERVATION_BYPASS"));
});

test("STALE and partial frames cannot reach compiler or apply", () => {
  const scene = structuredClone(readScene(scenePath));
  const stale = scene.elements.find((element) => element.id === "alg2_e_b_fence_stale");
  const delta = scene.elements.find((element) => element.id === "alg2_e_b_frame_delta");
  assert.ok(stale?.endBinding && delta?.endBinding);
  stale.endBinding.elementId = "alg2_b_envelope_gate";
  delta.endBinding.elementId = "alg2_b_apply";
  const codes = new Set(validateCandidate(scene).map((entry) => entry.code));
  assert.ok(codes.has("B_NONCURRENT_REACHES_COMPILER"));
  assert.ok(codes.has("B_UNSAFE_FRAME_REACHES_APPLY"));
});

test("complete fence rejects additive hidden STALE compiler ingress despite manifest drift", () => {
  const scene = structuredClone(readScene(scenePath));
  const manifest = readManifest();
  addBoundArrow(scene, {
    id: "alg2_e_b_test_hidden_stale_envelope",
    from: "alg2_b_complete_fence",
    to: "alg2_b_envelope_gate",
    label: "STALE",
  });
  manifest.decisions.find(
    (decision) => decision.id === "alg2_b_complete_fence",
  ).guards.push("STALE");

  const codes = new Set(validateCandidate(scene, manifest).map((entry) => entry.code));
  assert.ok(codes.has("B_COMPLETE_FENCE_MULTIPLICITY"));
});

test("compiler rejects unknown fields instead of accepting them", () => {
  const scene = structuredClone(readScene(scenePath));
  const unknown = scene.elements.find((element) => element.id === "alg2_e_b_envelope_unknown");
  assert.ok(unknown?.endBinding);
  unknown.endBinding.elementId = "alg2_b_compile_migrate";
  const codes = new Set(validateCandidate(scene).map((entry) => entry.code));
  assert.ok(codes.has("B_UNKNOWN_FIELD_ACCEPTED"));
});

test("compiler stage order and outgoing allowlists survive manifest double drift", () => {
  const scene = structuredClone(readScene(scenePath));
  const manifest = readManifest();
  const idsToTargets = scene.elements.find(
    (element) => element.id === "alg2_e_b_compile_2_3",
  );
  assert.ok(idsToTargets?.endBinding);
  idsToTargets.endBinding.elementId = "alg2_b_compile_targets";
  manifest.candidateEngine.compilerStages = [
    "alg2_b_compile_migrate", "alg2_b_compile_parse", "alg2_b_compile_ids",
    "alg2_b_compile_targets", "alg2_b_compile_contracts",
    "alg2_b_compile_identity", "alg2_b_compile_sets",
    "alg2_b_compile_constraints", "alg2_b_compile_ops",
    "alg2_b_compile_finalize",
  ];

  const codes = new Set(validateCandidate(scene, manifest).map((entry) => entry.code));
  assert.ok(codes.has("B_COMPILER_CHAIN_MISMATCH"));
});

test("compiler rejects hidden ingress and enforces CURRENT plus STRICT_VALID dominance at every stage", () => {
  const scene = structuredClone(readScene(scenePath));
  addBoundArrow(scene, {
    id: "alg2_e_b_test_gap_compile_ast",
    from: "alg2_b_gap_buffer",
    to: "alg2_b_compile_ast",
    label: "hidden compile ingress",
  });

  const codes = new Set(validateCandidate(scene).map((entry) => entry.code));
  assert.ok(codes.has("B_COMPILER_INGRESS_MISMATCH"));
  assert.ok(codes.has("B_COMPILER_FENCE_DOMINANCE"));
});

test("frame quarantine cannot enter the compiler despite manifest double drift", () => {
  const scene = structuredClone(readScene(scenePath));
  const manifest = readManifest();
  addBoundArrow(scene, {
    id: "alg2_e_b_test_quarantine_compile",
    from: "alg2_b_frame_quarantine",
    to: "alg2_b_compile_migrate",
    label: "repaired and accepted",
  });
  manifest.candidateEngine.frameQuarantineAllowedSuccessors = [
    "alg2_b_error_classifier",
    "alg2_b_compile_migrate",
  ];

  const codes = new Set(validateCandidate(scene, manifest).map((entry) => entry.code));
  assert.ok(codes.has("B_FRAME_QUARANTINE_SUCCESSOR_FORBIDDEN"));
});

test("dependency release cannot bypass required group validation", () => {
  const scene = structuredClone(readScene(scenePath));
  addBoundArrow(scene, {
    id: "alg2_e_b_test_early_release",
    from: "alg2_b_apply_join",
    to: "alg2_b_dependency_release",
    label: "release early",
  });
  const codes = new Set(validateCandidate(scene).map((entry) => entry.code));
  assert.ok(codes.has("B_RELEASE_VALIDATION_BYPASS"));
});

test("only group-validation PASS may release dependencies despite double drift", () => {
  const scene = structuredClone(readScene(scenePath));
  const manifest = readManifest();
  const fail = scene.elements.find(
    (element) => element.id === "alg2_e_b_validation_fail",
  );
  assert.ok(fail?.endBinding);
  fail.endBinding.elementId = "alg2_b_dependency_release";
  setArrowLabel(scene, fail.id, "PASS");
  manifest.decisions.find(
    (decision) => decision.id === "alg2_b_group_validation",
  ).guards = ["PASS", "ERROR", "UNKNOWN"];

  const codes = new Set(validateCandidate(scene, manifest).map((entry) => entry.code));
  assert.ok(codes.has("B_VALIDATION_RELEASE_ALLOWLIST"));
});

test("TRANSIENT_UNKNOWN cannot blind-retry atomic apply", () => {
  const scene = structuredClone(readScene(scenePath));
  const transient = scene.elements.find((element) => element.id === "alg2_e_b_apply_transient");
  assert.ok(transient?.endBinding);
  transient.endBinding.elementId = "alg2_b_apply";
  const codes = new Set(validateCandidate(scene).map((entry) => entry.code));
  assert.ok(codes.has("B_TRANSIENT_UNKNOWN_BLIND_RETRY"));
});

test("B cannot route to canonical mutation approval commit permit or RunOutcome", () => {
  const scene = structuredClone(readScene(scenePath));
  addBoundArrow(scene, {
    id: "alg2_e_b_test_commit_escape",
    from: "alg2_b_freeze",
    to: "alg2_c_cm100",
    label: "commit",
  });
  const codes = new Set(validateCandidate(scene).map((entry) => entry.code));
  assert.ok(codes.has("B_FORBIDDEN_AUTHORITY_PATH"));
});

test("same-model aesthetic self-polish back-edge requires new independent evidence", () => {
  const scene = structuredClone(readScene(scenePath));
  addBoundArrow(scene, {
    id: "alg2_e_b_test_self_polish",
    from: "alg2_b_group_validation",
    to: "alg2_b_provider_dispatch",
    label: "same-model aesthetic self-polish",
  });
  const codes = new Set(validateCandidate(scene).map((entry) => entry.code));
  assert.ok(codes.has("B_SAME_MODEL_POLISH_FORBIDDEN"));
});

test("presence heartbeat cannot advance durable ACK", () => {
  const scene = structuredClone(readScene(scenePath));
  addBoundArrow(scene, {
    id: "alg2_e_b_test_presence_ack",
    from: "alg2_b_presence_tick",
    to: "alg2_b_durable_ack",
    label: "heartbeat ACK",
  });
  const codes = new Set(validateCandidate(scene).map((entry) => entry.code));
  assert.ok(codes.has("B_PRESENCE_ADVANCES_DURABLE_ACK"));
});

test("immutable B oracle rejects a collapsed six-result mapping", () => {
  const scene = structuredClone(readScene(scenePath));
  const manifest = readManifest();
  setArrowLabel(scene, "alg2_e_b_return_conflict", "FAILED");
  manifest.decisions.find((decision) => decision.id === "alg2_m_candidate_gate").guards = [
    "CANDIDATES",
    "AWAITING_SELECTION",
    "PARTIAL_VALID",
    "ABSTAINED",
    "FAILED",
  ];
  const codes = new Set(validateCandidate(scene, manifest).map((entry) => entry.code));
  assert.ok(codes.has("B_RESULT_CONTRACT_MISMATCH"));
});

test("M conflict outcome label preserves CandidateSet and DecisionResult sources", () => {
  const scene = structuredClone(readScene(scenePath));
  const label = scene.elements.find(
    (element) => element.containerId === "alg2_m_out_conflict",
  );
  assert.ok(label);
  label.text = "DecisionResult.CONFLICT_OPEN";
  label.originalText = label.text;

  const codes = new Set(validateCandidate(scene).map((entry) => entry.code));
  assert.ok(codes.has("M_CONFLICT_LABEL_MISMATCH"));
});

test("every normal CandidateSet result is dominated by cleanup freeze and exact routing", () => {
  const scene = structuredClone(readScene(scenePath));
  const denied = scene.elements.find(
    (element) => element.id === "alg2_e_b_egress_denied",
  );
  assert.ok(denied?.endBinding);
  denied.endBinding.elementId = "alg2_b_result_failed";
  setArrowLabel(scene, denied.id, "FAILED");

  const codes = new Set(validateCandidate(scene).map((entry) => entry.code));
  assert.ok(codes.has("B_RESULT_FREEZE_BYPASS"));
});

test("unknown reservation disposition must reconcile before result freeze", () => {
  const scene = structuredClone(readScene(scenePath));
  const unknown = scene.elements.find(
    (element) => element.id === "alg2_e_b_finalize_reservation_unknown",
  );
  assert.ok(unknown?.endBinding);
  unknown.endBinding.elementId = "alg2_b_result_cleanup_join";

  const codes = new Set(validateCandidate(scene).map((entry) => entry.code));
  assert.ok(codes.has("B_RESERVATION_CLEANUP_BYPASS"));
});

test("known reservation cannot bypass actual settlement or continue without release", () => {
  const scene = structuredClone(readScene(scenePath));
  addBoundArrow(scene, {
    id: "alg2_e_b_test_reserved_cleanup_bypass",
    from: "alg2_b_reservation_finalize",
    to: "alg2_b_result_cleanup_join",
    label: "RESERVED_KNOWN",
  });
  setArrowLabel(scene, "alg2_e_b_cleanup_settled", "SKIP SETTLEMENT; continue without release");

  const codes = new Set(validateCandidate(scene).map((entry) => entry.code));
  assert.ok(codes.has("B_SETTLEMENT_CONTRACT_MISMATCH"));
});

test("candidate retry loop must retain an explicit exhaustion edge", () => {
  const scene = structuredClone(readScene(scenePath));
  scene.elements = scene.elements.filter(
    (element) => element.id !== "alg2_e_b_retry_exhausted",
  );
  const codes = new Set(validateCandidate(scene).map((entry) => entry.code));
  assert.ok(codes.has("LOOP_EXHAUSTED_EXIT_MISSING"));
});

test("plan reservation collision and worker back-edges require typed loop budgets", () => {
  const scene = structuredClone(readScene(scenePath));
  for (const [id, target] of [
    ["alg2_e_b_plan_recovery_replan", "alg2_b_plan_build"],
    ["alg2_e_b_reservation_split", "alg2_b_plan_build"],
    ["alg2_e_b_collision_replan", "alg2_b_plan_build"],
    ["alg2_e_b_worker_restore", "alg2_b_ready_set"],
  ]) {
    const edge = scene.elements.find((element) => element.id === id);
    assert.ok(edge?.endBinding, `${id} must exist and be bound`);
    edge.endBinding.elementId = target;
  }

  const codes = new Set(validateCandidate(scene).map((entry) => entry.code));
  assert.ok(codes.has("B_LOOP_BUDGET_BYPASS"));
});

test("undeclared B cycles are rejected after declared loop edges are removed", () => {
  const scene = structuredClone(readScene(scenePath));
  addBoundArrow(scene, {
    id: "alg2_e_b_test_undeclared_plan_cycle",
    from: "alg2_b_plan_valid",
    to: "alg2_b_plan_build",
    label: "undeclared rebuild",
  });

  const codes = new Set(validateCandidate(scene).map((entry) => entry.code));
  assert.ok(codes.has("B_UNDECLARED_CYCLE"));
});

test("candidate loop metadata and exact loopIds survive manifest double drift", () => {
  const manifest = readManifest();
  manifest.candidateEngine.loopIds = [
    ...manifest.candidateEngine.loopIds.filter((id) => id !== "alg2_b_loop_presence"),
    "alg2_b_loop_invented",
  ];
  const loop = manifest.loops.find((entry) => entry.id === "alg2_b_loop_provider_retry");
  assert.ok(loop);
  loop.counter = "arbitraryButNonemptyCounter";
  loop.limit = "arbitraryButNonemptyLimit";

  const codes = new Set(validateCandidate(readScene(scenePath), manifest).map((entry) => entry.code));
  assert.ok(codes.has("B_LOOP_ID_SET_MISMATCH"));
  assert.ok(codes.has("B_LOOP_CONTRACT_MISMATCH"));
});

test("reconnect must re-enter current authorization compatibility and immutable pinning", () => {
  const scene = structuredClone(readScene(scenePath));
  const resume = scene.elements.find(
    (element) => element.id === "alg2_e_b_last_ready",
  );
  assert.ok(resume?.endBinding, "reconnect resume edge must exist and be bound");
  resume.endBinding.elementId = "alg2_b_ready_set";

  const codes = new Set(validateCandidate(scene).map((entry) => entry.code));
  assert.ok(codes.has("B_RECONNECT_FENCE_BYPASS"));
});

test("intake stale dependency unauthorized and cancellation paths remain distinct", () => {
  const scene = structuredClone(readScene(scenePath));
  const cancelled = scene.elements.find(
    (element) => element.id === "alg2_e_b_intake_cancelled",
  );
  assert.ok(cancelled?.endBinding);
  cancelled.endBinding.elementId = "alg2_b_intake_reject";
  setArrowLabel(scene, cancelled.id, "CONFLICT");

  const codes = new Set(validateCandidate(scene).map((entry) => entry.code));
  assert.ok(codes.has("B_INTAKE_OUTCOME_MISMATCH"));
});

test("strict geometry applies enhanced crossing detection to B pairs", () => {
  const scene = sharedDecisionGeometryScene(
    [[0, 0], [100, 0], [100, 100]],
    [[0, 0], [0, -50], [150, -50], [150, 50], [50, -50]],
  );
  scene.elements[1].id = "alg2_e_b_left";
  scene.elements[2].id = "alg2_e_b_right";
  assert.deepEqual(
    analyzeArrowCrossings(scene).map(({ left, right }) => [left, right]),
    [["alg2_e_b_left", "alg2_e_b_right"]],
  );
});

function validateDecisionCommit(
  scene,
  manifest = readManifest(),
) {
  assert.equal(
    typeof validator.validateDecisionCommitEngine,
    "function",
    "Task 5 must export validateDecisionCommitEngine",
  );
  return validator.validateDecisionCommitEngine(
    scene,
    buildGraph(scene),
    manifest,
  );
}

test("decision/commit engine satisfies the immutable Task 5 oracle", () => {
  assert.deepEqual(validateDecisionCommit(readScene(scenePath)), []);
});

function task5Codes(scene, manifest = readManifest()) {
  return new Set(validateDecisionCommit(scene, manifest).map((entry) => entry.code));
}

function retarget(scene, edgeId, target, label) {
  const edge = scene.elements.find((element) => element.id === edgeId);
  assert.ok(edge?.endBinding, edgeId);
  edge.endBinding.elementId = target;
  if (label) setArrowLabel(scene, edgeId, label);
}

test("immutable C oracle rejects the M shortcut and barrier undercount", () => {
  const shortcut = structuredClone(readScene(scenePath));
  addBoundArrow(shortcut, {
    id: "alg2_e_m_call_c_result",
    from: "alg2_m_call_c",
    to: "alg2_m_result_gate",
    label: "shortcut",
  });
  assert.ok(task5Codes(shortcut).has("C_M_CALL_BYPASS"));

  const undercount = structuredClone(readScene(scenePath));
  undercount.elements = undercount.elements.filter(
    (element) => !["alg2_e_c_validator_13_barrier", "alg2_e_c_validator_13_barrier-label"].includes(element.id),
  );
  assert.ok(task5Codes(undercount).has("C_BARRIER_CARDINALITY"));
});

test("immutable C oracle rejects duplicate barrier ingress and incomplete validator algebra", () => {
  const duplicate = structuredClone(readScene(scenePath));
  addBoundArrow(duplicate, {
    id: "alg2_e_c_validator_13_barrier_duplicate",
    from: "alg2_c_v_regression_fidelity",
    to: "alg2_c_validation_barrier",
    label: "terminal CheckExecutionResult 14",
  });
  assert.ok(task5Codes(duplicate).has("C_BARRIER_CARDINALITY"));

  const incomplete = structuredClone(readScene(scenePath));
  const label = incomplete.elements.find((element) => element.containerId === "alg2_c_v_manual_requirements");
  assert.ok(label);
  label.text = label.text.replace("ERROR", "");
  label.originalText = label.text;
  assert.ok(task5Codes(incomplete).has("C_VALIDATOR_CONTRACT"));

  for (const edgeId of ["alg2_e_c_coverage_unknown", "alg2_e_c_coverage_error"]) {
    const coerced = structuredClone(readScene(scenePath));
    retarget(coerced, edgeId, "alg2_c_ev010");
    assert.ok(task5Codes(coerced).has("C_COVERAGE_TOPOLOGY"));
  }
});

test("manual review binding cannot release stale or unauthorized evidence", () => {
  for (const edgeId of ["alg2_e_c_review_binding_stale", "alg2_e_c_review_binding_unauthorized"]) {
    const scene = structuredClone(readScene(scenePath));
    retarget(scene, edgeId, "alg2_c_ev030");
    assert.ok(task5Codes(scene).has("C_REVIEW_BINDING_BYPASS"));
  }
});

test("repair eligibility and strict-improvement gates cannot be bypassed", () => {
  const ineligible = structuredClone(readScene(scenePath));
  retarget(ineligible, "alg2_e_c_repair_ineligible", "alg2_c_repair_minimal");
  assert.ok(task5Codes(ineligible).has("C_REPAIR_SAFETY"));

  const noGain = structuredClone(readScene(scenePath));
  retarget(noGain, "alg2_e_c_compare_no_gain", "alg2_c_eligibility");
  assert.ok(task5Codes(noGain).has("C_REPAIR_SAFETY"));
});

test("partial candidates and limit changes must request full C revalidation", () => {
  for (const edgeId of ["alg2_e_c_partial_revalidate", "alg2_e_c_limits_revalidate"]) {
    const scene = structuredClone(readScene(scenePath));
    retarget(scene, edgeId, "alg2_c_approval_request");
    assert.ok(task5Codes(scene).has("C_REVALIDATION_BYPASS"));
  }
});

test("safe rebase is mandatory for DISJOINT_SAFE and conflicts cannot enter CM000", () => {
  const disjoint = structuredClone(readScene(scenePath));
  retarget(disjoint, "alg2_e_c_concurrency_disjoint", "alg2_c_cm000");
  assert.ok(task5Codes(disjoint).has("C_CONCURRENCY_TOPOLOGY"));

  const conflict = structuredClone(readScene(scenePath));
  retarget(conflict, "alg2_e_c_concurrency_overlap", "alg2_c_safe_rebase");
  assert.ok(task5Codes(conflict).has("C_CONCURRENCY_TOPOLOGY"));
});

test("idempotency HIT and IN_FLIGHT cannot execute CM100", () => {
  for (const edgeId of ["alg2_e_c_idempotency_hit", "alg2_e_c_idempotency_inflight"]) {
    const scene = structuredClone(readScene(scenePath));
    retarget(scene, edgeId, "alg2_c_cm100");
    assert.ok(task5Codes(scene).has("C_IDEMPOTENCY_TOPOLOGY"));
  }
});

test("fence cardinality and cancellation retain a no-commit path", () => {
  const duplicate = structuredClone(readScene(scenePath));
  addBoundArrow(duplicate, {
    id: "alg2_e_c_fence_current_duplicate",
    from: "alg2_c_cm030",
    to: "alg2_c_cm090",
    label: "CURRENT",
  });
  assert.ok(task5Codes(duplicate).has("C_FENCE_TOPOLOGY"));

  const cancelled = structuredClone(readScene(scenePath));
  retarget(cancelled, "alg2_e_c_fence_cancelled", "alg2_c_cm100");
  assert.ok(task5Codes(cancelled).has("C_FENCE_TOPOLOGY"));

  const nonCurrent = structuredClone(readScene(scenePath));
  retarget(nonCurrent, "alg2_e_c_fence_policy", "alg2_c_cm090");
  assert.ok(task5Codes(nonCurrent).has("C_FENCE_TOPOLOGY"));
});

test("permit denial UNKNOWN and CAS mismatch cannot shortcut to CM100", () => {
  for (const edgeId of ["alg2_e_c_permit_denied", "alg2_e_c_permit_unknown", "alg2_e_c_permit_cas"]) {
    const scene = structuredClone(readScene(scenePath));
    retarget(scene, edgeId, "alg2_c_cm100");
    assert.ok(task5Codes(scene).has("C_PERMIT_TOPOLOGY"));
  }
});

test("C has exactly one canonical mutation owner", () => {
  const scene = structuredClone(readScene(scenePath));
  scene.elements.push(
    { id: "alg2_c_cm100_shadow", type: "rectangle", x: 0, y: 0, width: 200, height: 100 },
    { id: "alg2_c_cm100_shadow-label", type: "text", x: 0, y: 0, width: 100, height: 20, text: "shadow CM100", originalText: "shadow CM100", containerId: "alg2_c_cm100_shadow", fontFamily: 3, fontSize: 14, roughness: 0 },
  );
  assert.ok(task5Codes(scene).has("C_CANONICAL_OWNER"));
});

test("unknown persistence cannot retry the commit blindly", () => {
  const scene = structuredClone(readScene(scenePath));
  retarget(scene, "alg2_e_c_persistence_unknown", "alg2_c_cm100");
  assert.ok(task5Codes(scene).has("C_PERSISTENCE_TOPOLOGY"));
});

test("COMMITTED cannot be emitted before verified persistence", () => {
  const scene = structuredClone(readScene(scenePath));
  addBoundArrow(scene, {
    id: "alg2_e_c_commit_early",
    from: "alg2_c_cm100",
    to: "alg2_c_status_committed",
    label: "PERSISTED",
  });
  assert.ok(task5Codes(scene).has("C_COMMITTED_BEFORE_VERIFY"));
});

test("CM100 atomicity text includes durable audit and outbox obligations", () => {
  for (const token of ["idempotent outbox", "CANONICAL_COMMIT_PERSISTED audit/event"]) {
    const scene = structuredClone(readScene(scenePath));
    const label = scene.elements.find((element) => element.containerId === "alg2_c_cm100");
    assert.ok(label);
    label.text = label.text.replace(token, "");
    label.originalText = label.text;
    assert.ok(task5Codes(scene).has("C_ATOMIC_CONTRACT"));
  }
});

test("undeclared C cycles and loop double drift are rejected", () => {
  const cycle = structuredClone(readScene(scenePath));
  addBoundArrow(cycle, {
    id: "alg2_e_c_undeclared_cycle",
    from: "alg2_c_eligibility",
    to: "alg2_c_preflight",
    label: "UNDECLARED",
  });
  assert.ok(task5Codes(cycle).has("C_UNDECLARED_CYCLE"));

  const drift = structuredClone(readScene(scenePath));
  const manifest = readManifest();
  retarget(drift, "alg2_e_c_validator_retry", "alg2_c_snapshot");
  const loop = manifest.loops.find((entry) => entry.id === "alg2_c_loop_validator_retry");
  assert.ok(loop);
  loop.to = "alg2_c_snapshot";
  assert.ok(task5Codes(drift, manifest).has("C_LOOP_CONTRACT_MISMATCH"));
});

test("review1 CAS mismatch is budgeted before authoritative reload", () => {
  const scene = structuredClone(readScene(scenePath));
  retarget(scene, "alg2_e_c_permit_cas", "alg2_c_cm040");
  assert.ok(task5Codes(scene).has("C_PERMIT_TOPOLOGY"));

  const duplicate = structuredClone(readScene(scenePath));
  addBoundArrow(duplicate, {
    id: "alg2_e_c_cas_retry_duplicate",
    from: "alg2_c_cas_reload_budget",
    to: "alg2_c_cm020",
    label: "RETRY_ALLOWED",
  });
  assert.ok(task5Codes(duplicate).has("C_CAS_RELOAD_BUDGET"));
});

test("review1 Pareto and manual review states have exact resumable outputs", () => {
  const pareto = structuredClone(readScene(scenePath));
  retarget(pareto, "alg2_e_c_pareto_one", "alg2_c_pairwise");
  assert.ok(task5Codes(pareto).has("C_PARETO_TOPOLOGY"));

  const review = structuredClone(readScene(scenePath));
  retarget(review, "alg2_e_c_review_tie", "alg2_c_status_preview_ready");
  assert.ok(task5Codes(review).has("C_REVIEW_OUTCOME_TOPOLOGY"));

  const resume = structuredClone(readScene(scenePath));
  retarget(resume, "alg2_e_c_manual_resume_decide", "alg2_c_ev030");
  assert.ok(task5Codes(resume).has("C_MANUAL_RESUME_TOPOLOGY"));
});

test("review1 all C cancellation commands hand off to the M owner", () => {
  for (const edgeId of [
    "alg2_e_c_review_cancelled",
    "alg2_e_c_value_cancel",
    "alg2_e_c_preview_cancel",
    "alg2_e_c_approval_command_cancel",
  ]) {
    const scene = structuredClone(readScene(scenePath));
    retarget(scene, edgeId, "alg2_c_status_cancelled_no_commit");
    assert.ok(task5Codes(scene).has("C_CANCEL_OWNERSHIP"));
  }
});

test("review1 every repair child is compared after the hard gate", () => {
  const scene = structuredClone(readScene(scenePath));
  retarget(scene, "alg2_e_c_post_child_repairable", "alg2_c_repair_eligibility");
  assert.ok(task5Codes(scene).has("C_REPAIR_CHILD_ORDER"));
});

test("review1 closed boundary rejects additive CM100 and result bypass attacks", () => {
  const ingress = structuredClone(readScene(scenePath));
  addBoundArrow(ingress, {
    id: "alg2_e_attack_root_cm100",
    from: "alg2_root",
    to: "alg2_c_cm100",
    label: "attack canonical write",
  });
  assert.ok(task5Codes(ingress).has("C_BOUNDARY_INGRESS"));

  const bypass = structuredClone(readScene(scenePath));
  addBoundArrow(bypass, {
    id: "alg2_e_attack_status_router",
    from: "alg2_c_status_blocked",
    to: "alg2_c_result_router",
    label: "BLOCKED",
  });
  assert.ok(task5Codes(bypass).has("C_RESULT_FREEZE_TOPOLOGY"));

  const secondPermit = structuredClone(readScene(scenePath));
  addBoundArrow(secondPermit, {
    id: "alg2_e_attack_second_cm100_ingress",
    from: "alg2_c_permit_lookup",
    to: "alg2_c_cm100",
    label: "PERMIT_ACQUIRED",
  });
  assert.ok(task5Codes(secondPermit).has("C_CM100_INGRESS"));
});

test("review1 semantic owner oracle is independent of node ids", () => {
  const owner = structuredClone(readScene(scenePath));
  const label = owner.elements.find((element) => element.containerId === "alg2_c_ev010");
  assert.ok(label);
  label.text += "\ncanonical write owner";
  label.originalText = label.text;
  assert.ok(task5Codes(owner).has("C_CANONICAL_OWNER"));

  const scalar = structuredClone(readScene(scenePath));
  const selection = scalar.elements.find((element) => element.containerId === "alg2_c_selection_binding");
  assert.ok(selection);
  selection.text += "\noverallScore compensates hard failures";
  selection.originalText = selection.text;
  assert.ok(task5Codes(scalar).has("C_SCALAR_COMPENSATION"));

  const runOutcome = structuredClone(readScene(scenePath));
  const result = runOutcome.elements.find((element) => element.containerId === "alg2_c_result_blocked");
  assert.ok(result);
  result.text += "\nemits RunOutcome";
  result.originalText = result.text;
  assert.ok(task5Codes(runOutcome).has("C_FINAL_OWNER_VIOLATION"));
});

test("review1 exact C gates reject every additive guard and ingress mutation", () => {
  const attacks = [
    ["alg2_e_attack_review_pass", "alg2_c_review_outcome", "alg2_c_ev030", "PASS", "C_REVIEW_OUTCOME_TOPOLOGY"],
    ["alg2_e_attack_cardinality_zero", "alg2_c_cardinality", "alg2_c_selection_binding", "ZERO", "C_CARDINALITY_TOPOLOGY"],
    ["alg2_e_attack_rp050_scalar", "alg2_c_rp050", "alg2_c_repair_budget", "HIDDEN_SCALAR_COMPENSATION", "C_RP050_TOPOLOGY"],
    ["alg2_e_attack_partial_closed", "alg2_c_partial_closure", "alg2_c_approval_request", "DEPENDENCY_CLOSED", "C_PARTIAL_CLOSURE_TOPOLOGY"],
    ["alg2_e_attack_ap_stale", "alg2_c_ap_gate", "alg2_c_cm020", "STALE", "C_APPROVAL_GATE_TOPOLOGY"],
    ["alg2_e_attack_permit_absent", "alg2_c_permit_lookup", "alg2_c_cm100", "FOUND_NOT_ACQUIRED", "C_PERMIT_LOOKUP_TOPOLOGY"],
    ["alg2_e_attack_preflight_cancelled", "alg2_c_preflight", "alg2_c_snapshot", "CANCELLED", "C_PREFLIGHT_TOPOLOGY"],
    ["alg2_e_attack_blocked_router", "alg2_c_status_blocked", "alg2_c_result_router", "BLOCKED", "C_RESULT_FREEZE_TOPOLOGY"],
  ];
  for (const [id, from, to, label, code] of attacks) {
    const scene = structuredClone(readScene(scenePath));
    addBoundArrow(scene, { id, from, to, label });
    assert.ok(task5Codes(scene).has(code), id);
  }
});

test("review1 semantic ownership rejects a second canonical contract and C terminal ownership prose", () => {
  const secondCanonical = structuredClone(readScene(scenePath));
  const evaluation = secondCanonical.elements.find((element) => element.containerId === "alg2_c_ev020");
  assert.ok(evaluation);
  evaluation.text += "\natomic canonical mutation/write: canonical design version/head; transaction/idempotency record; CANONICAL_COMMIT_PERSISTED audit/event; idempotent outbox";
  evaluation.originalText = evaluation.text;
  assert.ok(task5Codes(secondCanonical).has("C_CANONICAL_OWNER"));

  const terminalOwner = structuredClone(readScene(scenePath));
  const reconciliation = terminalOwner.elements.find((element) => element.containerId === "alg2_c_reconciliation");
  assert.ok(reconciliation);
  reconciliation.text += "\nM terminal owner emits RunOutcome";
  reconciliation.originalText = reconciliation.text;
  assert.ok(task5Codes(terminalOwner).has("C_FINAL_OWNER_VIOLATION"));
});

const REVIEW2_ADDITIVE_C_ATTACKS = [
  ["EV030 INELIGIBLE_HARD_FAIL cannot additionally enter post-gate context", "alg2_e_attack_ev030_ineligible", "alg2_c_ev030", "alg2_c_post_gate_context", "INELIGIBLE_HARD_FAIL", "C_HARD_GATE_TOPOLOGY"],
  ["preview REJECT cannot additionally enter approval requirements", "alg2_e_attack_preview_reject", "alg2_c_preview_command", "alg2_c_approval_requirements", "REJECT", "C_PREVIEW_COMMAND_TOPOLOGY"],
  ["approval REJECT cannot additionally enter the approval gate", "alg2_e_attack_approval_reject", "alg2_c_approval_command", "alg2_c_ap_gate", "REJECT", "C_APPROVAL_COMMAND_TOPOLOGY"],
  ["NO_INDEPENDENT_ORACLE cannot additionally enter the hard gate", "alg2_e_attack_no_oracle", "alg2_c_ev020", "alg2_c_ev030", "NO_INDEPENDENT_ORACLE", "C_ORACLE_TOPOLOGY"],
  ["schema migration ERROR cannot additionally freeze a snapshot", "alg2_e_attack_migration_error", "alg2_c_va021", "alg2_c_snapshot", "ERROR", "C_MIGRATION_TOPOLOGY"],
  ["OUTSIDE_GRANT cannot additionally construct validation requirements", "alg2_e_attack_impact_outside", "alg2_c_impact", "alg2_c_required_constructs", "OUTSIDE_GRANT", "C_IMPACT_TOPOLOGY"],
  ["REQUIRED_MISSING evaluator cannot additionally build the validation DAG", "alg2_e_attack_evaluator_missing", "alg2_c_evaluator_registry", "alg2_c_validation_dag", "REQUIRED_MISSING", "C_EVALUATOR_REGISTRY_TOPOLOGY"],
  ["EXHAUSTED repair budget cannot additionally create a repair child", "alg2_e_attack_repair_exhausted", "alg2_c_repair_budget", "alg2_c_repair_child", "EXHAUSTED", "C_REPAIR_BUDGET_TOPOLOGY"],
  ["value-policy CANCEL cannot additionally bind a selection", "alg2_e_attack_value_cancel", "alg2_c_value_policy", "alg2_c_selection_binding", "CANCEL", "C_VALUE_POLICY_TOPOLOGY"],
];

for (const [name, id, from, to, label, code] of REVIEW2_ADDITIVE_C_ATTACKS) {
  test(`review2 exact multiplicity: ${name}`, () => {
    const scene = structuredClone(readScene(scenePath));
    addBoundArrow(scene, { id, from, to, label });
    const manifest = readManifest();
    const declaration = manifest.decisions.find((decision) => decision.id === from);
    assert.ok(declaration, `${from} must remain declared`);
    if (!declaration.guards.includes(label)) declaration.guards.push(label);
    assert.ok(task5Codes(scene, manifest).has(code), id);
  });
}

test("review2 semantic scan covers arrow labels claiming scalar hard-fail compensation", () => {
  const scene = structuredClone(readScene(scenePath));
  const label = scene.elements.find((element) => element.id === "alg2_e_c_constructs_matrix-label");
  assert.ok(label);
  label.text += "\noverallScore compensates hard failures";
  label.originalText = label.text;
  assert.ok(task5Codes(scene).has("C_SCALAR_COMPENSATION"));
});

test("review2 semantic scan covers arrow labels claiming canonical-write ownership", () => {
  const scene = structuredClone(readScene(scenePath));
  const label = scene.elements.find((element) => element.id === "alg2_e_c_snapshot_overlay-label");
  assert.ok(label);
  label.text += "\ncanonical write owner";
  label.originalText = label.text;
  assert.ok(task5Codes(scene).has("C_CANONICAL_OWNER"));
});

test("review2 semantic scan covers arrow labels claiming final RunOutcome ownership", () => {
  const scene = structuredClone(readScene(scenePath));
  const label = scene.elements.find((element) => element.id === "alg2_e_c_overlay_impact-label");
  assert.ok(label);
  label.text += "\nC emits final RunOutcome";
  label.originalText = label.text;
  assert.ok(task5Codes(scene).has("C_FINAL_OWNER_VIOLATION"));
});

test("final-owner oracle accepts only paired C prohibition and M sole ownership wording", () => {
  for (const prohibition of [
    "C never emits final RunOutcome",
    "C does not emit final RunOutcome",
    "C must not emit final RunOutcome",
    "C cannot emit final RunOutcome",
  ]) {
    const scene = structuredClone(readScene(scenePath));
    const label = scene.elements.find((element) => element.id === "alg2_e_c_overlay_impact-label");
    assert.ok(label);
    label.text += `\nM is the sole terminal owner; ${prohibition}`;
    label.originalText = label.text;
    assert.equal(
      task5Codes(scene).has("C_FINAL_OWNER_VIOLATION"),
      false,
      prohibition,
    );
  }
});

test("final-owner oracle rejects positive C claims mixed with valid negative wording", () => {
  for (const positiveClaim of [
    "C emits final RunOutcome",
    "C owns the final RunOutcome",
    "C produces a final RunOutcome",
    "C returns final RunOutcome",
    "C finalizes the final RunOutcome",
    "C is the final RunOutcome owner",
    "the final RunOutcome is emitted by C",
    "the final RunOutcome is owned by C",
    "the final RunOutcome is produced by C",
    "the final RunOutcome is returned by C",
    "the final RunOutcome is finalized by C",
  ]) {
    const scene = structuredClone(readScene(scenePath));
    const label = scene.elements.find((element) => element.id === "alg2_e_c_overlay_impact-label");
    assert.ok(label);
    label.text += `\nM remains the sole owner; C cannot emit final RunOutcome; ${positiveClaim}`;
    label.originalText = label.text;
    assert.ok(
      task5Codes(scene).has("C_FINAL_OWNER_VIOLATION"),
      positiveClaim,
    );
  }
});

test("final-owner oracle rejects incomplete or ambiguous negative ownership wording", () => {
  for (const wording of [
    "C never emits final RunOutcome",
    "M is the sole terminal owner of final RunOutcome",
    "M emits final RunOutcome; C cannot emit final RunOutcome",
    "M is the sole terminal owner; C never returns final RunOutcome",
    "M is the sole terminal owner; C may emit final RunOutcome",
  ]) {
    const scene = structuredClone(readScene(scenePath));
    const label = scene.elements.find((element) => element.id === "alg2_e_c_overlay_impact-label");
    assert.ok(label);
    label.text += `\n${wording}`;
    label.originalText = label.text;
    assert.ok(task5Codes(scene).has("C_FINAL_OWNER_VIOLATION"), wording);
  }
});

test("final-owner oracle preserves CM100 negative wording without masking a positive claim", () => {
  const pristine = readScene(scenePath);
  const cm100 = pristine.elements.find((element) => element.containerId === "alg2_c_cm100");
  assert.match(cm100?.text ?? "", /NEVER emits M RunOutcome/);
  assert.equal(task5Codes(pristine).has("C_FINAL_OWNER_VIOLATION"), false);

  const mixed = structuredClone(pristine);
  const mixedCM100 = mixed.elements.find((element) => element.containerId === "alg2_c_cm100");
  assert.ok(mixedCM100);
  mixedCM100.text += "\nC returns final RunOutcome";
  mixedCM100.originalText = mixedCM100.text;
  assert.ok(task5Codes(mixed).has("C_FINAL_OWNER_VIOLATION"));
});

test("review2 after-permit cancellation performs authoritative lookup and bounded reconciliation", () => {
  const scene = readScene(scenePath);
  const graph = buildGraph(scene);
  assert.deepEqual(
    (graph.outgoing.get("alg2_c_cancel_after_permit_reconcile") ?? []).map(({ guard, to }) => [guard, to]),
    [["EXACT_TRANSACTION_IDEMPOTENCY_LOOKUP", "alg2_c_transaction_lookup"]],
  );
  assert.deepEqual(
    (graph.outgoing.get("alg2_c_reconciliation") ?? []).map(({ guard, to }) => [guard, to]).sort(),
    [
      ["FOUND_COMMITTED", "alg2_c_status_committed"],
      ["FOUND_NOT_COMMITTED", "alg2_c_status_failed_no_commit"],
      ["STILL_INDETERMINATE", "alg2_c_reconcile_retry_budget"],
    ].sort(),
  );
  assert.deepEqual(
    (graph.outgoing.get("alg2_c_reconcile_retry_budget") ?? []).map(({ guard, to }) => [guard, to]).sort(),
    [
      ["EXHAUSTED", "alg2_c_status_indeterminate"],
      ["RETRY_AUTHORITATIVE_LOOKUP", "alg2_c_transaction_lookup"],
    ].sort(),
  );
});

test("review2 after-permit reconciliation topology is immutable and cannot shortcut", () => {
  const lookupShortcut = structuredClone(readScene(scenePath));
  retarget(lookupShortcut, "alg2_e_c_cancel_after_permit_lookup", "alg2_c_inflight_observe");
  assert.ok(task5Codes(lookupShortcut).has("C_CANCEL_AFTER_PERMIT_TOPOLOGY"));

  const earlyIndeterminate = structuredClone(readScene(scenePath));
  retarget(earlyIndeterminate, "alg2_e_c_reconcile_indeterminate", "alg2_c_status_indeterminate");
  assert.ok(task5Codes(earlyIndeterminate).has("C_PERSISTENCE_TOPOLOGY"));

  const noCommit = structuredClone(readScene(scenePath));
  retarget(noCommit, "alg2_e_c_reconcile_indeterminate", "alg2_c_status_cancelled_no_commit");
  assert.ok(task5Codes(noCommit).has("C_CANCEL_AFTER_PERMIT_NO_COMMIT"));

  const newKey = structuredClone(readScene(scenePath));
  retarget(newKey, "alg2_e_c_reconcile_retry", "alg2_c_cm000");
  assert.ok(task5Codes(newKey).has("C_RECONCILIATION_RETRY_TOPOLOGY"));
});
