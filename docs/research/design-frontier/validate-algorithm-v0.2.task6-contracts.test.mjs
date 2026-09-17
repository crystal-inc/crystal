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

test("Task 6 exposes one public immutable submachine validator seam", () => {
  assert.equal(
    typeof validator.validateTask6Submachines,
    "function",
    "Task 6 validation must be callable independently from the main CLI",
  );
});

test("Task 6 validator reports every missing machine manifest section", () => {
  const scene = { type: "excalidraw", elements: [] };
  const manifest = readManifest();
  for (const section of ["memoryMachine", "rollbackMachine", "forwardBridge", "reverseBridge"]) {
    delete manifest[section];
  }
  const findings = validator.validateTask6Submachines(
    scene,
    buildGraph(scene),
    manifest,
  );

  assert.deepEqual(
    findings.filter(({ code }) => code === "TASK6_MANIFEST_SECTION_MISSING"),
    [
      { code: "TASK6_MANIFEST_SECTION_MISSING", detail: "memoryMachine" },
      { code: "TASK6_MANIFEST_SECTION_MISSING", detail: "rollbackMachine" },
      { code: "TASK6_MANIFEST_SECTION_MISSING", detail: "forwardBridge" },
      { code: "TASK6_MANIFEST_SECTION_MISSING", detail: "reverseBridge" },
    ],
  );
});

test("main validator invokes the Task 6 submachine seam", () => {
  const fixtureDir = mkdtempSync(join(tmpdir(), "task6-validator-"));
  const fixtureManifest = join(fixtureDir, "manifest.json");
  const manifest = readManifest();
  for (const section of ["memoryMachine", "rollbackMachine", "forwardBridge", "reverseBridge"]) {
    delete manifest[section];
  }
  writeFileSync(fixtureManifest, JSON.stringify(manifest));
  try {
    const result = spawnSync(
      process.execPath,
      [validatorPathname(), fileURLToPath(scenePath), fixtureManifest],
      { encoding: "utf8" },
    );
    const report = JSON.parse(result.stdout);

    assert.equal(result.status, 1);
    assert.deepEqual(
      report.issues
        .filter(({ code }) => code === "TASK6_MANIFEST_SECTION_MISSING")
        .map(({ detail }) => detail),
      ["memoryMachine", "rollbackMachine", "forwardBridge", "reverseBridge"],
    );
  } finally {
    rmSync(fixtureDir, { recursive: true, force: true });
  }
});

function validatorPathname() {
  return fileURLToPath(new URL("./validate-algorithm-v0.2.mjs", import.meta.url));
}

test("Task 6 manifest declares the four exact machine boundaries and result algebras", () => {
  const manifest = readManifest();

  assert.deepEqual(
    [
      [manifest.memoryMachine?.entry, manifest.memoryMachine?.input, manifest.memoryMachine?.results, manifest.memoryMachine?.loopIds?.length],
      [manifest.rollbackMachine?.entry, manifest.rollbackMachine?.input, manifest.rollbackMachine?.results, manifest.rollbackMachine?.loopIds?.length],
      [manifest.forwardBridge?.entry, manifest.forwardBridge?.input, manifest.forwardBridge?.results, manifest.forwardBridge?.loopIds?.length],
      [manifest.reverseBridge?.entry, manifest.reverseBridge?.input, manifest.reverseBridge?.results, manifest.reverseBridge?.loopIds?.length],
    ],
    [
      ["alg2_mm_start", "OutboxCommand<\"MM\",MemoryEnvelope>", ["CONFIRMED", "PROPOSED", "REJECTED", "CONFLICT", "SUPERSEDED", "EXPIRED", "PENDING_RETRY", "NO_OP"], 27],
      ["alg2_rb_start", "OutboxCommand<\"RB\",SagaEnvelope<\"RB\",RollbackRequest>>", ["FULL_LOCAL_ROLLBACK", "SELECTIVE_ROLLBACK", "COMPENSATED_PARTIAL", "CONFLICT", "IMPOSSIBLE", "BLOCKED", "FAILED", "INDETERMINATE", "CANCELLED"], 31],
      ["alg2_brf_start", "OutboxCommand<\"BRF\",SagaEnvelope<\"BRF\",ForwardBridgeRequest>>", ["SUCCEEDED", "PARTIAL", "CONFLICT", "FAILED", "INDETERMINATE", "CANCELLED"], 60],
      ["alg2_brr_start", "OutboxCommand<\"BRR\",SagaEnvelope<\"BRR\",ReverseBridgeRequest>>", ["SUCCEEDED", "PARTIAL", "CONFLICT", "FAILED", "INDETERMINATE", "CANCELLED"], 57],
    ],
  );
});

