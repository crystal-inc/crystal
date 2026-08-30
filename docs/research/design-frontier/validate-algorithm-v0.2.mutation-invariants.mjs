import { issue, sha256Json, task6ExactJsonEqual } from "./validate-algorithm-v0.2.core.mjs";
import { task6PhysicalSourceContracts } from "./validate-algorithm-v0.2.physical-contracts.mjs";
import { classifyTask6RawJsonMutation211 } from "./validate-algorithm-v0.2.mutation-support.mjs";
import { createTask6MutationOracleReferenceRegistry, validateTask6OracleReferences } from "./validate-algorithm-v0.2.oracle-data.mjs";
import { TASK6_CONTRACT, TASK6_DECISION_ORACLE, TASK6_FAITHFUL_NAMED_MUTATION_ORACLE, TASK6_MUTATION_SEMANTIC_ORACLE, TASK6_NAMED_CONTRACT_SHA256 } from "./validate-algorithm-v0.2.oracles.generated.mjs";
import { readFileSync } from "node:fs";

export function task6DecisionContracts(manifest) {
  const task6 = manifest.task6Oracle;
  if (
    !task6 ||
    !Array.isArray(task6.domainDecisionContracts) ||
    !Array.isArray(task6.consumerDecisionContracts)
  ) {
    return null;
  }
  return [...task6.domainDecisionContracts, ...task6.consumerDecisionContracts];
}

export function validateTask6DecisionOracle(graph, manifest) {
  const contracts = task6DecisionContracts(manifest);
  if (!contracts) {
    return [issue("TASK6_DECISION_ORACLE_MISSING", "task6Oracle")];
  }

  const issues = [];
  const contractHash = sha256Json(contracts);
  if (contractHash !== TASK6_DECISION_ORACLE.sha256) {
    issues.push(
      issue(
        "TASK6_DECISION_ORACLE_MISMATCH",
        `${contractHash}/${TASK6_DECISION_ORACLE.sha256}`,
      ),
    );
  }

  const present = contracts.filter(
    ([id]) => graph.nodes.get(id)?.type === "diamond",
  );
  if (present.length !== TASK6_DECISION_ORACLE.count) {
    issues.push(
      issue(
        "TASK6_DECISION_COUNT_MISMATCH",
        `${present.length}/${TASK6_DECISION_ORACLE.count}`,
      ),
    );
  }

  const orderedPairCount = contracts.reduce(
    (count, [, pairs]) => count + (Array.isArray(pairs) ? pairs.length : 0),
    0,
  );
  if (orderedPairCount !== TASK6_DECISION_ORACLE.orderedPairCount) {
    issues.push(
      issue(
        "TASK6_DECISION_PAIR_COUNT_MISMATCH",
        `${orderedPairCount}/${TASK6_DECISION_ORACLE.orderedPairCount}`,
      ),
    );
  }

  for (const [id, expectedPairs] of contracts) {
    if (graph.nodes.get(id)?.type !== "diamond") continue;
    const actualPairs = (graph.outgoing.get(id) ?? []).map(({ guard, to }) => [
      guard,
      to,
    ]);
    if (JSON.stringify(actualPairs) !== JSON.stringify(expectedPairs)) {
      issues.push(issue("TASK6_DECISION_CONTRACT_MISMATCH", id));
    }
  }

  const declaredIds = new Set(task6PhysicalSourceContracts(manifest).map(([id]) => id));
  for (const [id, node] of graph.nodes) {
    if (
      node.type === "diamond" &&
      /^alg2_(mm|rb|brf|brr)_/.test(id) &&
      !declaredIds.has(id)
    ) {
      issues.push(issue("TASK6_UNDECLARED_DECISION", id));
    }
  }
  return issues;
}

