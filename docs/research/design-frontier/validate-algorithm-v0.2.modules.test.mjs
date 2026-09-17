import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { isTask6CliEntrypoint } from "./validate-algorithm-v0.2.cli.mjs";
import { task6ExactJsonEqual } from "./validate-algorithm-v0.2.core.mjs";
import { createTask6PerpendicularSpatialIndex } from "./validate-algorithm-v0.2.geometry.mjs";
import { task6PhysicalSourceContracts } from "./validate-algorithm-v0.2.physical-contracts.mjs";
import { task6MalformedInputFinding } from "./validate-algorithm-v0.2.manifest-schema.mjs";
import { classifyTask6ExactWitness } from "./validate-algorithm-v0.2.mutation-support.mjs";
import {
  createTask6MutationOracleReferenceRegistry,
  validateTask6OracleReferences,
} from "./validate-algorithm-v0.2.oracle-data.mjs";
import { validateTask6SemanticOwnership } from "./validate-algorithm-v0.2.ownership.mjs";
import * as publicValidator from "./validate-algorithm-v0.2.mjs";

test("Task 8 extends the compatibility facade through exactly two deep symbols", () => {
  assert.deepEqual(Object.keys(publicValidator), [
    "TASK6_FAITHFUL_GRAPH_MUTATION_ORACLE",
    "TASK6_FAITHFUL_NAMED_MUTATION_ORACLE",
    "TASK6_FAITHFUL_RUNTIME_FIXTURES",
    "TASK6_INDEPENDENT_HYDRATION_ORACLE",
    "TASK6_INDEPENDENT_LOOP_ORACLE",
    "TASK6_MUTATION_ORACLE_REFERENCE_REGISTRY",
    "TASK6_MUTATION_SEMANTIC_ORACLE",
    "analyzeArrowCrossings",
    "analyzeArrowThroughNodes",
    "auditTask6HydrationTypesWithTypeScript",
    "buildGraph",
    "readScene",
    "readTask8ScenarioInventory",
    "run",
    "runTask8ScenarioSuite",
    "task6FaithfulGraphMutationTarget",
    "task6FullSceneGeometryAudit",
    "validateArrowLabels",
    "validateArrowThroughNodes",
    "validateAsyncRouter",
    "validateBindings",
    "validateCandidateEngine",
    "validateContextEngine",
    "validateDeadEnds",
    "validateDecisionCommitEngine",
    "validateDecisionGuards",
    "validateIds",
    "validateJoins",
    "validateLoops",
    "validateMutuallyExclusiveArrowCrossings",
    "validateNoBypassToCommit",
    "validateRawSceneElementIds",
    "validateReachability",
    "validateShapeOverlaps",
    "validateTask6BaselineImmutability",
    "validateTask6CompilerMutationWitness",
    "validateTask6CompilerRuntimeContracts",
    "validateTask6FaithfulContractMutation",
    "validateTask6FaithfulGraphMutation",
    "validateTask6FaithfulNamedMutation",
    "validateTask6FaithfulRuntimeWitness",
    "validateTask6GraphMutation",
    "validateTask6IndependentLoopOracle",
    "validateTask6MutationOracleReferences",
    "validateTask6NamedContractMembers",
    "validateTask6NamedMutationInvariants",
    "validateTask6ProductionBreakSemantic",
    "validateTask6RawManifestJsonMutation",
    "validateTask6Submachines",
    "validateTask7Contracts",
    "validateUniqueCommitOwner",
  ]);
});

test("Task 6 module graph is acyclic at the three former dependency seams", () => {
  const source = (name) => readFileSync(new URL(name, import.meta.url), "utf8");
  assert.doesNotMatch(
    source("./validate-algorithm-v0.2.implementation.mjs"),
    /from "\.\/validate-algorithm-v0\.2\.(?:task6|graph-|scene-|geometry|mutation-|runtime-|compiler-)/,
  );
  assert.doesNotMatch(
    source("./validate-algorithm-v0.2.graph-validation.mjs"),
    /graph-theory\.mjs/,
  );
  assert.doesNotMatch(
    source("./validate-algorithm-v0.2.graph-theory.mjs"),
    /graph-validation\.mjs/,
  );
  assert.doesNotMatch(
    source("./validate-algorithm-v0.2.geometry.mjs"),
    /scene-validation\.mjs/,
  );
  assert.doesNotMatch(
    source("./validate-algorithm-v0.2.mjs"),
    /export \*/,
  );
});

test("Task 6 focused modules remain leaf-level and deterministic", () => {
  assert.equal(isTask6CliEntrypoint(import.meta.url, []), false);
  assert.equal(task6ExactJsonEqual({ a: 1 }, { a: 1 }), true);
  assert.equal(
    classifyTask6ExactWitness({}, { positive: { a: 1 }, attack: { a: 2 } }),
    "shape",
  );
  assert.equal(task6PhysicalSourceContracts({}).length, 0);
  assert.equal(
    task6MalformedInputFinding(
      { elements: [] },
      { nodes: new Map(), outgoing: new Map(), edges: [] },
      {},
    ).code,
    "TASK6_VALIDATOR_INPUT_MALFORMED",
  );
});

test("Task 6 spatial index preserves original ordinals across negative and EPS cells", () => {
  const vertical = [
    { fixed: 1, minimum: -2048, maximum: 2048, route: { id: "v0" } },
    { fixed: -1024, minimum: -1, maximum: 1, route: { id: "v1" } },
    { fixed: 0, minimum: -1, maximum: 1, route: { id: "v2" } },
  ];
  const index = createTask6PerpendicularSpatialIndex(vertical, 1e-6);
  const result = index.candidates({ fixed: 0, minimum: -1024, maximum: 1 });
  assert.deepEqual(result.rows.map(({ originalIndex }) => originalIndex), [0, 1, 2]);
  assert.ok(result.candidateChecks >= result.rows.length);
});

test("Task 6 oracle and ownership modules reject their own semantic violations", () => {
  const registry = createTask6MutationOracleReferenceRegistry(["TASK6_ALPHA_ORACLE"]);
  assert.deepEqual(
    validateTask6OracleReferences(
      { task6Oracle: { mutationFamilies: ["[[oracle:TASK6_ORACLE_Z]]"] } },
      registry,
    ),
    [{
      code: "TASK6_MUTATION_ORACLE_REF_UNDEFINED",
      detail: "1:TASK6_ORACLE_Z",
    }],
  );
  const graph = {
    nodes: new Map([[
      "alg2_mm_example",
      {
        label: "cannot own canonical design write; performs canonical design write; emits final RunOutcome",
      },
    ]]),
  };
  assert.deepEqual(validateTask6SemanticOwnership(graph), [
    { code: "TASK6_CANONICAL_OWNER_VIOLATION", detail: "alg2_mm_example" },
    { code: "TASK6_FINAL_OWNER_VIOLATION", detail: "alg2_mm_example" },
  ]);
});
