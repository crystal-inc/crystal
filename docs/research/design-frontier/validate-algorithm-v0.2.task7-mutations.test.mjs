import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import * as validator from "./validate-algorithm-v0.2.mjs";
import {
  TASK7_ELEMENT_ORDER,
  TASK7_MANIFEST_CONTRACT,
  TASK7_SCENE_ELEMENTS,
} from "./validate-algorithm-v0.2.task7-oracle.mjs";

const scenePath = new URL("./frontier-design-agent-executable-algorithm-v0.2.excalidraw", import.meta.url);
const manifestPath = new URL("./algorithm-v0.2-graph-manifest.json", import.meta.url);
const readScene = () => JSON.parse(readFileSync(scenePath, "utf8"));
const readManifest = () => JSON.parse(readFileSync(manifestPath, "utf8"));

function task7Issues(scene, manifest = readManifest()) {
  return validator.validateTask7Contracts(scene, validator.buildGraph(scene), manifest);
}

function assertTask7Rejects(scene, manifest, witness) {
  assert.ok(task7Issues(scene, manifest).length > 0, witness);
}

function mutateScalar(value) {
  if (typeof value === "string") return `${value}__MUTATED`;
  if (typeof value === "number") return value + 1;
  if (typeof value === "boolean") return !value;
  if (value === null) return "NOT_NULL";
  throw new Error(`unsupported scalar ${typeof value}`);
}

function leafPaths(value, prefix = []) {
  if (value === null || typeof value !== "object") return [prefix];
  return Object.entries(value).flatMap(([key, member]) =>
    leafPaths(member, [...prefix, Array.isArray(value) ? Number(key) : key])
  );
}

function containerPaths(value, prefix = []) {
  if (value === null || typeof value !== "object") return [];
  return [prefix, ...Object.entries(value).flatMap(([key, member]) =>
    containerPaths(member, [...prefix, Array.isArray(value) ? Number(key) : key])
  )];
}

function valueAt(root, path) {
  return path.reduce((value, key) => value[key], root);
}

function parentAt(root, path) {
  return valueAt(root, path.slice(0, -1));
}

function integratedFixture() {
  const scene = readScene();
  const task7Ids = new Set(TASK7_ELEMENT_ORDER);
  scene.elements = scene.elements.filter(({ id }) => !task7Ids.has(id));
  scene.elements.find(({ id }) => id === "alg2_zone_contracts").height = 74720;
  const bridge = scene.elements.find(({ id }) => id === "alg2_m_out_bridge-label");
  bridge.text = "RunOutcomeProjection.BRIDGE_PARTIAL\nfrom verified Task 6 resource truth";
  bridge.originalText = bridge.text;
  scene.elements.push(...structuredClone(TASK7_SCENE_ELEMENTS));
  const manifest = readManifest();
  manifest.task7Contracts = structuredClone(TASK7_MANIFEST_CONTRACT);
  return { scene, manifest };
}

function task6Codes(scene, manifest) {
  return new Set(
    validator.validateTask6BaselineImmutability(scene, manifest).map(({ code }) => code),
  );
}

test("Task 6 exact erasure and approved-overlay normalization preserve the frozen 9,120-element scene", () => {
  const { scene, manifest } = integratedFixture();
  assert.deepEqual(validator.validateTask6BaselineImmutability(scene, manifest), []);
});

test("Task 6 reports stable partial-extension failure for every 1 through 17 known IDs", () => {
  for (let count = 1; count <= 17; count += 1) {
    const { scene, manifest } = integratedFixture();
    scene.elements.splice(9120 + count, 18 - count);
    assert.ok(task6Codes(scene, manifest).has("TASK6_KNOWN_TASK7_EXTENSION_PARTIAL"), String(count));
  }
});

test("Task 6 exact erasure is idempotent and never hides a rogue future element", () => {
  const { scene, manifest } = integratedFixture();
  assert.deepEqual(validator.validateTask6BaselineImmutability(scene, manifest), []);
  const rogue = structuredClone(TASK7_SCENE_ELEMENTS[0]);
  rogue.id = "alg2_contract_future_rogue";
  scene.elements.push(rogue);
  const codes = task6Codes(scene, manifest);
  assert.ok(codes.has("TASK6_SCENE_ELEMENT_COUNT_MISMATCH"));
  assert.ok(codes.has("TASK6_CANONICAL_SCENE_IMMUTABILITY_MISMATCH"));
});