test("Task 6 manifest preserves raw decision and loop oracle multiplicity", () => {
  const manifest = readManifest();
  const task6Decisions = manifest.decisions.filter(({ id }) =>
    /^alg2_(mm|rb|brf|brr)_/.test(id),
  );
  const task6Loops = manifest.loops.filter(({ id }) =>
    /^alg2_(mm|rb|brf|brr)_loop_/.test(id),
  );

  assert.equal(task6Decisions.length, 543);
  assert.deepEqual(task6Decisions[0], {
    id: "alg2_mm_claim_result",
    guards: ["CLAIMED", "ALREADY_ACKED", "LEASE_HELD", "NOT_READY", "DEAD_LETTERED", "HASH_MISMATCH"],
  });
  assert.equal(task6Decisions.at(-1).id, "alg2_brr_rb_recovery_outbox_reconcile_budget");
  assert.equal(task6Loops.length, 175);
  assert.equal(task6Loops[0].id, "alg2_mm_loop_result_receipt_write");
  assert.equal(task6Loops.at(-1).id, "alg2_brr_loop_ack_reconcile_admin_settlement_reconcile");
});

test("Task 6 manifest documents every ordered decision target without normalization", () => {
  const task6 = readManifest().task6Oracle;

  assert.equal(task6.domainDecisionContracts.length, 265);
  assert.equal(task6.consumerDecisionContracts.length, 278);
  assert.deepEqual(task6.domainDecisionContracts[0], [
    "alg2_mm_claim_result",
    [
      ["CLAIMED", "alg2_mm_lease_fence"],
      ["ALREADY_ACKED", "alg2_mm_prior_result_verify"],
      ["LEASE_HELD", "alg2_mm_paused_delivery"],
      ["NOT_READY", "alg2_mm_paused_delivery"],
      ["DEAD_LETTERED", "alg2_mm_prior_dead_letter_verify"],
      ["HASH_MISMATCH", "alg2_mm_claim_integrity_verify"],
    ],
  ]);
  assert.deepEqual(task6.consumerDecisionContracts.at(-1), [
    "alg2_brr_rb_recovery_outbox_reconcile_budget",
    [
      ["RECHECK_ALLOWED", "alg2_brr_rb_recovery_outbox_lookup"],
      ["EXHAUSTED_UNACKED", "alg2_brr_continuation_unresolved_observation"],
    ],
  ]);
});

test("integrated Task 6 scene satisfies the complete immutable submachine validator", () => {
  assert.deepEqual(task6IntegratedFindings(), []);
});

function task6ClaimDecisionFixture() {
  const scene = {
    type: "excalidraw",
    elements: [
      { id: "alg2_mm_claim_result", type: "diamond", x: 0, y: 0, width: 100, height: 100 },
      ...[
        "alg2_mm_lease_fence",
        "alg2_mm_prior_result_verify",
        "alg2_mm_paused_delivery",
        "alg2_mm_prior_dead_letter_verify",
        "alg2_mm_claim_integrity_verify",
      ].map((id, index) => ({ id, type: "rectangle", x: 300, y: index * 150, width: 100, height: 100 })),
    ],
  };
  [
    ["CLAIMED", "alg2_mm_lease_fence"],
    ["ALREADY_ACKED", "alg2_mm_prior_result_verify"],
    ["LEASE_HELD", "alg2_mm_paused_delivery"],
    ["NOT_READY", "alg2_mm_paused_delivery"],
    ["DEAD_LETTERED", "alg2_mm_prior_dead_letter_verify"],
    ["HASH_MISMATCH", "alg2_mm_claim_integrity_verify"],
  ].forEach(([label, to], index) =>
    addBoundArrow(scene, {
      id: `task6-claim-${index}`,
      from: "alg2_mm_claim_result",
      to,
      label,
    }),
  );
  return scene;
}

function task6Codes(scene, manifest = readManifest()) {
  return new Set(
    validator
      .validateTask6Submachines(scene, buildGraph(scene), manifest)
      .map(({ code }) => code),
  );
}

let cachedTask6IntegrationFindings;