export function validateTask6NamedOracle(manifest) {
  const task6 = manifest.task6Oracle;
  if (!task6 || typeof task6.contracts !== "object" || task6.contracts === null) {
    return [issue("TASK6_NAMED_ORACLE_MISSING", "task6Oracle.contracts")];
  }
  const issues = [];
  if (task6.briefSha256 !== TASK6_CONTRACT.briefSha256) {
    issues.push(
      issue(
        "TASK6_BRIEF_HASH_MISMATCH",
        `${task6.briefSha256}/${TASK6_CONTRACT.briefSha256}`,
      ),
    );
  }
  const contractNames = Object.keys(task6.contracts);
  if (contractNames.length !== TASK6_CONTRACT.namedOracleCount) {
    issues.push(
      issue(
        "TASK6_NAMED_ORACLE_COUNT_MISMATCH",
        `${contractNames.length}/${TASK6_CONTRACT.namedOracleCount}`,
      ),
    );
  }
  const actualHash = sha256Json(task6.contracts);
  if (actualHash !== TASK6_CONTRACT.namedOracleSha256) {
    issues.push(
      issue(
        "TASK6_NAMED_ORACLE_MISMATCH",
        `${actualHash}/${TASK6_CONTRACT.namedOracleSha256}`,
      ),
    );
  }
  const machineManifestHash = sha256Json([
    manifest.memoryMachine,
    manifest.rollbackMachine,
    manifest.forwardBridge,
    manifest.reverseBridge,
  ]);
  if (machineManifestHash !== TASK6_CONTRACT.machineManifestSha256) {
    issues.push(
      issue(
        "TASK6_MACHINE_MANIFEST_MISMATCH",
        `${machineManifestHash}/${TASK6_CONTRACT.machineManifestSha256}`,
      ),
    );
  }
  return issues;
}

export const TASK6_MUTATION_ORACLE_REFERENCE_REGISTRY =
  createTask6MutationOracleReferenceRegistry(
    Object.keys(TASK6_NAMED_CONTRACT_SHA256),
  );

export function validateTask6MutationOracleReferences(manifest) {
  return validateTask6OracleReferences(
    manifest,
    TASK6_MUTATION_ORACLE_REFERENCE_REGISTRY,
  );
}

export function validateTask6NamedContractMembers(manifest, onlyKeys) {
  const contracts = manifest.task6Oracle?.contracts;
  if (!contracts || typeof contracts !== "object" || Array.isArray(contracts)) {
    return [issue("TASK6_NAMED_CONTRACTS_MISSING", "task6Oracle.contracts")];
  }
  const keys = onlyKeys ?? Object.keys(TASK6_NAMED_CONTRACT_SHA256);
  const issues = [];
  for (const key of keys) {
    const expectedSha256 = TASK6_NAMED_CONTRACT_SHA256[key];
    if (!expectedSha256) {
      issues.push(issue("TASK6_NAMED_CONTRACT_UNDECLARED", key));
      continue;
    }
    if (!Object.hasOwn(contracts, key)) {
      issues.push(issue("TASK6_NAMED_CONTRACT_MISSING", key));
      continue;
    }
    if (sha256Json(contracts[key]) !== expectedSha256) {
      issues.push(issue("TASK6_NAMED_CONTRACT_MISMATCH", key));
    }
  }
  if (!onlyKeys) {
    for (const key of Object.keys(contracts)) {
      if (!Object.hasOwn(TASK6_NAMED_CONTRACT_SHA256, key)) {
        issues.push(issue("TASK6_NAMED_CONTRACT_UNDECLARED", key));
      }
    }
  }
  return issues;
}

export function validateTask6ProductionBreakSemantic(manifest, number) {
  void manifest;
  return [
    issue(
      "TASK6_SCALAR_PATH_MUTATION_ORACLE_DISABLED",
      `mutation ${number} requires its exact executable seam`,
    ),
  ];
}

export function validateTask6FaithfulContractMutation(
  scene,
  manifest,
  number,
) {
  void scene;
  void manifest;
  return [
    issue(
      "TASK6_FAITHFUL_CONTRACT_MUTATION_UNSUPPORTED",
      `mutation ${number} requires an exact graph, named, runtime, raw-JSON, or Compiler-API oracle`,
    ),
  ];
}

export const TASK6_FAITHFUL_NAMED_MUTATION_BY_NUMBER = new Map(
  TASK6_FAITHFUL_NAMED_MUTATION_ORACLE,
);

export function task6MutationDeepIncludes(value, needle) {
  if (task6ExactJsonEqual(value, needle)) return true;
  if (Array.isArray(value)) {
    return value.some((member) => task6MutationDeepIncludes(member, needle));
  }
  if (value && typeof value === "object") {
    return Object.values(value).some((member) =>
      task6MutationDeepIncludes(member, needle));
  }
  return false;
}

export function task6MutationInvariant(condition, detail) {
  if (!condition) throw new Error(detail);
}

export function task6SelectMutationRow(root, context, number) {
  if (!context) return root;
  task6MutationInvariant(
    Array.isArray(root),
    `mutation ${number} context root must be an array`,
  );
  const matches = root.filter((row) =>
    context.every((needle) => task6MutationDeepIncludes(row, needle)));
  task6MutationInvariant(
    matches.length === 1,
    `mutation ${number} context selected ${matches.length} rows`,
  );
  return matches[0];
}

