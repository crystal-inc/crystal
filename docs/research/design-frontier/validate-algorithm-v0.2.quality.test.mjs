import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import * as validator from "./validate-algorithm-v0.2.mjs";
import {
  TASK6_CONTRACT_SHAPE_REGISTRY,
  TASK6_NESTED_ARRAY_SCHEMA,
  TASK6_NESTED_CONTRACT_SCHEMA,
} from "./validate-algorithm-v0.2.manifest-schema.mjs";
import { TASK6_NAMED_CONTRACT_SHA256 } from "./validate-algorithm-v0.2.oracles.generated.mjs";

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

test("Task 6 compiler loader never executes an untrusted candidate and never scans npm cache", () => {
  const directory = mkdtempSync(join(tmpdir(), "task6-malicious-typescript-"));
  const marker = join(directory, "executed.txt");
  try {
    writeFileSync(
      join(directory, "package.json"),
      JSON.stringify({ name: "typescript", version: "5.9.2", main: "index.js" }),
    );
    writeFileSync(
      join(directory, "index.js"),
      `require("node:fs").writeFileSync(${JSON.stringify(marker)}, "executed"); module.exports = { version: "5.9.2" };`,
    );
    assert.throws(
      () => validator.auditTask6HydrationTypesWithTypeScript({
        typescriptModulePath: directory,
      }),
      /trusted TypeScript 5\.9\.2|Compiler API is unavailable/,
    );
    assert.throws(
      () => readFileSync(marker, "utf8"),
      /ENOENT/,
      "a version string must never be trusted before module execution",
    );
    const validatorSource = readFileSync(
      new URL("./validate-algorithm-v0.2.compiler-provider.mjs", import.meta.url),
      "utf8",
    );
    assert.doesNotMatch(validatorSource, /\.npm["'`)]*,?\s*["'`]_npx|_npx/);

    const emptyHome = join(directory, "empty-home");
    const {
      TASK6_TYPESCRIPT_5_9_2_PATH: _ignoredCompilerOverride,
      ...environmentWithoutOverride
    } = process.env;
    const validatorUrl = new URL("./validate-algorithm-v0.2.mjs", import.meta.url);
    const freshProcess = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "--eval",
        `import { auditTask6HydrationTypesWithTypeScript } from ${JSON.stringify(validatorUrl.href)}; process.stdout.write(auditTask6HydrationTypesWithTypeScript().typescriptVersion);`,
      ],
      {
        cwd: directory,
        encoding: "utf8",
        env: { ...environmentWithoutOverride, HOME: emptyHome },
      },
    );
    assert.equal(freshProcess.status, 0, freshProcess.stderr);
    assert.equal(freshProcess.stdout, "5.9.2");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("Task 6 runtime, raw JSON, and compiler harnesses never relabel infrastructure or arbitrary input", () => {
  const runtimeFindings = validator.validateTask6FaithfulRuntimeWitness(5, {});
  assert.deepEqual(runtimeFindings, [
    {
      code: "TASK6_RUNTIME_WITNESS_SHAPE_INVALID",
      detail: "runtime witness 5 shape does not match its fixture schema",
    },
  ]);
  assert.equal(
    runtimeFindings.some(
      ({ code }) =>
        code === "TASK6_MUTATION_005_SAME_EFFECT_REPLAYED_WITH_A_NEW_IDEMPOTENCY_KEY",
    ),
    false,
  );

  assert.deepEqual(validator.validateTask6RawManifestJsonMutation("{", 211), [
    {
      code: "TASK6_RAW_MANIFEST_JSON_INVALID",
      detail: "manifest JSON could not be parsed",
    },
  ]);

  const compilerFindings = validator.validateTask6CompilerMutationWitness(244, {
    typescriptModulePath: "node:fs",
  });
  assert.deepEqual(compilerFindings, [
    {
      code: "TASK6_COMPILER_MUTATION_INFRA_FAILURE",
      detail: "trusted TypeScript 5.9.2 Compiler API is unavailable",
    },
  ]);
});

test("Task 6 public validator and CLI return deterministic findings for malformed inputs", () => {
  const emptyScene = { type: "excalidraw", elements: [] };
  const malformedManifest = {
    task6Oracle: { contracts: { TASK6_DECISION_CONTRACTS: null } },
  };
  const findings = validator.validateTask6Submachines(
    emptyScene,
    buildGraph(emptyScene),
    malformedManifest,
  );
  assert.deepEqual(findings, [
    {
      code: "TASK6_VALIDATOR_INPUT_MALFORMED",
      detail: "manifest.task6Oracle.contracts.TASK6_DECISION_CONTRACTS must be an array",
    },
  ]);

  const directory = mkdtempSync(join(tmpdir(), "task6-malformed-json-"));
  try {
    const sceneFile = join(directory, "scene.excalidraw");
    const manifestFile = join(directory, "manifest.json");
    writeFileSync(sceneFile, JSON.stringify(emptyScene));
    writeFileSync(manifestFile, "{ definitely-not-json");
    const result = spawnSync(
      process.execPath,
      [
        fileURLToPath(new URL("./validate-algorithm-v0.2.mjs", import.meta.url)),
        sceneFile,
        manifestFile,
      ],
      { encoding: "utf8" },
    );
    assert.equal(result.status, 1);
    assert.equal(result.stderr, "");
    assert.deepEqual(JSON.parse(result.stdout).issues, [
      {
        code: "VALIDATOR_MANIFEST_JSON_INVALID",
        detail: "manifest JSON could not be parsed",
      },
    ]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("Task 6 validator is import-safe when ESM argv has no entrypoint", () => {
  const moduleUrl = new URL("./validate-algorithm-v0.2.mjs", import.meta.url).href;
  const result = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "--eval",
      `delete process.argv[1]; await import(${JSON.stringify(moduleUrl)});`,
    ],
    { encoding: "utf8" },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, "");
});

test("Task 6 geometry oracle streams the 621101 neutral tuples without materializing them", () => {
  const validatorSource = [
    "./validate-algorithm-v0.2.implementation.mjs",
    "./validate-algorithm-v0.2.geometry.mjs",
  ].map((path) => readFileSync(new URL(path, import.meta.url), "utf8")).join("\n");
  assert.doesNotMatch(
    validatorSource,
    /const neutralCrossings = perpendicular\.neutral[\s\S]*?neutralCrossings\.map/,
  );
  assert.match(validatorSource, /neutralIntersectionSha256.*neutralIntersectionCount/s);
  const audit = validator.task6FullSceneGeometryAudit(readScene(scenePath));
  assert.equal(audit.neutralIntersectionCount, 621101);
  assert.equal(
    audit.neutralIntersectionSha256,
    "25ef843ddbed214c3bd2f43757bc2646d3ac9b47ce611ec63d73ac7f56d52aa1",
  );
  assert.ok(audit.perpendicularCandidateChecks < 2_000_000);
  assert.ok(audit.spatialIndexReferences < 30_000);
});

test("Task 6 geometry remains deterministic without the Node 21 Map.groupBy API", () => {
  const descriptor = Object.getOwnPropertyDescriptor(Map, "groupBy");
  Object.defineProperty(Map, "groupBy", {
    configurable: true,
    value: undefined,
    writable: true,
  });
  try {
    const scene = validator.readScene(scenePath);
    const findings = validator.validateTask6Submachines(
      scene,
      buildGraph(scene),
      readManifest(),
    );
    assert.equal(
      findings.some(({ code }) => code === "TASK6_VALIDATOR_INPUT_MALFORMED"),
      false,
    );
    assert.deepEqual(findings, []);
  } finally {
    if (descriptor) Object.defineProperty(Map, "groupBy", descriptor);
    else delete Map.groupBy;
  }
});

test("Task 6 compiler cache cannot mask a later invalid provider override", () => {
  const validatorUrl = new URL("./validate-algorithm-v0.2.mjs", import.meta.url);
  const result = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "--eval",
      [
        `import { auditTask6HydrationTypesWithTypeScript as audit, validateTask6CompilerMutationWitness as witness } from ${JSON.stringify(validatorUrl.href)};`,
        "delete process.env.TASK6_TYPESCRIPT_5_9_2_PATH;",
        "const baseline = audit();",
        "if (baseline.typescriptVersion !== '5.9.2') process.exit(41);",
        "process.env.TASK6_TYPESCRIPT_5_9_2_PATH = 'node:fs';",
        "try { audit(); process.exit(42); } catch (error) {",
        "  const findings = witness(244);",
        "  process.stdout.write(JSON.stringify({ message: error.message, findings }));",
        "}",
      ].join("\n"),
    ],
    { encoding: "utf8" },
  );
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const output = JSON.parse(result.stdout);
  assert.match(output.message, /trusted TypeScript 5\.9\.2 Compiler API is unavailable/);
  assert.deepEqual(output.findings, [
    {
      code: "TASK6_COMPILER_MUTATION_INFRA_FAILURE",
      detail: "trusted TypeScript 5.9.2 Compiler API is unavailable",
    },
  ]);
});

test("Task 6 internal failures are never relabeled as malformed input", () => {
  class ThrowingMap extends Map {
    [Symbol.iterator]() {
      throw new Error("task6-internal-sentinel");
    }
  }
  const scene = { type: "excalidraw", elements: [] };
  const validGraph = buildGraph(scene);
  const graph = {
    ...validGraph,
    nodes: new ThrowingMap(validGraph.nodes),
  };
  assert.deepEqual(
    validator.validateTask6Submachines(scene, graph, readManifest()),
    [
      {
        code: "TASK6_VALIDATOR_INTERNAL_FAILURE",
        detail: "Error: internal validator execution failed",
      },
    ],
  );
});

test("Task 6 schema rejects null governance rows before semantic validation", () => {
  const scene = { type: "excalidraw", elements: [] };
  const manifest = readManifest();
  manifest.task6Oracle.contracts
    .TASK6_GOVERNANCE_EFFECT_RECEIPT_RESOURCE_EQUALITY_CONTRACTS = [null];
  assert.deepEqual(
    validator.validateTask6Submachines(scene, buildGraph(scene), manifest),
    [
      {
        code: "TASK6_VALIDATOR_INPUT_MALFORMED",
        detail:
          "manifest.task6Oracle.contracts.TASK6_GOVERNANCE_EFFECT_RECEIPT_RESOURCE_EQUALITY_CONTRACTS[0] must be an array",
      },
    ],
  );
});

test("Task 6 decoded contract registry rejects every gross row and nested shape mutation", () => {
  const baseline = readManifest();
  const scene = { type: "excalidraw", elements: [] };
  const graph = buildGraph(scene);
  assert.deepEqual(
    Object.keys(TASK6_CONTRACT_SHAPE_REGISTRY).sort(),
    Object.keys(TASK6_NAMED_CONTRACT_SHA256).sort(),
  );
  for (const [key, schema] of Object.entries(TASK6_CONTRACT_SHAPE_REGISTRY)) {
    if (schema.kind === "tuple-rows") {
      for (let position = 0; position < schema.positions.length; position += 1) {
        if (!schema.positions[position].split("/").includes("array")) continue;
        assert.ok(
          TASK6_NESTED_ARRAY_SCHEMA[`${key}:${position}`],
          `${key}:${position}: every array position has a decoded child schema`,
        );
      }
    }
    if (["object", "object-rows"].includes(schema.kind)) {
      for (const [field, fieldSchema] of Object.entries(schema.fields)) {
        if (!fieldSchema.kinds.split("/").some(
          (kind) => kind === "array" || kind === "object",
        )) continue;
        assert.ok(
          TASK6_NESTED_CONTRACT_SCHEMA.some(
            (descriptor) => descriptor.key === key &&
              descriptor.path.length === 1 && descriptor.path[0] === field,
          ),
          `${key}.${field}: every container field has a decoded child schema`,
        );
      }
    }
    if (schema.kind === "record") {
      assert.ok(
        TASK6_NESTED_CONTRACT_SCHEMA.some(
          (descriptor) => descriptor.key === key && descriptor.path.length === 0,
        ),
        `${key}: every record value has a decoded child schema`,
      );
    }
  }

  const manifestWithContract = (key) => ({
    ...baseline,
    task6Oracle: {
      ...baseline.task6Oracle,
      contracts: {
        ...baseline.task6Oracle.contracts,
        [key]: structuredClone(baseline.task6Oracle.contracts[key]),
      },
    },
  });
  const assertMalformed = (manifest, label) => {
    const findings = validator.validateTask6Submachines(scene, graph, manifest);
    assert.equal(findings.length, 1, `${label}: ${JSON.stringify(findings)}`);
    assert.equal(findings[0].code, "TASK6_VALIDATOR_INPUT_MALFORMED", label);
    assert.notEqual(findings[0].code, "TASK6_VALIDATOR_INTERNAL_FAILURE", label);
  };
  const wrongValueFor = (kinds) => [null, {}, [], 0, "wrong", false].find(
    (candidate) => {
      const kind = candidate === null
        ? "null"
        : Array.isArray(candidate)
          ? "array"
          : typeof candidate === "object"
            ? "object"
            : typeof candidate;
      return !kinds.split("/").includes(kind);
    },
  );

  for (const [key, schema] of Object.entries(TASK6_CONTRACT_SHAPE_REGISTRY)) {
    const grossManifest = manifestWithContract(key);
    const grossValue = grossManifest.task6Oracle.contracts[key];
    if (["tuple-rows", "object-rows", "string-list"].includes(schema.kind)) {
      grossManifest.task6Oracle.contracts[key] = [null];
    } else if (schema.kind === "object") {
      const [field, fieldSchema] = Object.entries(schema.fields).find(
        ([, candidate]) => !candidate.optional,
      );
      grossValue[field] = wrongValueFor(fieldSchema.kinds);
    } else {
      const firstKey = Object.keys(grossValue)[0];
      grossValue[firstKey] = wrongValueFor(schema.valueKinds);
    }
    assertMalformed(grossManifest, `${key}:gross`);

    if (schema.kind === "tuple-rows") {
      const shortManifest = manifestWithContract(key);
      const shortRows = shortManifest.task6Oracle.contracts[key];
      const minimumLength = Math.min(...schema.lengths);
      const shortestRowIndex = shortRows.findIndex(
        (row) => row.length === minimumLength,
      );
      assert.notEqual(shortestRowIndex, -1, `${key}: baseline minimum row`);
      shortRows[shortestRowIndex] = shortRows[shortestRowIndex].slice(0, -1);
      assertMalformed(shortManifest, `${key}:short-row`);

      for (let position = 0; position < schema.positions.length; position += 1) {
        const positionManifest = manifestWithContract(key);
        const positionRow = positionManifest.task6Oracle.contracts[key].find(
          (row) => position < row.length,
        );
        assert.ok(positionRow, `${key}: baseline position ${position}`);
        positionRow[position] = wrongValueFor(schema.positions[position]);
        assertMalformed(positionManifest, `${key}:position-${position}`);
      }
    } else if (schema.kind === "object-rows") {
      for (const [field, fieldSchema] of Object.entries(schema.fields)) {
        const fieldManifest = manifestWithContract(key);
        const row = fieldManifest.task6Oracle.contracts[key].find(
          (candidate) => field in candidate,
        );
        if (fieldSchema.optional && !row) continue;
        assert.ok(row, `${key}: baseline field ${field}`);
        row[field] = wrongValueFor(fieldSchema.kinds);
        assertMalformed(fieldManifest, `${key}:field-${field}`);
      }
    } else if (schema.kind === "object") {
      for (const [field, fieldSchema] of Object.entries(schema.fields)) {
        const fieldManifest = manifestWithContract(key);
        fieldManifest.task6Oracle.contracts[key][field] =
          wrongValueFor(fieldSchema.kinds);
        assertMalformed(fieldManifest, `${key}:field-${field}`);
      }
    }
  }

  for (const [nestedKey, nestedSchema] of Object.entries(
    TASK6_NESTED_ARRAY_SCHEMA,
  )) {
    const separator = nestedKey.lastIndexOf(":");
    const key = nestedKey.slice(0, separator);
    const position = Number(nestedKey.slice(separator + 1));
    const manifest = manifestWithContract(key);
    const rows = manifest.task6Oracle.contracts[key];
    const row = rows.find((candidate) => Array.isArray(candidate[position]));
    assert.ok(row, `${nestedKey}: baseline nested row`);
    if (row[position].length === 0) row[position].push(null);
    else row[position][0] = nestedSchema.kind === "tuples" ? null :
      wrongValueFor(nestedSchema.kinds);
    assertMalformed(manifest, `${nestedKey}:nested`);
  }

  const rootForNestedDescriptor = (manifest, descriptor) => {
    const schema = TASK6_CONTRACT_SHAPE_REGISTRY[descriptor.key];
    const contract = manifest.task6Oracle.contracts[descriptor.key];
    if (schema.kind === "record") return Object.values(contract)[0];
    if (["tuple-rows", "object-rows"].includes(schema.kind)) {
      return contract.find((row) => {
        let member = row;
        for (const part of descriptor.path) {
          if (member === null || member === undefined || !(part in Object(member))) {
            return false;
          }
          member = member[part];
        }
        return true;
      });
    }
    return contract;
  };
  const nestedMutation = (descriptor, label, mutate) => {
    const manifest = manifestWithContract(descriptor.key);
    let member = rootForNestedDescriptor(manifest, descriptor);
    assert.ok(member, `${descriptor.key}:${descriptor.path.join(".")}: root`);
    for (let index = 0; index < descriptor.path.length - 1; index += 1) {
      member = member[descriptor.path[index]];
    }
    const leaf = descriptor.path.at(-1);
    const current = descriptor.path.length === 0 ? member : member[leaf];
    mutate(current);
    assertMalformed(
      manifest,
      `${descriptor.key}:${descriptor.path.join(".") || "record-value"}:${label}`,
    );
  };
  for (const descriptor of TASK6_NESTED_CONTRACT_SCHEMA) {
    if (descriptor.shape.kind === "items") {
      nestedMutation(descriptor, "item", (current) => {
        if (current.length === 0) current.push(null);
        else current[0] = wrongValueFor(descriptor.shape.kinds);
      });
    } else if (descriptor.shape.kind === "tuple") {
      for (
        let position = 0;
        position < descriptor.shape.positions.length;
        position += 1
      ) {
        nestedMutation(descriptor, `position-${position}`, (current) => {
          current[position] = wrongValueFor(descriptor.shape.positions[position]);
        });
      }
    } else if (descriptor.shape.kind === "tuples") {
      nestedMutation(descriptor, "row", (current) => {
        if (current.length === 0) current.push(null);
        else current[0] = null;
      });
      for (
        let position = 0;
        position < descriptor.shape.positions.length;
        position += 1
      ) {
        nestedMutation(descriptor, `row-position-${position}`, (current) => {
          assert.ok(current[0], `${descriptor.key}: baseline nested tuple row`);
          current[0][position] = wrongValueFor(
            descriptor.shape.positions[position],
          );
        });
      }
    } else {
      for (const [field, fieldSchema] of Object.entries(descriptor.shape.fields)) {
        nestedMutation(descriptor, `field-${field}`, (current) => {
          current[field] = wrongValueFor(fieldSchema.kinds);
        });
      }
    }
  }
});

test("Task 6 CLI distinguishes file I/O failures from invalid JSON", () => {
  const directory = mkdtempSync(join(tmpdir(), "task6-io-boundary-"));
  try {
    const missingScene = join(directory, "missing-scene.excalidraw");
    const result = spawnSync(
      process.execPath,
      [
        fileURLToPath(new URL("./validate-algorithm-v0.2.mjs", import.meta.url)),
        missingScene,
        fileURLToPath(manifestPath),
      ],
      { encoding: "utf8" },
    );
    assert.equal(result.status, 1);
    assert.equal(result.stderr, "");
    assert.deepEqual(JSON.parse(result.stdout).issues, [
      {
        code: "VALIDATOR_SCENE_IO_FAILURE",
        detail: "scene file could not be read",
      },
    ]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("Task 6 CLI rejects malformed manifest shape at the schema boundary", () => {
  const directory = mkdtempSync(join(tmpdir(), "task6-schema-boundary-"));
  try {
    const sceneFile = join(directory, "scene.excalidraw");
    const manifestFile = join(directory, "manifest.json");
    writeFileSync(sceneFile, JSON.stringify({ type: "excalidraw", elements: [] }));
    writeFileSync(manifestFile, JSON.stringify({ entries: null }));
    const result = spawnSync(
      process.execPath,
      [
        fileURLToPath(new URL("./validate-algorithm-v0.2.mjs", import.meta.url)),
        sceneFile,
        manifestFile,
      ],
      { encoding: "utf8" },
    );
    assert.equal(result.status, 1);
    assert.equal(result.stderr, "");
    assert.deepEqual(JSON.parse(result.stdout).issues, [
      {
        code: "VALIDATOR_MANIFEST_INPUT_MALFORMED",
        detail: "manifest.entries must be an array",
      },
    ]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("Task 6 spatial index rejects non-finite cell sizes instead of looping", async () => {
  const { createTask6PerpendicularSpatialIndex } = await import(
    "./validate-algorithm-v0.2.geometry.mjs"
  );
  const vertical = [
    { fixed: 1, minimum: 0, maximum: 1 },
  ];
  for (const cellSize of [Number.NaN, Number.POSITIVE_INFINITY, 0, -1]) {
    assert.throws(
      () => createTask6PerpendicularSpatialIndex(vertical, 1e-6, { cellSize }),
      /cellSize must be a finite positive number/,
    );
  }
});

test("Task 6 semantic ownership negatives do not mask positive mixed clauses", () => {
  for (const text of [
    "cannot own canonical write; perform canonical design write",
    "cannot emit final RunOutcome; emits final RunOutcome",
  ]) {
    const scene = task6ClaimDecisionFixture();
    scene.elements.push(
      { id: "alg2_brf_mixed_owner", type: "rectangle", x: 600, y: 0, width: 100, height: 100 },
      { id: "alg2_brf_mixed_owner-label", type: "text", text, originalText: text, containerId: "alg2_brf_mixed_owner" },
    );
    const codes = task6Codes(scene);
    assert.ok(
      codes.has(
        text.includes("canonical")
          ? "TASK6_CANONICAL_OWNER_VIOLATION"
          : "TASK6_FINAL_OWNER_VIOLATION",
      ),
      text,
    );
  }
});