function task6IntegratedFindings() {
  if (!cachedTask6IntegrationFindings) {
    const scene = readScene(scenePath);
    cachedTask6IntegrationFindings = validator.validateTask6Submachines(
      scene,
      buildGraph(scene),
      readManifest(),
    );
  }
  return cachedTask6IntegrationFindings;
}

test("immutable Task 6 oracle rejects diagram and manifest double drift", () => {
  const scene = task6ClaimDecisionFixture();
  const manifest = readManifest();
  const claim = manifest.task6Oracle.domainDecisionContracts[0];
  claim[1][0][1] = "alg2_mm_paused_delivery";
  const claimed = scene.elements.find(({ id }) => id === "task6-claim-0");
  claimed.endBinding.elementId = "alg2_mm_paused_delivery";

  assert.ok(task6Codes(scene, manifest).has("TASK6_DECISION_ORACLE_MISMATCH"));
});

test("immutable Task 6 oracle rejects reordered raw decision edges", () => {
  const scene = task6ClaimDecisionFixture();
  const first = scene.elements.findIndex(({ id }) => id === "task6-claim-0");
  const second = scene.elements.findIndex(({ id }) => id === "task6-claim-1");
  [scene.elements[first], scene.elements[second]] = [scene.elements[second], scene.elements[first]];

  assert.ok(task6Codes(scene).has("TASK6_DECISION_CONTRACT_MISMATCH"));
});

test("immutable Task 6 oracle rejects an additive duplicate decision edge", () => {
  const scene = task6ClaimDecisionFixture();
  addBoundArrow(scene, {
    id: "task6-claim-duplicate",
    from: "alg2_mm_claim_result",
    to: "alg2_mm_lease_fence",
    label: "CLAIMED",
  });

  assert.ok(task6Codes(scene).has("TASK6_DECISION_CONTRACT_MISMATCH"));
});

test("immutable Task 6 oracle rejects global raw edge reordering across source rows", () => {
  const scene = structuredClone(readScene(scenePath));
  const left = scene.elements.findIndex(
    ({ id }) => id === "alg2_e_mm_claim_result__claimed__lease_fence",
  );
  const right = scene.elements.findIndex(
    ({ id }) => id === "alg2_e_mm_lease_fence__current_lease_epoch__validate_envelope",
  );
  assert.ok(left >= 0 && right >= 0);
  [scene.elements[left], scene.elements[right]] = [scene.elements[right], scene.elements[left]];

  assert.ok(task6Codes(scene).has("TASK6_EDGE_ORDER_MISMATCH"));
});

test("Task 6 manifest carries every mechanically evaluable named brief oracle", () => {
  const contracts = readManifest().task6Oracle.contracts;

  assert.equal(Object.keys(contracts).length, 111);
  assert.equal(contracts.TASK6_EFFECT_FENCE_CONTRACTS.length, 80);
  assert.equal(contracts.TASK6_EFFECT_RESULT_CONTRACTS.length, 35);
  assert.equal(contracts.TASK6_LOOP_CONTRACTS.length, 175);
  assert.equal(contracts.TASK6_SUCCESSOR_COMMAND_CONTRACTS.length, 71);
  assert.deepEqual(contracts.TASK6_SUCCESSOR_CATEGORY_COUNTS, {
    RESUME: 8,
    RETRY: 53,
    REPLAY: 8,
    RB_RECOVERY: 2,
    TOTAL: 71,
  });
  assert.deepEqual(contracts.TASK6_EFFECT_IDENTITY_FIELDS, [
    "consumer",
    "tenantId",
    "projectId",
    "domainOperationKind",
    "sourceEventId",
    "sourceEventHash",
    "domainEffectPayloadHash",
    "schemaVersion",
  ]);
  assert.equal(contracts.TASK6_DOMAIN_RECOVERY_CAPABILITY_CORE_PREIMAGE_FIELDS.length, 19);
  assert.equal(contracts.TASK6_DOMAIN_RECOVERY_CAPABILITY_RETRY_PREIMAGE_FIELDS.length, 24);
  assert.equal(contracts.TASK6_DOMAIN_RECOVERY_HYDRATION_SOURCE_KEY_ORDER.length, 99);
});

test("immutable Task 6 named-oracle digest rejects semantic manifest drift", () => {
  const scene = { type: "excalidraw", elements: [] };
  const manifest = readManifest();
  manifest.task6Oracle.contracts.TASK6_EFFECT_IDENTITY_FIELDS[3] = "transportKind";
  const findings = validator.validateTask6Submachines(
    scene,
    buildGraph(scene),
    manifest,
  );

  assert.ok(
    findings.some(({ code }) => code === "TASK6_NAMED_ORACLE_MISMATCH"),
  );
});