export function task6MutateOneExactValue(root, before, after, remove, number) {
  const matches = [];
  const walk = (value, parent, key) => {
    if (task6ExactJsonEqual(value, before)) {
      matches.push([parent, key]);
      return;
    }
    if (Array.isArray(value)) {
      value.forEach((member, index) => walk(member, value, index));
    } else if (value && typeof value === "object") {
      Object.entries(value).forEach(([memberKey, member]) =>
        walk(member, value, memberKey));
    }
  };
  walk(root, null, null);
  task6MutationInvariant(
    matches.length === 1,
    `mutation ${number} matched ${matches.length} exact values`,
  );
  const [parent, key] = matches[0];
  task6MutationInvariant(parent, `mutation ${number} cannot replace selected root`);
  if (remove) {
    task6MutationInvariant(
      Array.isArray(parent),
      `mutation ${number} removal parent must be ordered`,
    );
    parent.splice(key, 1);
  } else {
    parent[key] = structuredClone(after);
  }
}

export function task6SetOneDeepKey(root, key, before, after, number) {
  const matches = [];
  const walk = (value) => {
    if (!value || typeof value !== "object") return;
    if (Object.hasOwn(value, key) && task6ExactJsonEqual(value[key], before)) {
      matches.push(value);
    }
    Object.values(value).forEach(walk);
  };
  walk(root);
  task6MutationInvariant(
    matches.length === 1,
    `mutation ${number} matched ${matches.length} ${key} keys`,
  );
  matches[0][key] = structuredClone(after);
}

export function task6ApplyLiteralNamedMutation(manifest, number, spec) {
  const root = spec.target === "mutationFamilies"
    ? manifest.task6Oracle?.mutationFamilies
    : manifest.task6Oracle?.contracts?.[spec.target];
  task6MutationInvariant(root !== undefined, `mutation ${number} target missing`);
  if (spec.op === "set-index-root") {
    task6MutationInvariant(
      typeof root[spec.index] === "string" &&
        root[spec.index].startsWith(`${number}.`),
      `mutation ${number} catalog row mismatch`,
    );
    root[spec.index] = structuredClone(spec.after);
    return;
  }
  if (spec.op === "remove-from-key") {
    task6MutationInvariant(Array.isArray(root[spec.key]), `mutation ${number} key missing`);
    const matches = root[spec.key]
      .map((value, index) => [value, index])
      .filter(([value]) => task6ExactJsonEqual(value, spec.before));
    task6MutationInvariant(matches.length === 1, `mutation ${number} key member mismatch`);
    root[spec.key].splice(matches[0][1], 1);
    return;
  }
  if (spec.op === "append") {
    task6MutationInvariant(Array.isArray(root), `mutation ${number} append root`);
    task6MutationInvariant(
      !root.some((member) => task6ExactJsonEqual(member, spec.after)),
      `mutation ${number} append value already present`,
    );
    root.push(structuredClone(spec.after));
    return;
  }
  if (spec.op === "duplicate-index") {
    task6MutationInvariant(Array.isArray(root), `mutation ${number} duplicate root`);
    root.splice(spec.index + 1, 0, structuredClone(root[spec.index]));
    return;
  }
  const selected = task6SelectMutationRow(root, spec.context, number);
  if (spec.op === "remove-row" || spec.op === "duplicate-row") {
    const index = root.indexOf(selected);
    task6MutationInvariant(index >= 0, `mutation ${number} selected row absent`);
    if (spec.op === "remove-row") root.splice(index, 1);
    else root.splice(index + 1, 0, structuredClone(selected));
  } else if (spec.op === "replace") {
    task6MutateOneExactValue(selected, spec.before, spec.after, false, number);
  } else if (spec.op === "remove") {
    task6MutateOneExactValue(selected, spec.before, undefined, true, number);
  } else if (spec.op === "set-index") {
    task6MutationInvariant(Array.isArray(selected), `mutation ${number} index target`);
    task6MutationInvariant(
      task6ExactJsonEqual(selected[spec.index], spec.before),
      `mutation ${number} index before mismatch`,
    );
    selected[spec.index] = structuredClone(spec.after);
  } else if (spec.op === "set-key") {
    task6MutationInvariant(
      task6ExactJsonEqual(selected[spec.key], spec.before),
      `mutation ${number} key before mismatch`,
    );
    selected[spec.key] = structuredClone(spec.after);
  } else if (spec.op === "set-deep-key") {
    task6SetOneDeepKey(selected, spec.key, spec.before, spec.after, number);
  } else if (spec.op === "move-required") {
    task6MutationInvariant(
      Array.isArray(selected[2]) && Array.isArray(selected[3]),
      `mutation ${number} required/forbidden tuple`,
    );
    const index = selected[3].indexOf(spec.value);
    task6MutationInvariant(index >= 0, `mutation ${number} forbidden member absent`);
    selected[3].splice(index, 1);
    selected[2].push(spec.value);
  } else if (spec.op === "append-row") {
    const candidates = [];
    const walk = (value) => {
      if (!Array.isArray(value)) return;
      if (
        value !== selected &&
        (spec.allowDuplicate || !task6MutationDeepIncludes(value, spec.after))
      ) candidates.push(value);
      value.forEach(walk);
    };
    walk(selected);
    const compatible = candidates.filter((candidate) =>
      Array.isArray(spec.after)
        ? candidate.every((member) => Array.isArray(member))
        : candidate.every((member) => typeof member === typeof spec.after));
    task6MutationInvariant(
      compatible.length === 1,
      `mutation ${number} append-row selected ${compatible.length} arrays`,
    );
    compatible[0].push(structuredClone(spec.after));
  } else {
    throw new Error(`unsupported literal named mutation ${number}:${spec.op}`);
  }
}