test("Task 6 canonical digest ignores only volatile history fields", () => {
  const { scene, manifest } = integratedFixture();
  const zone = scene.elements.find(({ id }) => id === "alg2_zone_contracts");
  const bridge = scene.elements.find(({ id }) => id === "alg2_m_out_bridge-label");
  zone.version += 1;
  zone.versionNonce += 1;
  zone.updated += 1;
  bridge.version += 1;
  bridge.versionNonce += 1;
  bridge.updated += 1;
  assert.equal(task6Codes(scene, manifest).has("TASK6_CANONICAL_SCENE_IMMUTABILITY_MISMATCH"), false);
  const terminal = scene.elements.find(({ id }) => id === "alg2_m_terminal");
  terminal.version += 1;
  assert.ok(task6Codes(scene, manifest).has("TASK6_CANONICAL_SCENE_IMMUTABILITY_MISMATCH"));
  terminal.version -= 1;
  zone.seed += 1;
  assert.ok(task6Codes(scene, manifest).has("TASK6_CANONICAL_SCENE_IMMUTABILITY_MISMATCH"));
});

test("Task 6 reverse normaliser accepts only the exact approved bridge overlay", () => {
  const { scene, manifest } = integratedFixture();
  const bridge = scene.elements.find(({ id }) => id === "alg2_m_out_bridge-label");
  bridge.text += "!";
  bridge.originalText = bridge.text;
  assert.ok(task6Codes(scene, manifest).has("TASK6_APPROVED_TASK7_OVERLAY_MISMATCH"));
});

test("Task 7 suffix mutations cannot be hidden by exact erasure", () => {
  assert.equal(new Set(TASK7_ELEMENT_ORDER).size, 18);
  for (const id of TASK7_ELEMENT_ORDER) {
    const { scene } = integratedFixture();
    const index = scene.elements.findIndex((element) => element.id === id);
    assert.ok(index >= 9120, id);
    scene.elements.splice(index, 1);
    assert.notDeepEqual(scene.elements.slice(9120).map(({ id: suffixId }) => suffixId), TASK7_ELEMENT_ORDER, id);
  }
});

test("Task 7 v9 schema, InteractionProfile and exact card sentences reject targeted drift", () => {
  const baselineScene = readScene();
  const graph = validator.buildGraph(baselineScene);
  assert.equal(baselineScene.elements.length, 9138);
  assert.equal(graph.nodes.size, 1313);
  assert.equal(graph.edges.length, 3253);

  const downgraded = readManifest();
  downgraded.task7Contracts.schemaVersion = "task7-contracts-v8";
  assertTask7Rejects(baselineScene, downgraded, "schema downgrade");

  for (const typeName of [
    "CheckpointIssueAuthority", "CheckpointPersistenceReceipt", "NonceConsumptionReceipt",
    "InteractionProfile",
  ]) {
    const manifest = readManifest();
    delete manifest.task7Contracts.types[typeName];
    assertTask7Rejects(baselineScene, manifest, `missing ${typeName}`);
  }

  for (const id of [
    "alg2_contract_run-label", "alg2_contract_commit-label", "alg2_run_outcome_contract-label",
  ]) {
    const scene = readScene();
    const label = scene.elements.find((element) => element.id === id);
    label.text = label.text.slice(0, -1);
    label.originalText = label.text;
    assertTask7Rejects(scene, readManifest(), `${id}:exact sentence`);
  }
});

test("Task 7 rejects remove, duplicate, rename, reorder and wrong-type attacks for every suffix ID", () => {
  for (const id of TASK7_ELEMENT_ORDER) {
    const base = readScene();
    const index = base.elements.findIndex((element) => element.id === id);
    assert.ok(index >= 9120, id);

    const removed = structuredClone(base);
    removed.elements.splice(index, 1);
    assertTask7Rejects(removed, readManifest(), `${id}:remove`);

    const duplicated = structuredClone(base);
    duplicated.elements.push(structuredClone(duplicated.elements[index]));
    assertTask7Rejects(duplicated, readManifest(), `${id}:duplicate`);

    const renamed = structuredClone(base);
    renamed.elements[index].id = `${id}__RENAMED`;
    assertTask7Rejects(renamed, readManifest(), `${id}:rename`);

    const reordered = structuredClone(base);
    const swap = index === 9137 ? index - 1 : index + 1;
    [reordered.elements[index], reordered.elements[swap]] = [reordered.elements[swap], reordered.elements[index]];
    assertTask7Rejects(reordered, readManifest(), `${id}:reorder`);

    const wrongType = structuredClone(base);
    wrongType.elements[index].type = wrongType.elements[index].type === "text" ? "rectangle" : "text";
    assertTask7Rejects(wrongType, readManifest(), `${id}:type`);
  }
});