test("Task 6 graph-theory oracle cannot be omitted behind the aggregate digest", () => {
  const scene = { type: "excalidraw", elements: [] };
  const manifest = readManifest();
  delete manifest.task6Oracle.contracts.TASK6_SCC_ORACLE;

  assert.ok(
    validator
      .validateTask6Submachines(scene, buildGraph(scene), manifest)
      .some(({ code, detail }) =>
        code === "TASK6_SCC_ORACLE_MISSING" && detail === "raw/successor/external"),
  );
});

test("immutable Task 6 validator rejects a renumbered mutation-family catalog", () => {
  const scene = { type: "excalidraw", elements: [] };
  const manifest = readManifest();
  manifest.task6Oracle.mutationFamilies.splice(171, 1);

  assert.ok(
    validator
      .validateTask6Submachines(scene, buildGraph(scene), manifest)
      .some(({ code, detail }) =>
        code === "TASK6_MUTATION_CATALOG_MISMATCH" && detail === "244/245"),
  );
});

test("Task 6 derived-count audit rejects a missing typed restore variant", () => {
  const scene = { type: "excalidraw", elements: [] };
  const manifest = readManifest();
  manifest.task6Oracle.contracts.TASK6_RESTORE_TARGET_CONTRACTS[0][1].pop();

  assert.ok(
    validator
      .validateTask6Submachines(scene, buildGraph(scene), manifest)
      .some(({ code, detail }) =>
        code === "TASK6_RESTORE_VARIANT_COUNT_MISMATCH" && detail === "52/53"),
  );
});

test("immutable Task 6 oracle reports the exact missing effect-fence cardinality", () => {
  const scene = { type: "excalidraw", elements: [] };
  const findings = validator.validateTask6Submachines(
    scene,
    buildGraph(scene),
    readManifest(),
  );

  assert.ok(
    findings.some(
      ({ code, detail }) =>
        code === "TASK6_EFFECT_FENCE_COUNT_MISMATCH" && detail === "0/80",
    ),
  );
});

test("immutable Task 6 oracle reports all 175 absent physical loop backedges", () => {
  const scene = { type: "excalidraw", elements: [] };
  const findings = validator.validateTask6Submachines(
    scene,
    buildGraph(scene),
    readManifest(),
  );

  assert.equal(
    findings.filter(({ code }) => code === "TASK6_LOOP_BACKEDGE_MISSING").length,
    175,
  );
});

test("generic loop seam accepts ordered exhaustedPairs without an exhaustedTarget", () => {
  const scene = {
    type: "excalidraw",
    elements: [
      { id: "budget", type: "diamond", x: 0, y: 0, width: 100, height: 100 },
      { id: "retry", type: "rectangle", x: 300, y: 0, width: 100, height: 100 },
      { id: "failed", type: "rectangle", x: 300, y: 150, width: 100, height: 100 },
      { id: "pending", type: "rectangle", x: 300, y: 300, width: 100, height: 100 },
    ],
  };
  addBoundArrow(scene, { id: "retry-edge", from: "budget", to: "retry", label: "RETRY" });
  addBoundArrow(scene, { id: "failed-edge", from: "budget", to: "failed", label: "FAILED" });
  addBoundArrow(scene, { id: "pending-edge", from: "budget", to: "pending", label: "PENDING" });

  assert.deepEqual(
    validator.validateLoops(buildGraph(scene), {
      loops: [{
        id: "loop",
        from: "budget",
        to: "retry",
        budgetLabel: "RETRY",
        exhaustedPairs: [["FAILED", "failed"], ["PENDING", "pending"]],
      }],
    }),
    [],
  );
});

test("immutable Task 6 oracle reports absent nondecision and process source families", () => {
  const scene = { type: "excalidraw", elements: [] };
  const findings = validator.validateTask6Submachines(
    scene,
    buildGraph(scene),
    readManifest(),
  );

  assert.ok(findings.some(({ code, detail }) =>
    code === "TASK6_NONDECISION_SOURCE_COUNT_MISMATCH" && detail === "0/71"));
  assert.ok(findings.some(({ code, detail }) =>
    code === "TASK6_PROCESS_SOURCE_COUNT_MISMATCH" && detail === "0/77"));
});

