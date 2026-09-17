import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  DEFAULT_EVIDENCE_MAP_PATH,
  DEFAULT_EVIDENCE_MAP_REPORT_PATH,
  DEFAULT_INPUT_PATHS,
  generateEvidenceMap,
  readEvidenceMap,
  validateEvidenceMap,
  writeEvidenceMapArtifacts,
} from "./validate-algorithm-v0.2.evidence-map.mjs";

const EXPECTED_INPUT_HASHES = Object.freeze({
  scene: "sha256:e9893b965d1617a7eef897552a2855cf0b8fe75d59fcdd2a526765b85e36e364",
  manifest: "sha256:49e1afed4eeded3cf573e238d4284674db6a887dc4b0adc8041c7ba1b0aef1e7",
  evidenceLedger: "sha256:879f175c48445466f77d213504f119fa8734dcd9cd362df7a6a1f52ee8e2a809",
  decisionRegister: "sha256:f8f89be8f98441f68e3516e3bbec8b2d5f1eafd21404384a970528920c90234f",
  sourceRegistry: "sha256:40488c64affc6f1fc7ceb4cb4c0a7069183d3a6debc7ab655306a0fcbfd00965",
  contradictions: "sha256:07f060287b85f2a9e13c018f06a229ba001bb9329ac5fff2e338b5e9a1f6ed65",
  redTeam: "sha256:a9938f75ef25f4404849a9a33e73a1193291ac755e40ca411a84283a75a7e908",
  catalog: "sha256:4ad144deaed4a6c562445f7745cb57e2cf6f4501430508c78610b2479d1fd6eb",
  spec: "sha256:7938e1a84b3acd0ac85abec0ad0008d054e9fa1bfa4d879ac0535ff6c7613257",
  plan: "sha256:d330f90bff44bf32335cc85a6864e91a824687db52ea94cce7837c64265754c5",
  task7Brief: "sha256:297f31741c9eae049750d770c9ac1b6a89efa839df44d695ab3ce6b18a7dcc16",
  task7Oracle: "sha256:1ccbc7f1865d06985c3d348deb4a783c55794eccd6bdb1f7e864e3642aa73805",
});

function clone(value) {
  return structuredClone(value);
}

function issueCodes(map, inputPaths = DEFAULT_INPUT_PATHS) {
  return new Set(validateEvidenceMap(map, inputPaths).map(({ code }) => code));
}

function assertMutationRejected(map, expectedCode, inputPaths = DEFAULT_INPUT_PATHS) {
  const codes = issueCodes(map, inputPaths);
  assert.ok(codes.has(expectedCode), `expected ${expectedCode}; received ${[...codes].join(", ")}`);
}

test("the generated map resolves every frozen raw scene element exactly once", () => {
  const map = generateEvidenceMap();
  assert.equal(map.schemaVersion, "1.0.0");
  assert.deepEqual(map.inputHashes, EXPECTED_INPUT_HASHES);
  assert.equal(
    map.rowsSha256,
    "sha256:01cea1f0d446f7475df1accddaea656d6f8d0c8988f01f530860195ff5cb8d0d",
  );
  assert.equal(map.rows.length, 9_138);
  assert.equal(map.coverage.sceneElementCount, 9_138);
  assert.equal(map.coverage.mapRowCount, 9_138);
  assert.equal(map.coverage.uniqueSemanticOwners, 1_314);
  assert.deepEqual(map.coverage.byElementType, {
    arrow: 3_253,
    diamond: 767,
    ellipse: 16,
    rectangle: 530,
    text: 4_572,
  });
  assert.deepEqual(map.coverage.byTraceKind, {
    EMPIRICAL: 264,
    MECHANICAL: 8_863,
    SCOPE: 11,
  });
  assert.equal(new Set(map.rows.map(({ elementId }) => elementId)).size, 9_138);
  assert.ok(map.rows.every(({ reversalCondition }) => reversalCondition.trim().length > 0));
  assert.equal("prefixRules" in map, false);
  assert.equal(
    map.rows.find(({ elementId }) => elementId === "alg2_a_affected_indeterminate").traceKind,
    "MECHANICAL",
    "a catalogued recovery branch must not inherit empirical evidence from a broad prefix",
  );
  assert.deepEqual(
    map.rows.find(({ elementId }) => elementId === "alg2_m_intent").redTeamRefs,
    ["RT-05", "RT-06"],
    "RT-45 must not absorb later falsification-plan sections",
  );
  assert.deepEqual(validateEvidenceMap(map), []);
});