test("Task 7 rejects every scalar and container mutation in the physical suffix oracle", () => {
  const base = readScene();
  for (let offset = 0; offset < 18; offset += 1) {
    const original = base.elements[9120 + offset];
    for (const path of leafPaths(original)) {
      const scene = structuredClone(base);
      const target = scene.elements[9120 + offset];
      const parent = parentAt(target, path);
      const key = path.at(-1);
      parent[key] = mutateScalar(parent[key]);
      assertTask7Rejects(scene, readManifest(), `${original.id}:${path.join(".")}`);
    }
    for (const path of containerPaths(original)) {
      const scene = structuredClone(base);
      const target = valueAt(scene.elements[9120 + offset], path);
      if (Array.isArray(target)) target.push("EXTRA_BINDING_OR_GROUP");
      else target.__extraPhysicalProperty = true;
      assertTask7Rejects(scene, readManifest(), `${original.id}:${path.join(".")}:additive`);
    }
  }
});

test("Task 7 rejects every independent manifest descriptor leaf and container mutation", () => {
  const baseManifest = readManifest();
  const baseScene = readScene();
  const baseGraph = validator.buildGraph(baseScene);
  const source = baseManifest.task7Contracts;
  const assertManifestRejects = (mutated, witness) => {
    assert.ok(
      validator.validateTask7Contracts(
        baseScene,
        baseGraph,
        { ...baseManifest, task7Contracts: mutated },
      ).length > 0,
      witness,
    );
  };
  for (const path of leafPaths(source)) {
    const mutated = structuredClone(source);
    const parent = parentAt(mutated, path);
    const key = path.at(-1);
    parent[key] = mutateScalar(parent[key]);
    assertManifestRejects(mutated, `leaf:${path.join(".")}`);
  }
  for (const path of containerPaths(source)) {
    const mutated = structuredClone(source);
    const target = valueAt(mutated, path);
    if (Array.isArray(target)) {
      target.push("__ADDITIVE_MEMBER");
    } else {
      target.__additiveKey = true;
    }
    assertManifestRejects(mutated, `container:${path.join(".")}`);
  }
  for (const path of containerPaths(source)) {
    const target = valueAt(source, path);
    if (!Array.isArray(target) || target.length < 2) continue;
    const mutated = structuredClone(source);
    const array = valueAt(mutated, path);
    [array[0], array[1]] = [array[1], array[0]];
    if (JSON.stringify(mutated) === JSON.stringify(source)) continue;
    assertManifestRejects(mutated, `reorder:${path.join(".")}`);
  }
});

test("Task 7 independent boundary oracle rejects same-token scene and manifest drift", () => {
  for (const [edgeId, group] of [
    ["alg2_e_a_return_ready", "A_TO_M"],
    ["alg2_e_b_remote_coverage_complete", "EGRESS_PERMIT"],
    ["alg2_e_c_permit_acquired", "COMMIT_PERMIT"],
    ["alg2_e_c_resume_approval", "C_RESUME"],
    ["alg2_e_out_committed_terminal", "M_TERMINAL"],
  ]) {
    const scene = readScene();
    const manifest = readManifest();
    const label = scene.elements.find(({ id }) => id === `${edgeId}-label`);
    const descriptor = manifest.task7Contracts.boundaryBindings[group]
      .find(({ edgeId: candidate }) => candidate === edgeId);
    assert.ok(label && descriptor, edgeId);
    label.text = "SAME_DRIFT_TOKEN";
    label.originalText = label.text;
    descriptor.guard = label.text;
    const issues = task7Issues(scene, manifest);
    assert.ok(issues.some(({ code, detail }) =>
      code === "TASK7_BOUNDARY_BINDING_MISMATCH" && detail === `${group}:${edgeId}`
    ), edgeId);
  }
});

test("Task 7 rejects passive edges, hidden scene payloads, suffix insertion and additive elements", () => {
  const passive = readScene();
  passive.elements.push({
    id: "task7-illegal-arrow",
    type: "arrow",
    x: 0,
    y: 0,
    width: 10,
    height: 10,
    points: [[0, 0], [10, 10]],
    startBinding: { elementId: "alg2_contract_run" },
    endBinding: { elementId: "alg2_m_start" },
  });
  assert.ok(task7Issues(passive).some(({ code }) => code === "TASK7_PASSIVE_EDGE_VIOLATION"));

  const hidden = readScene();
  hidden.files = { hidden: { dataURL: "secret" } };
  assert.ok(task7Issues(hidden).some(({ code }) => code === "TASK7_SCENE_METADATA_MISMATCH"));

  const inserted = readScene();
  inserted.elements.splice(1, 0, structuredClone(inserted.elements[9120]));
  assert.ok(task7Issues(inserted).some(({ code }) => code === "TASK7_SUFFIX_ID_BEFORE_SUFFIX"));

  const additive = readScene();
  additive.elements.push({ ...structuredClone(additive.elements[9120]), id: "alg2_contract_future_rogue" });
  assert.ok(task7Issues(additive).some(({ code }) => code === "TASK7_SCENE_ELEMENT_COUNT_MISMATCH"));
});