test("strict false-transition geometry covers every Task 6 machine prefix", () => {
  for (const prefix of ["mm", "rb", "brf", "brr"]) {
    const scene = sharedDecisionGeometryScene(
      [[0, 0], [100, 0], [0, 100]],
      [[0, 0], [0, 80], [100, 80]],
    );
    scene.elements[0].id = `alg2_${prefix}_router`;
    scene.elements[1].id = `alg2_e_${prefix}_left`;
    scene.elements[1].startBinding.elementId = `alg2_${prefix}_router`;
    scene.elements[1].guard = "LEFT";
    scene.elements[2].id = `alg2_e_${prefix}_right`;
    scene.elements[2].startBinding.elementId = `alg2_${prefix}_router`;
    scene.elements[2].guard = "RIGHT";
    scene.elements.push(
      { id: `alg2_e_${prefix}_left-label`, type: "text", text: "LEFT", originalText: "LEFT", containerId: `alg2_e_${prefix}_left` },
      { id: `alg2_e_${prefix}_right-label`, type: "text", text: "RIGHT", originalText: "RIGHT", containerId: `alg2_e_${prefix}_right` },
    );

    assert.deepEqual(
      validator.validateMutuallyExclusiveArrowCrossings(scene, buildGraph(scene)),
      [{ code: "FALSE_TRANSITION_CROSSING", detail: `alg2_e_${prefix}_left:alg2_e_${prefix}_right` }],
    );
  }
});

test("immutable Task 6 oracle reports all 37 absent M-owned adapters", () => {
  const scene = { type: "excalidraw", elements: [] };
  const findings = validator.validateTask6Submachines(
    scene,
    buildGraph(scene),
    readManifest(),
  );

  assert.ok(findings.some(({ code, detail }) =>
    code === "TASK6_M_ADAPTER_COUNT_MISMATCH" && detail === "0/37"));
});

test("immutable Task 6 oracle reports all 35 absent effect-result algebras", () => {
  const scene = { type: "excalidraw", elements: [] };
  const findings = validator.validateTask6Submachines(
    scene,
    buildGraph(scene),
    readManifest(),
  );

  assert.ok(findings.some(({ code, detail }) =>
    code === "TASK6_EFFECT_RESULT_COUNT_MISMATCH" && detail === "0/35"));
});

test("generic dead-end seam recognizes only the exact Task 6 sink inventory", () => {
  const manifest = readManifest();
  const exactSink = manifest.task6Oracle.contracts.TASK6_EXACT_SINK_IDS[0];
  const graph = buildGraph({
    type: "excalidraw",
    elements: [
      { id: exactSink, type: "rectangle", x: 0, y: 0, width: 100, height: 100 },
      { id: "alg2_mm_undeclared_sink", type: "rectangle", x: 200, y: 0, width: 100, height: 100 },
    ],
  });

  assert.deepEqual(validator.validateDeadEnds(graph, manifest), [
    { code: "ILLEGAL_DEAD_END", detail: "alg2_mm_undeclared_sink" },
  ]);
});

test("generic reachability seam seeds typed Task 6 external producer roots without making them entries", () => {
  const manifest = readManifest();
  const root = "alg2_brf_mapping_ack_recovery_intent_validate";
  const target = "alg2_brf_mapping_ack_recovery_intent_reject";
  const scene = {
    type: "excalidraw",
    elements: [
      { id: root, type: "diamond", x: 0, y: 0, width: 100, height: 100 },
      { id: target, type: "rectangle", x: 300, y: 0, width: 100, height: 100 },
    ],
  };
  addBoundArrow(scene, { id: "external-recovery-reject", from: root, to: target, label: "REJECT" });

  assert.ok(!manifest.entries.includes(root));
  assert.deepEqual(validator.validateReachability(buildGraph(scene), manifest), []);
});

test("immutable Task 6 oracle reports all four absent typed delivery roots", () => {
  const scene = { type: "excalidraw", elements: [] };
  const findings = validator.validateTask6Submachines(
    scene,
    buildGraph(scene),
    readManifest(),
  );

  assert.ok(findings.some(({ code, detail }) =>
    code === "TASK6_DELIVERY_ROOT_COUNT_MISMATCH" && detail === "0/4"));
});