test("semantic mapping audit covers every evidence family with exact representative lineage", () => {
  const rows = new Map(generateEvidenceMap().rows.map((row) => [row.elementId, row]));
  const expectedFamilies = {
    alg2_m_authorize: ["EMPIRICAL", ["DR-20"], ["C0029"]],
    alg2_m_intent: ["EMPIRICAL", ["DR-03"], ["C0011", "C0042"]],
    alg2_a_authority_gate: ["EMPIRICAL", ["DR-08"], ["C0006", "C0045"]],
    alg2_a_d22: ["EMPIRICAL", ["DR-09", "DR-23"], ["C0001", "C0007"]],
    alg2_a_creative_scope: ["EMPIRICAL", ["DR-04", "DR-21"], ["C0036", "C0038"]],
    alg2_a_taste_modalities: ["EMPIRICAL", ["DR-05"], ["C0023", "C0031"]],
    alg2_a_design_debt: ["MECHANICAL", ["DR-08", "DR-09"], []],
    alg2_a_ds_available: ["EMPIRICAL", ["DR-08"], ["C0006", "C0045"]],
    alg2_a_no_existing_ds: ["EMPIRICAL", ["DR-09"], ["C0001", "C0007"]],
    alg2_a_greenfield_seed: ["EMPIRICAL", ["DR-06"], ["C0040", "C0041"]],
    alg2_b_strategy: ["EMPIRICAL", ["DR-06", "DR-12", "DR-22"], ["C0027", "C0043"]],
    alg2_b_strategy_portfolio: ["EMPIRICAL", ["DR-07"], ["C0040", "C0041"]],
    alg2_b_egress: ["EMPIRICAL", ["DR-20", "DR-21"], ["C0028", "C0030"]],
    alg2_b_compile_ast: ["EMPIRICAL", ["DR-10"], ["C0018", "C0053"]],
    alg2_b_apply: ["EMPIRICAL", ["DR-10", "DR-11", "DR-19"], ["C0024", "C0025"]],
    alg2_b_semantic_checkpoint: ["EMPIRICAL", ["DR-15"], ["C0024", "C0026"]],
    alg2_b_cost_settle: ["MECHANICAL", ["DR-12", "DR-22"], []],
    alg2_c_validation_barrier: ["EMPIRICAL", ["DR-01", "DR-17"], ["C0033", "C0056", "C0057"]],
    alg2_c_repair_eligibility: ["EMPIRICAL", ["DR-14", "DR-22"], ["C0019", "C0022"]],
    alg2_c_preview_payload: ["EMPIRICAL", ["DR-11", "DR-15"], ["C0024", "C0026"]],
    alg2_c_approval_request: ["EMPIRICAL", ["DR-20"], ["C0029"]],
    alg2_c_cm100: ["EMPIRICAL", ["DR-11", "DR-19"], ["C0024", "C0025"]],
  };
  for (const [elementId, [traceKind, decisionRefs, claimRefs]] of Object.entries(expectedFamilies)) {
    const row = rows.get(elementId);
    assert.ok(row, elementId);
    assert.equal(row.traceKind, traceKind, elementId);
    assert.deepEqual(row.decisionRefs, decisionRefs, `${elementId}: decisions`);
    assert.deepEqual(row.claimRefs, claimRefs, `${elementId}: claims`);
    if (traceKind === "EMPIRICAL") assert.ok(row.sourceRefs.length > 0, `${elementId}: exact source lineage`);
    else assert.deepEqual(row.sourceRefs, [], `${elementId}: no invented source lineage`);
  }
});