export function task6CountExactMutationValues(root, needle) {
  let count = 0;
  const walk = (value) => {
    if (task6ExactJsonEqual(value, needle)) {
      count += 1;
      return;
    }
    if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === "object") Object.values(value).forEach(walk);
  };
  walk(root);
  return count;
}

export function task6NamedMutationInvariantHolds(manifest, number, spec) {
  const root = spec.target === "mutationFamilies"
    ? manifest.task6Oracle?.mutationFamilies
    : manifest.task6Oracle?.contracts?.[spec.target];
  if (root === undefined) return false;
  if (spec.op === "set-index-root") {
    return typeof root[spec.index] === "string" &&
      root[spec.index].startsWith(`${number}.`) &&
      !task6ExactJsonEqual(root[spec.index], spec.after);
  }
  if (spec.op === "remove-from-key") {
    return Array.isArray(root[spec.key]) &&
      root[spec.key].filter((value) => task6ExactJsonEqual(value, spec.before)).length === 1;
  }
  if (spec.op === "append") {
    return Array.isArray(root) &&
      root.filter((value) => task6ExactJsonEqual(value, spec.after)).length === 0;
  }
  if (spec.op === "duplicate-index") {
    return Array.isArray(root) &&
      new Set(root.map((value) => JSON.stringify(value))).size === root.length;
  }
  const selectedRows = spec.context
    ? Array.isArray(root)
      ? root.filter((row) =>
          spec.context.every((needle) => task6MutationDeepIncludes(row, needle)))
      : []
    : [root];
  if (spec.op === "remove-row" || spec.op === "duplicate-row") {
    return selectedRows.length === 1;
  }
  if (selectedRows.length !== 1) return false;
  const selected = selectedRows[0];
  if (spec.op === "replace") {
    return task6CountExactMutationValues(selected, spec.before) === 1 &&
      task6CountExactMutationValues(selected, spec.after) ===
        (spec.expectedAfterOccurrences ?? 0);
  }
  if (spec.op === "remove") {
    return task6CountExactMutationValues(selected, spec.before) === 1;
  }
  if (spec.op === "set-index") {
    return Array.isArray(selected) &&
      task6ExactJsonEqual(selected[spec.index], spec.before);
  }
  if (spec.op === "set-key") {
    return task6ExactJsonEqual(selected[spec.key], spec.before);
  }
  if (spec.op === "set-deep-key") {
    return task6CountExactMutationValues(selected, spec.before) === 1 &&
      task6CountExactMutationValues(selected, spec.after) ===
        (spec.expectedAfterOccurrences ?? 0);
  }
  if (spec.op === "move-required") {
    return Array.isArray(selected[2]) && Array.isArray(selected[3]) &&
      !selected[2].includes(spec.value) && selected[3].includes(spec.value);
  }
  if (spec.op === "append-row") {
    return task6CountExactMutationValues(selected, spec.after) ===
      (spec.expectedOccurrences ?? 0);
  }
  return false;
}