test("Task 6 semantic ownership rejects a differently named canonical writer", () => {
  const scene = task6ClaimDecisionFixture();
  scene.elements.push(
    { id: "alg2_brf_hidden_writer", type: "rectangle", x: 600, y: 0, width: 100, height: 100 },
    { id: "alg2_brf_hidden_writer-label", type: "text", text: "perform canonical design write", originalText: "perform canonical design write", containerId: "alg2_brf_hidden_writer" },
  );

  assert.ok(task6Codes(scene).has("TASK6_CANONICAL_OWNER_VIOLATION"));
});

test("immutable Task 6 physical oracle reports exact synthetic missing-graph deltas", () => {
  const scene = {
    type: "excalidraw",
    elements: [
      { id: "alg2_m_result_gate", type: "diamond", x: 0, y: 0, width: 100, height: 100 },
    ],
  };
  const findings = validator.validateTask6Submachines(
    scene,
    buildGraph(scene),
    readManifest(),
  );

  assert.ok(findings.some(({ code, detail }) =>
    code === "TASK6_NODE_COUNT_MISMATCH" && detail === "1/929"));
  assert.ok(findings.some(({ code, detail }) =>
    code === "TASK6_OWNED_SOURCE_COUNT_MISMATCH" && detail === "0/926"));
  assert.ok(findings.some(({ code, detail }) =>
    code === "TASK6_EDGE_COUNT_MISMATCH" && detail === "0/2478"));
});

test("immutable Task 6 machine manifest digest rejects input algebra drift", () => {
  const scene = { type: "excalidraw", elements: [] };
  const manifest = readManifest();
  manifest.rollbackMachine.input = "OutboxCommand<\"RB\",RollbackRequest>";

  assert.ok(
    validator
      .validateTask6Submachines(scene, buildGraph(scene), manifest)
      .some(({ code }) => code === "TASK6_MACHINE_MANIFEST_MISMATCH"),
  );
});

test("Task 6 semantic labels reject an unmarked durable effect", () => {
  const scene = {
    type: "excalidraw",
    elements: [
      { id: "alg2_mm_persist", type: "rectangle", x: 0, y: 0, width: 100, height: 100 },
      { id: "alg2_mm_persist-label", type: "text", text: "persist memory", originalText: "persist memory", containerId: "alg2_mm_persist" },
    ],
  };

  assert.ok(task6Codes(scene).has("TASK6_DURABLE_EFFECT_LABEL_MISMATCH"));
});

test("arrow-through-node geometry covers Task 6 machine and M-adapter edges", () => {
  for (const edgePrefix of ["mm", "rb", "brf", "brr", "m_task6", "m_mm"]) {
    const scene = {
      type: "excalidraw",
      elements: [
        { id: "alg2_mm_source", type: "rectangle", x: 0, y: 0, width: 100, height: 100 },
        { id: "alg2_mm_blocker", type: "rectangle", x: 200, y: 0, width: 100, height: 100 },
        { id: "alg2_mm_target", type: "rectangle", x: 400, y: 0, width: 100, height: 100 },
        {
          id: `alg2_e_${edgePrefix}_through`,
          type: "arrow",
          x: 100,
          y: 50,
          points: [[0, 0], [300, 0]],
          startBinding: { elementId: "alg2_mm_source" },
          endBinding: { elementId: "alg2_mm_target" },
        },
      ],
    };

    assert.deepEqual(validator.validateArrowThroughNodes(scene), [
      { code: "ARROW_THROUGH_UNRELATED_NODE", detail: `alg2_e_${edgePrefix}_through:alg2_mm_blocker` },
    ]);
  }
});

test("Task 6 scene audit rejects an unbound machine arrow before graph construction drops it", () => {
  const scene = {
    type: "excalidraw",
    elements: [
      { id: "alg2_mm_source", type: "rectangle", x: 0, y: 0, width: 100, height: 100 },
      { id: "alg2_mm_target", type: "rectangle", x: 300, y: 0, width: 100, height: 100 },
      {
        id: "alg2_e_mm_unbound",
        type: "arrow",
        x: 100,
        y: 50,
        points: [[0, 0], [200, 0]],
        startBinding: { elementId: "alg2_mm_source" },
      },
    ],
  };

  assert.ok(task6Codes(scene).has("TASK6_ARROW_UNBOUND"));
});