test("the complete research freeze validates all claim-source lineage without inventing scene mappings", () => {
  const map = generateEvidenceMap();
  assert.deepEqual(map.researchRegistry, {
    claimCount: 72,
    sourceCount: 77,
    contradictionCount: 14,
  });
  assert.ok(map.rows.every((row) => row.claimRefs.every((ref) => Number(ref.slice(1)) < 59)));
  assert.ok(map.rows.every((row) => row.sourceRefs.every((ref) => Number(ref.slice(1)) < 65)));
  assert.ok(map.rows.every((row) =>
    !row.contradictionRefs.includes("CT-013") && !row.contradictionRefs.includes("CT-014")
  ));

  const temp = mkdtempSync(join(tmpdir(), "algorithm-v02-research-lineage-"));
  try {
    const ledger = readFileSync(DEFAULT_INPUT_PATHS.evidenceLedger, "utf8");
    const badLedgerPath = join(temp, "05-evidence-ledger.csv");
    const badLedger = ledger.split("\n").map((line) =>
      line.startsWith('"C0072"') ? line.replace('"S0075"', '"S9999"') : line
    ).join("\n");
    assert.notEqual(badLedger, ledger);
    writeFileSync(badLedgerPath, badLedger);
    assert.throws(
      () => generateEvidenceMap({ ...DEFAULT_INPUT_PATHS, evidenceLedger: badLedgerPath }),
      /C0072.*S9999/i,
    );

    const sources = readFileSync(DEFAULT_INPUT_PATHS.sourceRegistry, "utf8");
    const missingSourcePath = join(temp, "04-source-registry.csv");
    writeFileSync(
      missingSourcePath,
      sources.split("\n").filter((line) => !line.startsWith('"S0077"')).join("\n"),
    );
    assert.throws(
      () => generateEvidenceMap({ ...DEFAULT_INPUT_PATHS, sourceRegistry: missingSourcePath }),
      /source registry.*S0077/i,
    );

    const contradictions = readFileSync(DEFAULT_INPUT_PATHS.contradictions, "utf8");
    const missingContradictionPath = join(temp, "06-contradictions.md");
    writeFileSync(
      missingContradictionPath,
      contradictions.replace(/^## CT-014[\s\S]*$/m, ""),
    );
    assert.throws(
      () => generateEvidenceMap({ ...DEFAULT_INPUT_PATHS, contradictions: missingContradictionPath }),
      /contradiction registry.*CT-014/i,
    );
  } finally {
    rmSync(temp, { force: true, recursive: true });
  }
});

test("permission and approval nodes use only the direct C0029 to S0031 lineage", () => {
  const rows = generateEvidenceMap().rows;
  const byId = new Map(rows.map((row) => [row.elementId, row]));
  for (const semanticOwner of [
    "alg2_m_authorize",
    "alg2_c_approval_requirements",
    "alg2_c_approval_request",
    "alg2_c_approval_command",
    "alg2_c_ap_gate",
  ]) {
    const policyRows = rows.filter((row) =>
      row.semanticOwner === semanticOwner
      && (row.role === "semantic-node" || row.role === "semantic-label")
    );
    assert.equal(policyRows.length, 2, `${semanticOwner}: node and bound label`);
    for (const row of policyRows) {
      assert.deepEqual(row.decisionRefs, ["DR-20"], `${row.elementId}: decision`);
      assert.deepEqual(row.claimRefs, ["C0029"], `${row.elementId}: claim`);
      assert.deepEqual(row.sourceRefs, ["S0031"], `${row.elementId}: source`);
    }
  }
  assert.deepEqual(byId.get("alg2_b_egress").claimRefs, ["C0028", "C0030"]);
});

test("logic-only debt and cost mechanisms cannot masquerade as empirical evidence", () => {
  const baseline = generateEvidenceMap();
  for (const [elementId, rationalePattern, reversalPattern] of [
    ["alg2_a_design_debt", /RT-12.*no evidence-ledger claim/i, /consistency.*quality.*debt/i],
    ["alg2_b_cost_settle", /no evidence-ledger claim.*cost settlement/i, /settles actual.*releases unused/i],
  ]) {
    const row = baseline.rows.find((candidate) => candidate.elementId === elementId);
    assert.equal(row.traceKind, "MECHANICAL", elementId);
    assert.deepEqual(row.claimRefs, []);
    assert.deepEqual(row.sourceRefs, []);
    assert.deepEqual(row.contradictionRefs, []);
    assert.deepEqual(row.redTeamRefs, []);
    assert.match(row.rationale, rationalePattern);
    assert.match(row.reversalCondition, reversalPattern);

    const map = clone(baseline);
    const mutated = map.rows.find((candidate) => candidate.elementId === elementId);
    mutated.claimRefs = ["C0022"];
    mutated.sourceRefs = ["S0022"];
    assertMutationRejected(map, "EVIDENCE_MAP_NON_EMPIRICAL_EVIDENCE_FORBIDDEN");
  }

  for (const elementId of ["alg2_e_a_debt_consistency", "alg2_e_b_cost_viability"]) {
    const row = baseline.rows.find((candidate) => candidate.elementId === elementId);
    assert.match(row.reversalCondition, new RegExp(elementId));
    assert.match(row.reversalCondition, /source, guard, target/i);
  }
});

test("semantic evidence families reject cross-family lineage swaps", () => {
  const baseline = generateEvidenceMap();
  const byId = new Map(baseline.rows.map((row, index) => [row.elementId, index]));
  for (const [targetId, donorId] of [
    ["alg2_a_ds_available", "alg2_a_greenfield_seed"],
    ["alg2_c_approval_request", "alg2_a_d22"],
    ["alg2_b_compile_ast", "alg2_b_semantic_checkpoint"],
    ["alg2_c_validation_barrier", "alg2_c_repair_eligibility"],
  ]) {
    const map = clone(baseline);
    const target = map.rows[byId.get(targetId)];
    const donor = map.rows[byId.get(donorId)];
    for (const field of [
      "decisionRefs", "claimRefs", "sourceRefs", "contradictionRefs", "redTeamRefs",
    ]) target[field] = clone(donor[field]);
    target.reversalCondition = donor.reversalCondition;
    assertMutationRejected(map, "EVIDENCE_MAP_DECISION_REF_MISMATCH");
  }
});

test("the checked-in map is byte-stable with the deterministic generator", () => {
  const checkedIn = readEvidenceMap(DEFAULT_EVIDENCE_MAP_PATH);
  assert.deepEqual(checkedIn, generateEvidenceMap());
  assert.deepEqual(validateEvidenceMap(checkedIn), []);
  assert.equal(
    createHash("sha256").update(readFileSync(DEFAULT_EVIDENCE_MAP_PATH)).digest("hex"),
    "fef2d18f8226570222faac6d637192fdd749e10a04ccab76305677726857827a",
  );
});

test("the checked-in report is byte-stable with deterministic regeneration", () => {
  const temp = mkdtempSync(join(tmpdir(), "algorithm-v02-evidence-map-report-"));
  try {
    const mapPath = join(temp, "algorithm-v0.2-evidence-map.json");
    const reportPath = join(temp, "algorithm-v0.2-evidence-map-report.md");
    writeEvidenceMapArtifacts({ mapPath, reportPath });
    const checkedInReport = readFileSync(DEFAULT_EVIDENCE_MAP_REPORT_PATH, "utf8");
    assert.equal(checkedInReport, readFileSync(reportPath, "utf8"));
    assert.equal(
      createHash("sha256").update(checkedInReport).digest("hex"),
      "9086882cc160fae82c5193054b037dd651504d21df433b5707b6c91dac11198b",
    );
    assert.match(checkedInReport, /Task 7 oracle provenance/);
    assert.match(
      checkedInReport,
      /Physical authoritative brief bytes \| `sha256:297f31741c9eae049750d770c9ac1b6a89efa839df44d695ab3ce6b18a7dcc16`/,
    );
    assert.match(checkedInReport, /Manifest contract schema \| `task7-contracts-v9`/);
    assert.match(checkedInReport, /72 claims.*77 sources.*14 contradictions/i);
    assert.match(checkedInReport, /22 representative evidence families/);
    assert.match(checkedInReport, /P2 — 0 open findings/);
  } finally {
    rmSync(temp, { force: true, recursive: true });
  }
});

test("coverage fails closed on a missing, duplicate, or extra raw element row", () => {
  const baseline = generateEvidenceMap();

  const missing = clone(baseline);
  missing.rows.pop();
  assertMutationRejected(missing, "EVIDENCE_MAP_ELEMENT_MISSING");

  const duplicate = clone(baseline);
  duplicate.rows.push(clone(duplicate.rows[0]));
  assertMutationRejected(duplicate, "EVIDENCE_MAP_ELEMENT_DUPLICATE");

  const extra = clone(baseline);
  extra.rows.push({ ...clone(extra.rows[0]), elementId: "not-in-frozen-scene" });
  assertMutationRejected(extra, "EVIDENCE_MAP_ELEMENT_EXTRA");
});

test("the evidence-map document, input hashes, and rows use exact closed schemas", () => {
  const baseline = generateEvidenceMap();
  const mutations = [
    ["EVIDENCE_MAP_TOP_LEVEL_SCHEMA_INVALID", (map) => { map.provenance = {}; }],
    ["EVIDENCE_MAP_INPUT_HASH_SCHEMA_INVALID", (map) => { map.inputHashes.unreviewed = "sha256:" + "0".repeat(64); }],
    ["EVIDENCE_MAP_INPUT_HASH_SCHEMA_INVALID", (map) => { delete map.inputHashes.task7Brief; }],
    ["EVIDENCE_MAP_ROW_SCHEMA_INVALID", (map) => { map.rows[0].evidence = ["author assertion"]; }],
    ["EVIDENCE_MAP_ROW_SCHEMA_INVALID", (map) => { map.rows[0].provenance = { source: "unregistered" }; }],
    ["EVIDENCE_MAP_TASK7_ORACLE_SCHEMA_INVALID", (map) => { map.task7Oracle.unreviewed = true; }],
    ["EVIDENCE_MAP_TASK7_ORACLE_MISMATCH", (map) => { map.task7Oracle.briefSha256 = "sha256:" + "0".repeat(64); }],
    ["EVIDENCE_MAP_TASK7_ORACLE_MISMATCH", (map) => { map.task7Oracle.briefFileSha256 = "sha256:" + "0".repeat(64); }],
    ["EVIDENCE_MAP_TASK7_ORACLE_MISMATCH", (map) => { map.task7Oracle.manifestContractSchemaVersion = "task7-contracts-v8"; }],
    ["EVIDENCE_MAP_RESEARCH_REGISTRY_SCHEMA_INVALID", (map) => { map.researchRegistry.unreviewed = true; }],
    ["EVIDENCE_MAP_RESEARCH_REGISTRY_MISMATCH", (map) => { map.researchRegistry.claimCount = 58; }],
    ["EVIDENCE_MAP_ARTIFACT_MISMATCH", (map) => { map.artifact = "lookalike-evidence-map"; }],
    ["EVIDENCE_MAP_DESCRIPTION_MISMATCH", (map) => { map.description = ""; }],
  ];
  for (const [expectedCode, mutate] of mutations) {
    const map = clone(baseline);
    mutate(map);
    assertMutationRejected(map, expectedCode);
  }
});

test("malformed rows return stable schema issues instead of throwing", () => {
  const baseline = generateEvidenceMap();
  for (const malformedRow of [null, [], "row", 17]) {
    const map = clone(baseline);
    map.rows[0] = malformedRow;
    assert.doesNotThrow(() => validateEvidenceMap(map));
    assertMutationRejected(map, "EVIDENCE_MAP_ROW_SCHEMA_INVALID");
  }
  for (const [field, value] of [
    ["elementId", null],
    ["decisionRefs", "DR-08"],
    ["claimRefs", {}],
    ["sourceRefs", ["S0001", null]],
    ["rationale", false],
  ]) {
    const map = clone(baseline);
    map.rows[0][field] = value;
    assert.doesNotThrow(() => validateEvidenceMap(map));
    assertMutationRejected(map, "EVIDENCE_MAP_ROW_SCHEMA_INVALID");
  }
});

test("container and semantic-owner cycles fail with stable input issues", () => {
  const baseline = generateEvidenceMap();
  const sourceScene = JSON.parse(readFileSync(DEFAULT_INPUT_PATHS.scene, "utf8"));
  const temp = mkdtempSync(join(tmpdir(), "algorithm-v02-evidence-map-cycles-"));
  try {
    const containerCycle = clone(sourceScene);
    const boundLabels = containerCycle.elements.filter((element) =>
      element.type === "text" && element.containerId &&
      containerCycle.elements.some(({ id, type }) => id === element.containerId && type !== "arrow")
    ).slice(0, 2);
    assert.equal(boundLabels.length, 2);
    boundLabels[0].containerId = boundLabels[1].id;
    boundLabels[1].containerId = boundLabels[0].id;
    const containerCyclePath = join(temp, "container-cycle.excalidraw");
    writeFileSync(containerCyclePath, JSON.stringify(containerCycle));
    assert.throws(
      () => generateEvidenceMap({ ...DEFAULT_INPUT_PATHS, scene: containerCyclePath }),
      /semantic owner cycle/i,
    );
    assertMutationRejected(
      baseline,
      "EVIDENCE_MAP_INPUT_INVALID",
      { ...DEFAULT_INPUT_PATHS, scene: containerCyclePath },
    );

    const ownerCycle = clone(sourceScene);
    const arrows = ownerCycle.elements.filter(({ type }) => type === "arrow").slice(0, 2);
    assert.equal(arrows.length, 2);
    arrows[0].startBinding.elementId = arrows[1].id;
    arrows[1].startBinding.elementId = arrows[0].id;
    const ownerCyclePath = join(temp, "owner-cycle.excalidraw");
    writeFileSync(ownerCyclePath, JSON.stringify(ownerCycle));
    assert.throws(
      () => generateEvidenceMap({ ...DEFAULT_INPUT_PATHS, scene: ownerCyclePath }),
      /semantic owner cycle/i,
    );
    assertMutationRejected(
      baseline,
      "EVIDENCE_MAP_INPUT_INVALID",
      { ...DEFAULT_INPUT_PATHS, scene: ownerCyclePath },
    );
  } finally {
    rmSync(temp, { force: true, recursive: true });
  }
});

test("scene-derived type, owner, role, module, and group rule are not author assertions", () => {
  const baseline = generateEvidenceMap();
  const mutations = [
    ["EVIDENCE_MAP_ELEMENT_TYPE_MISMATCH", (map) => { map.rows[0].elementType = "text"; }],
    ["EVIDENCE_MAP_OWNER_MISMATCH", (map) => { map.rows[0].semanticOwner = "alg2_m_start"; }],
    ["EVIDENCE_MAP_ROLE_MISMATCH", (map) => { map.rows[0].role = "transition"; }],
    ["EVIDENCE_MAP_MODULE_MISMATCH", (map) => { map.rows[0].module = "C"; }],
    ["EVIDENCE_MAP_GROUP_RULE_UNSUPPORTED", (map) => { map.rows[0].groupRule = "PREFIX_INHERITANCE"; }],
  ];
  for (const [expectedCode, mutate] of mutations) {
    const map = clone(baseline);
    mutate(map);
    assertMutationRejected(map, expectedCode);
  }
});

test("empirical rows reject invalid decisions, claims, sources, and mismatched claim lineage", () => {
  const baseline = generateEvidenceMap();
  const empiricalIndex = baseline.rows.findIndex(({ traceKind }) => traceKind === "EMPIRICAL");
  assert.notEqual(empiricalIndex, -1);
  const mutations = [
    ["EVIDENCE_MAP_DECISION_REF_INVALID", (row) => { row.decisionRefs = ["DR-99"]; }],
    ["EVIDENCE_MAP_CLAIM_REF_INVALID", (row) => { row.claimRefs = ["C9999"]; }],
    ["EVIDENCE_MAP_SOURCE_REF_INVALID", (row) => { row.sourceRefs = ["S9999"]; }],
    ["EVIDENCE_MAP_CLAIM_SOURCE_MISMATCH", (row) => { row.sourceRefs = []; }],
    ["EVIDENCE_MAP_DECISION_CLAIM_MISMATCH", (row) => { row.decisionRefs = ["DR-24"]; }],
    ["EVIDENCE_MAP_CONTRADICTION_REF_INVALID", (row) => { row.contradictionRefs = ["CT-999"]; }],
    ["EVIDENCE_MAP_RED_TEAM_REF_INVALID", (row) => { row.redTeamRefs = ["RT-99"]; }],
  ];
  for (const [expectedCode, mutate] of mutations) {
    const map = clone(baseline);
    mutate(map.rows[empiricalIndex]);
    assertMutationRejected(map, expectedCode);
  }
});

test("empirical and non-empirical rows cannot trade reversal conditions for empty prose", () => {
  const baseline = generateEvidenceMap();
  const empiricalIndex = baseline.rows.findIndex(({ traceKind }) => traceKind === "EMPIRICAL");
  const mechanicalIndex = baseline.rows.findIndex(({ traceKind }) => traceKind === "MECHANICAL");

  const missingReversal = clone(baseline);
  missingReversal.rows[empiricalIndex].reversalCondition = "";
  assertMutationRejected(missingReversal, "EVIDENCE_MAP_REVERSAL_MISSING");

  const missingRationale = clone(baseline);
  missingRationale.rows[mechanicalIndex].rationale = "";
  assertMutationRejected(missingRationale, "EVIDENCE_MAP_NON_EMPIRICAL_RATIONALE_MISSING");

  const masqueradingMechanic = clone(baseline);
  masqueradingMechanic.rows[mechanicalIndex].claimRefs = ["C0001"];
  masqueradingMechanic.rows[mechanicalIndex].sourceRefs = ["S0001"];
  assertMutationRejected(masqueradingMechanic, "EVIDENCE_MAP_NON_EMPIRICAL_EVIDENCE_FORBIDDEN");
});

test("mechanical reversal conditions identify the concrete contract that invalidates the trace", () => {
  const rows = generateEvidenceMap().rows;
  const semanticNode = rows.find(({ elementId }) => elementId === "alg2_a_affected_indeterminate");
  const transition = rows.find(({ role }) => role === "transition");
  const transitionLabel = rows.find(({ role }) => role === "transition-label");
  const semanticLabel = rows.find(({ role, traceKind }) =>
    role === "semantic-label" && traceKind === "MECHANICAL"
  );
  assert.match(semanticNode.reversalCondition, /exact node contract/i);
  assert.match(transition.reversalCondition, new RegExp(transition.elementId));
  assert.match(transition.reversalCondition, /source, guard, target/i);
  assert.match(transitionLabel.reversalCondition, /bound arrow label/i);
  assert.match(semanticLabel.reversalCondition, /bound label content/i);
  for (const row of [semanticNode, transition, transitionLabel, semanticLabel]) {
    assert.doesNotMatch(row.reversalCondition, /changes semantic role or adjacency/i);
  }
});

test("rows and all frozen inputs are content-addressed", () => {
  const baseline = generateEvidenceMap();

  const staleRows = clone(baseline);
  staleRows.rowsSha256 = "sha256:" + "0".repeat(64);
  assertMutationRejected(staleRows, "EVIDENCE_MAP_ROWS_HASH_STALE");

  for (const inputName of [
    "scene",
    "manifest",
    "evidenceLedger",
    "decisionRegister",
    "sourceRegistry",
    "contradictions",
  ]) {
    const staleInput = clone(baseline);
    staleInput.inputHashes[inputName] = "sha256:" + "0".repeat(64);
    assertMutationRejected(staleInput, "EVIDENCE_MAP_INPUT_HASH_STALE");
  }

  const temp = mkdtempSync(join(tmpdir(), "algorithm-v02-evidence-map-"));
  try {
    for (const [inputName, fileName] of [
      ["evidenceLedger", "05-evidence-ledger.csv"],
      ["sourceRegistry", "04-source-registry.csv"],
      ["contradictions", "06-contradictions.md"],
    ]) {
      const changedPath = join(temp, fileName);
      writeFileSync(changedPath, readFileSync(DEFAULT_INPUT_PATHS[inputName], "utf8") + "\n");
      assertMutationRejected(
        baseline,
        "EVIDENCE_MAP_INPUT_HASH_STALE",
        { ...DEFAULT_INPUT_PATHS, [inputName]: changedPath },
      );
    }
  } finally {
    rmSync(temp, { force: true, recursive: true });
  }
});

test("Task 7 brief, oracle, and exact manifest contract are pinned provenance", () => {
  const map = generateEvidenceMap();
  assert.deepEqual(map.task7Oracle, {
    briefSha256: "sha256:297f31741c9eae049750d770c9ac1b6a89efa839df44d695ab3ce6b18a7dcc16",
    briefFileSha256: EXPECTED_INPUT_HASHES.task7Brief,
    manifestContractSchemaVersion: "task7-contracts-v9",
    manifestContractSha256: "sha256:f6ffcccd7ba3f1a79247eacac9008c1f49422e0aaa6f6f2cec064c2c7995cba8",
    oracleFileSha256: EXPECTED_INPUT_HASHES.task7Oracle,
  });
});

test("matched regeneration cannot bless malformed, semantically stale, or stale-oracle inputs", () => {
  const baseline = generateEvidenceMap();
  const temp = mkdtempSync(join(tmpdir(), "algorithm-v02-evidence-map-task7-"));
  try {
    const manifest = JSON.parse(readFileSync(DEFAULT_INPUT_PATHS.manifest, "utf8"));
    const malformedManifestPath = join(temp, "malformed-manifest.json");
    writeFileSync(malformedManifestPath, JSON.stringify({ ...manifest, decisions: null }));
    assert.throws(
      () => generateEvidenceMap({ ...DEFAULT_INPUT_PATHS, manifest: malformedManifestPath }),
      /manifest.*malformed/i,
    );
    assertMutationRejected(
      baseline,
      "EVIDENCE_MAP_INPUT_INVALID",
      { ...DEFAULT_INPUT_PATHS, manifest: malformedManifestPath },
    );

    const staleManifestPath = join(temp, "stale-manifest.json");
    manifest.task7Contracts.schemaVersion = "task7-contracts-v8";
    writeFileSync(staleManifestPath, JSON.stringify(manifest));
    assert.throws(
      () => generateEvidenceMap({ ...DEFAULT_INPUT_PATHS, manifest: staleManifestPath }),
      /Task 7 manifest.*mismatch/i,
    );

    const staleOraclePath = join(temp, "validate-algorithm-v0.2.task7-oracle.mjs");
    writeFileSync(
      staleOraclePath,
      readFileSync(DEFAULT_INPUT_PATHS.task7Oracle, "utf8") + "\n",
    );
    assert.throws(
      () => generateEvidenceMap({ ...DEFAULT_INPUT_PATHS, task7Oracle: staleOraclePath }),
      /frozen input task7Oracle/i,
    );
    assertMutationRejected(
      baseline,
      "EVIDENCE_MAP_INPUT_HASH_STALE",
      { ...DEFAULT_INPUT_PATHS, task7Oracle: staleOraclePath },
    );

    const staleBriefPath = join(temp, "task-7-brief.md");
    writeFileSync(staleBriefPath, readFileSync(DEFAULT_INPUT_PATHS.task7Brief, "utf8") + "\n");
    assert.throws(
      () => generateEvidenceMap({ ...DEFAULT_INPUT_PATHS, task7Brief: staleBriefPath }),
      /Task 7 physical brief SHA mismatch/i,
    );
    assertMutationRejected(
      baseline,
      "EVIDENCE_MAP_INPUT_INVALID",
      { ...DEFAULT_INPUT_PATHS, task7Brief: staleBriefPath },
    );

    const absentBriefPath = join(temp, "absent-task-7-brief.md");
    assert.throws(
      () => generateEvidenceMap({ ...DEFAULT_INPUT_PATHS, task7Brief: absentBriefPath }),
      /ENOENT/,
    );
    assertMutationRejected(
      baseline,
      "EVIDENCE_MAP_INPUT_INVALID",
      { ...DEFAULT_INPUT_PATHS, task7Brief: absentBriefPath },
    );
  } finally {
    rmSync(temp, { force: true, recursive: true });
  }
});