export function validateTask6NamedMutationInvariants(manifest, onlyNumbers) {
  const selectedNumbers = onlyNumbers ? new Set(onlyNumbers) : null;
  const issues = [];
  for (const [number, spec] of TASK6_FAITHFUL_NAMED_MUTATION_ORACLE) {
    if (selectedNumbers && !selectedNumbers.has(number)) continue;
    if (task6NamedMutationInvariantHolds(manifest, number, spec)) continue;
    const row = TASK6_MUTATION_SEMANTIC_ORACLE.find(
      (candidate) => candidate.number === number,
    );
    issues.push(
      issue(
        row?.expectedCode ??
          `TASK6_MUTATION_${String(number).padStart(3, "0")}_NAMED_INVARIANT`,
        `${spec.target}:${spec.op}`,
      ),
    );
  }
  return issues;
}

export function validateTask6FaithfulNamedMutation(
  manifest,
  number,
  target,
  baselineManifest,
  options = {},
) {
  const row = TASK6_MUTATION_SEMANTIC_ORACLE.find(
    (candidate) => candidate.number === number,
  );
  const spec = TASK6_FAITHFUL_NAMED_MUTATION_BY_NUMBER.get(number);
  if (!row || !spec) {
    return [issue("TASK6_FAITHFUL_NAMED_MUTATION_UNKNOWN", String(number))];
  }
  if (target !== spec.target) {
    return [
      issue(
        "TASK6_MUTATION_TARGET_DRIFT",
        `${number}:${target}/${spec.target}`,
      ),
    ];
  }
  if (!baselineManifest) {
    return [issue("TASK6_MUTATION_BASELINE_REQUIRED", `${number}:${target}`)];
  }
  let expectedManifest;
  try {
    expectedManifest = structuredClone(baselineManifest);
    task6ApplyLiteralNamedMutation(expectedManifest, number, spec);
  } catch (error) {
    return [
      issue(
        "TASK6_MUTATION_OPERATOR_ORACLE_INVALID",
        error instanceof Error ? error.message : String(error),
      ),
    ];
  }
  if (!task6ExactJsonEqual(manifest, expectedManifest)) {
    return [issue("TASK6_MUTATION_OPERATOR_MISMATCH", `${number}:${target}:${spec.op}`)];
  }
  const recompute = options.recomputeNamedInvariants ??
    validateTask6NamedMutationInvariants;
  const underlying = recompute(manifest, [number]);
  const exactUnderlying = underlying.find(({ code }) => code === row.expectedCode);
  if (!exactUnderlying) {
    return [
      issue(
        "TASK6_MUTATION_TARGET_VALIDATOR_DID_NOT_REJECT",
        `${number}:${target}:${spec.op}`,
      ),
    ];
  }
  return [exactUnderlying];
}

export function validateTask6RawManifestJsonMutation(rawManifest, number = 211) {
  const baseline = readFileSync(
    new URL("./algorithm-v0.2-graph-manifest.json", import.meta.url),
    "utf8",
  );
  const classification = number === 211
    ? classifyTask6RawJsonMutation211(rawManifest, baseline)
    : (() => {
      try {
        JSON.parse(rawManifest);
        return "valid";
      } catch {
        return "invalid";
      }
    })();
  if (classification === "valid") return [];
  if (classification === "attack") {
    const semanticRow = TASK6_MUTATION_SEMANTIC_ORACLE.find(
      (candidate) => candidate.number === number,
    );
    return [
      issue(
        semanticRow?.expectedCode ?? "TASK6_RAW_MANIFEST_JSON_INVALID",
        "exact raw-manifest quote mutation 211",
      ),
    ];
  }
  return [
    issue(
      "TASK6_RAW_MANIFEST_JSON_INVALID",
      "manifest JSON could not be parsed",
    ),
  ];
}

export function validateTask6MutationCatalog(manifest) {
  const rows = manifest.task6Oracle?.mutationFamilies;
  if (!Array.isArray(rows)) {
    return [issue("TASK6_MUTATION_CATALOG_MISSING", "task6Oracle.mutationFamilies")];
  }
  const issues = [];
  if (rows.length !== TASK6_CONTRACT.mutationFamilies) {
    issues.push(
      issue(
        "TASK6_MUTATION_CATALOG_MISMATCH",
        `${rows.length}/${TASK6_CONTRACT.mutationFamilies}`,
      ),
    );
  }
  const numberingIsContiguous = rows.every(
    (row, index) => typeof row === "string" && row.startsWith(`${index + 1}. `),
  );
  if (
    !numberingIsContiguous ||
    sha256Json(rows) !== TASK6_CONTRACT.mutationFamiliesSha256
  ) {
    issues.push(issue("TASK6_MUTATION_CATALOG_DIGEST_MISMATCH", "items 1..245"));
  }
  return issues;
}