test("Task 6 standalone geometry rejects overlapping machine nodes", () => {
  const scene = {
    type: "excalidraw",
    elements: [
      { id: "alg2_mm_overlap_a", type: "rectangle", x: 0, y: 0, width: 100, height: 100 },
      { id: "alg2_mm_overlap_b", type: "diamond", x: 50, y: 50, width: 100, height: 100 },
    ],
  };

  assert.ok(task6Codes(scene).has("SHAPE_OVERLAP"));
});

test("Task 6 geometry audits a collinear Task6-to-baseline arrow pair", () => {
  const scene = {
    type: "excalidraw",
    elements: [
      {
        id: "alg2_e_mm_cross_scope",
        type: "arrow",
        x: 0,
        y: 0,
        points: [[0, 0], [100, 0]],
        startBinding: { elementId: "alg2_mm_source" },
        endBinding: { elementId: "alg2_mm_target" },
      },
      {
        id: "alg2_e_legacy_cross_scope",
        type: "arrow",
        x: 50,
        y: 0,
        points: [[0, 0], [100, 0]],
        startBinding: { elementId: "alg2_legacy_source" },
        endBinding: { elementId: "alg2_legacy_target" },
      },
      { id: "alg2_e_mm_cross_scope-label", type: "text", text: "TASK6", originalText: "TASK6", containerId: "alg2_e_mm_cross_scope" },
      { id: "alg2_e_legacy_cross_scope-label", type: "text", text: "LEGACY", originalText: "LEGACY", containerId: "alg2_e_legacy_cross_scope" },
    ],
  };

  assert.ok(task6Codes(scene).has("TASK6_CROSS_ARROW_COLLINEAR_AMBIGUITY"));
});

test("Task 6 baseline oracle rejects result-gate binding removal change and reorder", () => {
  assert.equal(typeof validator.validateTask6BaselineImmutability, "function");
  const source = readScene(scenePath);
  for (const [attack, mutate] of [
    ["removal", (bindings) => bindings.splice(0, 1)],
    ["change", (bindings) => { bindings[0].type = "text"; }],
    ["reorder", (bindings) => { [bindings[0], bindings[1]] = [bindings[1], bindings[0]]; }],
  ]) {
    const scene = structuredClone(source);
    const gate = scene.elements.find(({ id }) => id === "alg2_m_result_gate");
    mutate(gate.boundElements);
    assert.ok(
      validator
        .validateTask6BaselineImmutability(scene, readManifest())
        .some(({ code }) => code === "TASK6_RESULT_GATE_BASELINE_BINDINGS_MISMATCH"),
      attack,
    );
  }
});

test("Task 6 baseline oracle rejects a Task 1–5 element mutation", () => {
  const scene = readScene(scenePath);
  const legacy = scene.elements.find(({ id }) => id === "alg2_title");
  assert.ok(legacy, "pinned Task 1–5 title must exist");
  legacy.x += 1;

  assert.ok(
    validator
      .validateTask6BaselineImmutability(scene, readManifest())
      .some(({ code }) => code === "TASK6_BASELINE_IMMUTABILITY_MISMATCH"),
  );
});

test("Task 6 dominance rejects a durable effect path that bypasses its current-lease fence", () => {
  const scene = {
    type: "excalidraw",
    elements: [
      { id: "alg2_mm_start", type: "ellipse", x: 0, y: 0, width: 100, height: 100 },
      { id: "alg2_mm_persist_lease_fence", type: "diamond", x: 250, y: 0, width: 100, height: 100 },
      { id: "alg2_mm_persist", type: "rectangle", x: 500, y: 0, width: 100, height: 100 },
      { id: "alg2_mm_lease_lost_observation", type: "rectangle", x: 500, y: 200, width: 100, height: 100 },
    ],
  };
  addBoundArrow(scene, { id: "to-fence", from: "alg2_mm_start", to: "alg2_mm_persist_lease_fence", label: "PERSIST" });
  addBoundArrow(scene, { id: "current", from: "alg2_mm_persist_lease_fence", to: "alg2_mm_persist", label: "CURRENT_LEASE_EPOCH" });
  addBoundArrow(scene, { id: "stale", from: "alg2_mm_persist_lease_fence", to: "alg2_mm_lease_lost_observation", label: "STALE_OR_RENEWAL_FAILED" });
  addBoundArrow(scene, { id: "bypass", from: "alg2_mm_start", to: "alg2_mm_persist", label: "BYPASS" });

  assert.ok(task6Codes(scene).has("TASK6_EFFECT_FENCE_DOMINANCE_VIOLATION"));
});
