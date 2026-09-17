import { issue, sha256Json } from "./validate-algorithm-v0.2.core.mjs";
import { isReachableWithout } from "./validate-algorithm-v0.2.implementation.mjs";
import { TASK6_CONTRACT, TASK6_INDEPENDENT_LOOP_ORACLE } from "./validate-algorithm-v0.2.oracles.generated.mjs";
import { task6MachineForNode } from "./validate-algorithm-v0.2.ownership.mjs";
import {
  task6ExpectedPhysicalGraph,
  task6PhysicalSourceContracts,
} from "./validate-algorithm-v0.2.physical-contracts.mjs";

export function validateTask6DerivedCounts(manifest) {
  const contracts = manifest.task6Oracle?.contracts;
  if (!contracts) return [];
  const issues = [];
  const count = (code, actual, expected) => {
    if (actual !== expected) issues.push(issue(code, `${actual}/${expected}`));
  };

  const restoreVariants = Array.isArray(contracts.TASK6_RESTORE_TARGET_CONTRACTS)
    ? contracts.TASK6_RESTORE_TARGET_CONTRACTS.reduce(
      (total, row) => total + (Array.isArray(row?.[1]) ? row[1].length : 0),
      0,
    )
    : 0;
  count(
    "TASK6_RESTORE_VARIANT_COUNT_MISMATCH",
    restoreVariants,
    TASK6_CONTRACT.restoreVariants,
  );

  const partialTargets = contracts.TASK6_BRIDGE_PARTIAL_INGRESS_TARGETS;
  const expectedPhysical = task6ExpectedPhysicalGraph(manifest);
  const bridgePartialIngresses = Array.isArray(partialTargets)
    ? expectedPhysical.edges.filter(({ to }) => partialTargets.includes(to)).length
    : 0;
  count(
    "TASK6_BRIDGE_PARTIAL_INGRESS_COUNT_MISMATCH",
    bridgePartialIngresses,
    TASK6_CONTRACT.bridgePartialIngresses,
  );
  count(
    "TASK6_BRIDGE_CLOSED_DESCRIPTOR_COUNT_MISMATCH",
    contracts.TASK6_BRIDGE_CLOSED_PROJECTION_DESCRIPTORS &&
      typeof contracts.TASK6_BRIDGE_CLOSED_PROJECTION_DESCRIPTORS === "object"
      ? Object.keys(contracts.TASK6_BRIDGE_CLOSED_PROJECTION_DESCRIPTORS).length
      : 0,
    TASK6_CONTRACT.bridgeClosedDescriptors,
  );
  count(
    "TASK6_BRIDGE_PRESERVE_PRIOR_COUNT_MISMATCH",
    Array.isArray(contracts.TASK6_BRIDGE_PRESERVE_PRIOR_PROJECTION_INGRESS_KEYS)
      ? contracts.TASK6_BRIDGE_PRESERVE_PRIOR_PROJECTION_INGRESS_KEYS.length
      : 0,
    TASK6_CONTRACT.bridgePreservePriorIngresses,
  );

  count(
    "TASK6_RECOVERY_PUBLICATION_COUNT_MISMATCH",
    Array.isArray(contracts.TASK6_RECOVERY_PUBLICATION_PROJECTION_CONTRACTS)
      ? contracts.TASK6_RECOVERY_PUBLICATION_PROJECTION_CONTRACTS.length
      : 0,
    TASK6_CONTRACT.recoveryPublicationRows,
  );
  const hydrationRows = contracts.TASK6_DOMAIN_RECOVERY_HYDRATION_SOURCE_KEY_CONTRACTS;
  const hydrationOrder = contracts.TASK6_DOMAIN_RECOVERY_HYDRATION_SOURCE_KEY_ORDER;
  const hydrationMap = contracts.TASK6_DOMAIN_RECOVERY_HYDRATION_SOURCE_KEY_MAP;
  count(
    "TASK6_RECOVERY_HYDRATION_COUNT_MISMATCH",
    Array.isArray(hydrationRows) ? hydrationRows.length : 0,
    TASK6_CONTRACT.recoveryHydrationCases,
  );
  if (Array.isArray(hydrationRows) && Array.isArray(hydrationOrder) && hydrationMap) {
    const derivedOrder = hydrationRows.map((row) => row.join("\u0000"));
    if (
      JSON.stringify(derivedOrder) !== JSON.stringify(hydrationOrder) ||
      JSON.stringify(Object.keys(hydrationMap)) !== JSON.stringify(hydrationOrder) ||
      JSON.stringify(Object.values(hydrationMap)) !== JSON.stringify(hydrationRows) ||
      hydrationOrder.some((key, index) => hydrationOrder.indexOf(key) !== index)
    ) {
      issues.push(issue("TASK6_RECOVERY_HYDRATION_ORDER_MISMATCH", "map/order/contracts"));
    }
    count(
      "TASK6_RECOVERY_HYDRATION_BRF_COUNT_MISMATCH",
      hydrationRows.filter(([machine]) => machine === "BRF").length,
      TASK6_CONTRACT.recoveryHydrationBrf,
    );
    count(
      "TASK6_RECOVERY_HYDRATION_BRR_COUNT_MISMATCH",
      hydrationRows.filter(([machine]) => machine === "BRR").length,
      TASK6_CONTRACT.recoveryHydrationBrr,
    );
  }
  const hydrationCounts = contracts.TASK6_DOMAIN_RECOVERY_HYDRATION_COUNTS;
  if (
    JSON.stringify(hydrationCounts) !==
    JSON.stringify({ total: 99, BRF: 53, BRR: 46 })
  ) {
    issues.push(issue("TASK6_RECOVERY_HYDRATION_DERIVED_COUNT_MISMATCH", JSON.stringify(hydrationCounts)));
  }
  const compilerAudit = contracts.TASK6_HYDRATION_EXTERNAL_COMPILER_AUDIT_ORACLE;
  if (
    compilerAudit?.quartets !== 99 ||
    compilerAudit?.nonNeverQuartets !== 99 ||
    compilerAudit?.affectedQuartets !== 0 ||
    compilerAudit?.requiredNeverPathCount !== 0
  ) {
    issues.push(issue("TASK6_HYDRATION_COMPILER_AUDIT_MISMATCH", "99/99/0/0"));
  }

  const wireRows = contracts.TASK6_WIRE_KIND_CONTRACTS;
  const syntacticStartRows = Array.isArray(wireRows)
    ? wireRows.filter((row) => /^START_/.test(row?.[2] ?? ""))
    : [];
  const distributedStartLeaves = syntacticStartRows.length +
    syntacticStartRows.filter(
      ([machine, , inputKind, , operation]) =>
        machine === "RB" && inputKind === "START_REPLAY" && operation.includes("|"),
    ).length;
  count(
    "TASK6_DISTRIBUTED_START_LEAF_COUNT_MISMATCH",
    distributedStartLeaves,
    TASK6_CONTRACT.distributedStartLeaves,
  );

  const governanceRows = contracts.TASK6_GOVERNANCE_EFFECT_RECEIPT_RESOURCE_EQUALITY_CONTRACTS;
  const operationRows = contracts.TASK6_GOVERNANCE_OPERATION_HASH_CONTRACTS;
  const committedGovernanceRows = Array.isArray(governanceRows)
    ? governanceRows.filter(([machine]) => machine === "BRF" || machine === "BRR")
    : [];
  const governanceLeaves = committedGovernanceRows.length *
    (Array.isArray(operationRows) ? operationRows.length : 0);
  count(
    "TASK6_GOVERNANCE_LEAF_COUNT_MISMATCH",
    governanceLeaves,
    TASK6_CONTRACT.governanceLeaves,
  );

  for (const [name, expectedCount, code] of [
    ["TASK6_DOMAIN_RECOVERY_CAPABILITY_CORE_PREIMAGE_FIELDS", TASK6_CONTRACT.capabilityCorePreimage, "TASK6_CAPABILITY_CORE_PREIMAGE_COUNT_MISMATCH"],
    ["TASK6_DOMAIN_RECOVERY_CAPABILITY_RETRY_PREIMAGE_FIELDS", TASK6_CONTRACT.capabilityRetryPreimage, "TASK6_CAPABILITY_RETRY_PREIMAGE_COUNT_MISMATCH"],
    ["TASK6_DOMAIN_RECOVERY_INTENT_BINDING_PREIMAGE_FIELDS", TASK6_CONTRACT.recoveryIntentPreimage, "TASK6_RECOVERY_INTENT_PREIMAGE_COUNT_MISMATCH"],
  ]) {
    const fields = contracts[name];
    count(code, Array.isArray(fields) ? fields.length : 0, expectedCount);
    if (Array.isArray(fields) && fields.some((field, index) => fields.indexOf(field) !== index)) {
      issues.push(issue("TASK6_PREIMAGE_DUPLICATE_FIELD", name));
    }
  }
  if (contracts.TASK6_DOMAIN_RECOVERY_CAPABILITY_CORE_PREIMAGE_FIELDS?.includes("capabilityHash") ||
      contracts.TASK6_DOMAIN_RECOVERY_CAPABILITY_RETRY_PREIMAGE_FIELDS?.includes("capabilityHash") ||
      contracts.TASK6_DOMAIN_RECOVERY_INTENT_BINDING_PREIMAGE_FIELDS?.includes("requestBindingHash")) {
    issues.push(issue("TASK6_PREIMAGE_SELF_REFERENCE", "capabilityHash/requestBindingHash"));
  }

  for (const [name, expectedCount] of [
    ["TASK6_CONTROL_CONTEXT_ACTION_CONTRACTS", 9],
    ["TASK6_VIRTUAL_ACTION_GRAPH_CONTRACTS", 12],
    ["TASK6_AUTHORITATIVE_EVIDENCE_CONTRACTS", 3],
    ["TASK6_RB_RESOURCE_EVIDENCE_PROJECTION_CONTRACTS", 6],
    ["TASK6_WIRE_KIND_CONTRACTS", 29],
    ["TASK6_BRIDGE_PHASE_INDEX_CONTRACTS", 31],
    ["TASK6_RECOVERY_ELIGIBILITY_CANONICAL_BINDING_CONTRACTS", 5],
  ]) {
    count(
      `TASK6_${name.slice(6)}_COUNT_MISMATCH`,
      Array.isArray(contracts[name]) ? contracts[name].length : 0,
      expectedCount,
    );
  }
  return issues;
}

export function validateTask6EffectFences(graph, manifest) {
  const contracts = manifest.task6Oracle?.contracts;
  if (!contracts) return [];
  const fences = contracts.TASK6_EFFECT_FENCE_CONTRACTS;
  const effects = contracts.TASK6_DURABLE_EFFECT_IDS;
  if (!Array.isArray(fences) || !Array.isArray(effects)) {
    return [issue("TASK6_EFFECT_FENCE_ORACLE_MISSING", "fences/effects")];
  }

  const issues = [];
  const presentFences = fences.filter(
    ([id]) => graph.nodes.get(id)?.type === "diamond",
  );
  if (presentFences.length !== TASK6_CONTRACT.effectFences) {
    issues.push(
      issue(
        "TASK6_EFFECT_FENCE_COUNT_MISMATCH",
        `${presentFences.length}/${TASK6_CONTRACT.effectFences}`,
      ),
    );
  }
  const presentEffects = effects.filter((id) => graph.nodes.has(id));
  if (presentEffects.length !== TASK6_CONTRACT.durableEffects) {
    issues.push(
      issue(
        "TASK6_DURABLE_EFFECT_COUNT_MISMATCH",
        `${presentEffects.length}/${TASK6_CONTRACT.durableEffects}`,
      ),
    );
  }

  for (let index = 0; index < fences.length; index += 1) {
    const [fenceId, expectedPairs] = fences[index];
    if (expectedPairs?.[0]?.[1] !== effects[index]) {
      issues.push(issue("TASK6_EFFECT_FENCE_POSITION_MISMATCH", `${index}:${fenceId}`));
    }
    if (graph.nodes.get(fenceId)?.type !== "diamond") continue;
    const actualPairs = (graph.outgoing.get(fenceId) ?? []).map(({ guard, to }) => [
      guard,
      to,
    ]);
    if (JSON.stringify(actualPairs) !== JSON.stringify(expectedPairs)) {
      issues.push(issue("TASK6_EFFECT_FENCE_CONTRACT_MISMATCH", fenceId));
    }
  }
  return issues;
}

export function validateTask6Dominance(graph, manifest) {
  const contracts = manifest.task6Oracle?.contracts;
  if (!contracts) return [];
  const roots = [
    ...(contracts.TASK6_ROOT_IDS ?? []),
    ...(contracts.TASK6_EXTERNAL_RECOVERY_PRODUCER_ROOT_IDS ?? []),
  ].filter((id) => graph.nodes.has(id));
  const issues = [];
  for (let index = 0; index < contracts.TASK6_EFFECT_FENCE_CONTRACTS.length; index += 1) {
    const [fence] = contracts.TASK6_EFFECT_FENCE_CONTRACTS[index];
    const effect = contracts.TASK6_DURABLE_EFFECT_IDS[index];
    if (!graph.nodes.has(fence) || !graph.nodes.has(effect)) continue;
    if (roots.some((root) => isReachableWithout(graph, root, effect, fence))) {
      issues.push(issue("TASK6_EFFECT_FENCE_DOMINANCE_VIOLATION", effect));
    }
  }
  return issues;
}

export function validateTask6IndependentLoopOracle(graph, manifest) {
  const manifestLoops = manifest.task6Oracle?.contracts?.TASK6_LOOP_CONTRACTS;
  if (!Array.isArray(manifestLoops)) {
    return [issue("TASK6_LOOP_MANIFEST_ORACLE_MISSING", "TASK6_LOOP_CONTRACTS")];
  }
  const issues = [];
  if (manifestLoops.length !== TASK6_INDEPENDENT_LOOP_ORACLE.length) {
    issues.push(
      issue(
        "TASK6_LOOP_MANIFEST_ORACLE_COUNT_MISMATCH",
        `${manifestLoops.length}/${TASK6_INDEPENDENT_LOOP_ORACLE.length}`,
      ),
    );
  }
  const rowCount = Math.max(
    manifestLoops.length,
    TASK6_INDEPENDENT_LOOP_ORACLE.length,
  );
  for (let index = 0; index < rowCount; index += 1) {
    const expected = TASK6_INDEPENDENT_LOOP_ORACLE[index];
    const actual = manifestLoops[index];
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      issues.push(
        issue(
          "TASK6_LOOP_MANIFEST_ORACLE_MISMATCH",
          `${index}:${expected?.id ?? actual?.id ?? "missing"}`,
        ),
      );
    }
    if (!expected || !graph) continue;
    const outgoingPairs = (graph.outgoing?.get(expected.from) ?? []).map(
      ({ guard, to }) => [guard, to],
    );
    const expectedPairs = [
      [expected.budgetLabel, expected.to],
      ...expected.exhaustedPairs,
    ];
    if (JSON.stringify(outgoingPairs) !== JSON.stringify(expectedPairs)) {
      issues.push(
        issue(
          "TASK6_LOOP_GRAPH_ORACLE_MISMATCH",
          `${index}:${expected.id}`,
        ),
      );
    }
  }
  return issues;
}

export function validateTask6LoopOracle(graph, manifest) {
  const loops = manifest.task6Oracle?.contracts?.TASK6_LOOP_CONTRACTS;
  if (!Array.isArray(loops)) {
    return [issue("TASK6_LOOP_ORACLE_MISSING", "TASK6_LOOP_CONTRACTS")];
  }
  const issues = [...validateTask6IndependentLoopOracle(graph, manifest)];
  const actualBackedgeIds = [];
  if (loops.length !== TASK6_CONTRACT.loops) {
    issues.push(issue("TASK6_LOOP_COUNT_MISMATCH", `${loops.length}/${TASK6_CONTRACT.loops}`));
  }

  const partitions = [
    ["MM", "memoryMachine", "alg2_mm_"],
    ["RB", "rollbackMachine", "alg2_rb_"],
    ["BRF", "forwardBridge", "alg2_brf_"],
    ["BRR", "reverseBridge", "alg2_brr_"],
  ];
  for (const [machine, section, prefix] of partitions) {
    const expectedIds = loops.filter(({ id }) => id.startsWith(prefix)).map(({ id }) => id);
    const actualIds = manifest[section]?.loopIds;
    if (JSON.stringify(actualIds) !== JSON.stringify(expectedIds)) {
      issues.push(issue("TASK6_LOOP_PARTITION_MISMATCH", machine));
    }
    if (expectedIds.length !== TASK6_CONTRACT.loopPartitions[machine]) {
      issues.push(
        issue(
          "TASK6_LOOP_PARTITION_COUNT_MISMATCH",
          `${machine}:${expectedIds.length}/${TASK6_CONTRACT.loopPartitions[machine]}`,
        ),
      );
    }
  }

  for (const loop of loops) {
    const outgoing = graph.outgoing.get(loop.from) ?? [];
    const matchingBackedges = outgoing.filter(
      ({ guard, to }) => guard === loop.budgetLabel && to === loop.to,
    );
    if (matchingBackedges.length === 0) {
      issues.push(issue("TASK6_LOOP_BACKEDGE_MISSING", loop.id));
    } else if (matchingBackedges.length !== 1) {
      issues.push(
        issue("TASK6_LOOP_BACKEDGE_MULTIPLICITY", `${loop.id}:${matchingBackedges.length}/1`),
      );
    } else {
      actualBackedgeIds.push(matchingBackedges[0].id);
    }
    const actualExhaustedPairs = outgoing
      .filter(({ guard, to }) => !(guard === loop.budgetLabel && to === loop.to))
      .map(({ guard, to }) => [guard, to]);
    if (JSON.stringify(actualExhaustedPairs) !== JSON.stringify(loop.exhaustedPairs)) {
      issues.push(issue("TASK6_LOOP_EXHAUSTED_PAIRS_MISMATCH", loop.id));
    }
    for (const field of ["counter", "limit", "deadline", "backoff", "exhaustionResults"]) {
      if (
        loop[field] === undefined ||
        (Array.isArray(loop[field]) && loop[field].length === 0) ||
        (typeof loop[field] === "string" && loop[field].length === 0)
      ) {
        issues.push(issue("TASK6_LOOP_BUDGET_FIELD_MISSING", `${loop.id}:${field}`));
      }
    }
  }
  if (
    actualBackedgeIds.length === TASK6_CONTRACT.loops &&
    sha256Json(actualBackedgeIds) !== TASK6_CONTRACT.backedgeIdOrderSha256
  ) {
    issues.push(
      issue(
        "TASK6_LOOP_BACKEDGE_ID_ORDER_MISMATCH",
        `${sha256Json(actualBackedgeIds)}/${TASK6_CONTRACT.backedgeIdOrderSha256}`,
      ),
    );
  }
  return issues;
}

export function validateTask6OrderedSourceFamily(graph, rows, family, expectedCount) {
  if (!Array.isArray(rows)) {
    return [issue(`TASK6_${family}_ORACLE_MISSING`, family)];
  }
  const issues = [];
  const presentCount = rows.filter(([source]) => graph.nodes.has(source)).length;
  if (presentCount !== expectedCount) {
    issues.push(
      issue(
        `TASK6_${family}_SOURCE_COUNT_MISMATCH`,
        `${presentCount}/${expectedCount}`,
      ),
    );
  }
  for (const [source, expectedPairs] of rows) {
    if (!graph.nodes.has(source)) continue;
    const actualPairs = (graph.outgoing.get(source) ?? []).map(({ guard, to }) => [
      guard,
      to,
    ]);
    if (JSON.stringify(actualPairs) !== JSON.stringify(expectedPairs)) {
      issues.push(issue(`TASK6_${family}_CONTRACT_MISMATCH`, source));
    }
  }
  return issues;
}

export function validateTask6SupportingSourceFamilies(graph, manifest) {
  const contracts = manifest.task6Oracle?.contracts;
  if (!contracts) return [];
  return [
    ...validateTask6OrderedSourceFamily(
      graph,
      contracts.TASK6_NONDECISION_OUTDEGREE_CONTRACTS,
      "NONDECISION",
      71,
    ),
    ...validateTask6OrderedSourceFamily(
      graph,
      contracts.TASK6_PROCESS_EDGE_CONTRACTS,
      "PROCESS",
      77,
    ),
  ];
}

export function validateTask6Adapters(graph, manifest) {
  const contracts = manifest.task6Oracle?.contracts;
  if (!contracts) return [];
  const finalAdapters = contracts.TASK6_M_ADAPTER_TRIPLES;
  const pendingAdapters = contracts.TASK6_M_NONTERMINAL_ADAPTER_CONTRACTS;
  if (!Array.isArray(finalAdapters) || !Array.isArray(pendingAdapters)) {
    return [issue("TASK6_M_ADAPTER_ORACLE_MISSING", "final/pending")];
  }
  const rows = [...finalAdapters, ...pendingAdapters];
  const issues = [];
  const present = rows.filter(([, , adapter]) => graph.nodes.has(adapter));
  if (present.length !== 37) {
    issues.push(issue("TASK6_M_ADAPTER_COUNT_MISMATCH", `${present.length}/37`));
  }

  const routers = [
    "alg2_mm_result_router",
    "alg2_rb_result_router",
    "alg2_brf_result_router",
    "alg2_brr_result_router",
  ];
  for (const router of routers) {
    if (!graph.nodes.has(router)) continue;
    const expectedPairs = rows
      .filter(([source]) => source === router)
      .map(([, guard, adapter]) => [guard, adapter]);
    const actualPairs = (graph.outgoing.get(router) ?? []).map(({ guard, to }) => [
      guard,
      to,
    ]);
    if (JSON.stringify(actualPairs) !== JSON.stringify(expectedPairs)) {
      issues.push(issue("TASK6_M_ROUTER_CONTRACT_MISMATCH", router));
    }
  }
  for (const [, , adapter, adapterGuard, successor] of rows) {
    if (!graph.nodes.has(adapter)) continue;
    const actualPairs = (graph.outgoing.get(adapter) ?? []).map(({ guard, to }) => [
      guard,
      to,
    ]);
    if (JSON.stringify(actualPairs) !== JSON.stringify([[adapterGuard, successor]])) {
      issues.push(issue("TASK6_M_ADAPTER_CONTRACT_MISMATCH", adapter));
    }
  }

  const freezes = [
    ["alg2_m_task6_final_outcome_freeze", "M_OWNED_FROZEN_RUN_OUTCOME", "alg2_m_result_gate"],
    ["alg2_m_task6_memory_receipt_freeze", "AUDIT_MEMORY_RECEIPT", "alg2_m_task6_memory_receipt_audit"],
    ["alg2_m_task6_pending_receipt_freeze", "AUDIT_NONTERMINAL_RECEIPT", "alg2_m_task6_pending_receipt_audit"],
  ];
  for (const [source, guard, target] of freezes) {
    if (!graph.nodes.has(source)) continue;
    const actualPairs = (graph.outgoing.get(source) ?? []).map(({ guard: actualGuard, to }) => [
      actualGuard,
      to,
    ]);
    if (JSON.stringify(actualPairs) !== JSON.stringify([[guard, target]])) {
      issues.push(issue("TASK6_M_FREEZE_CONTRACT_MISMATCH", source));
    }
  }
  return issues;
}

export function validateTask6EffectResults(graph, manifest) {
  const contracts = manifest.task6Oracle?.contracts;
  if (!contracts) return [];
  const rows = contracts.TASK6_EFFECT_RESULT_CONTRACTS;
  const continuationRows = contracts.TASK6_CONTINUATION_EFFECT_RESULT_CONTRACTS;
  if (!Array.isArray(rows) || !Array.isArray(continuationRows)) {
    return [issue("TASK6_EFFECT_RESULT_ORACLE_MISSING", "effect/continuation")];
  }
  const issues = [];
  const present = rows.filter(([effect]) => graph.nodes.has(effect));
  if (present.length !== TASK6_CONTRACT.effectResults) {
    issues.push(
      issue(
        "TASK6_EFFECT_RESULT_COUNT_MISMATCH",
        `${present.length}/${TASK6_CONTRACT.effectResults}`,
      ),
    );
  }
  for (const [effect, resultGuard, result, resultGuards, lookup, lookupGuards] of rows) {
    if (graph.nodes.has(effect)) {
      const actual = (graph.outgoing.get(effect) ?? []).map(({ guard, to }) => [guard, to]);
      if (JSON.stringify(actual) !== JSON.stringify([[resultGuard, result]])) {
        issues.push(issue("TASK6_EFFECT_RESULT_EDGE_MISMATCH", effect));
      }
    }
    if (graph.nodes.has(result)) {
      const actualGuards = (graph.outgoing.get(result) ?? []).map(({ guard }) => guard);
      if (JSON.stringify(actualGuards) !== JSON.stringify(resultGuards)) {
        issues.push(issue("TASK6_EFFECT_RESULT_ALGEBRA_MISMATCH", result));
      }
    }
    if (lookup && graph.nodes.has(lookup)) {
      const actualGuards = (graph.outgoing.get(lookup) ?? []).map(({ guard }) => guard);
      if (JSON.stringify(actualGuards) !== JSON.stringify(lookupGuards)) {
        issues.push(issue("TASK6_EFFECT_LOOKUP_ALGEBRA_MISMATCH", lookup));
      }
    }
  }
  for (const [effect, result] of continuationRows) {
    if (!graph.nodes.has(effect)) continue;
    const actual = (graph.outgoing.get(effect) ?? []).map(({ guard, to }) => [guard, to]);
    if (JSON.stringify(actual) !== JSON.stringify([["RESULT", result]])) {
      issues.push(issue("TASK6_CONTINUATION_EFFECT_RESULT_MISMATCH", effect));
    }
  }
  return issues;
}

export function validateTask6Boundaries(graph, manifest) {
  const contracts = manifest.task6Oracle?.contracts;
  if (!contracts) return [];
  const roots = contracts.TASK6_ROOT_IDS;
  const producerRoots = contracts.TASK6_EXTERNAL_RECOVERY_PRODUCER_ROOT_IDS;
  const sinks = contracts.TASK6_EXACT_SINK_IDS;
  const expectedRootLabels = new Map([
    [manifest.memoryMachine?.entry, manifest.memoryMachine?.input],
    [manifest.rollbackMachine?.entry, manifest.rollbackMachine?.input],
    [manifest.forwardBridge?.entry, manifest.forwardBridge?.input],
    [manifest.reverseBridge?.entry, manifest.reverseBridge?.input],
  ]);
  const issues = [];

  const declaredEntries = manifest.entries.filter((id) => roots.includes(id));
  if (JSON.stringify(declaredEntries) !== JSON.stringify(roots)) {
    issues.push(issue("TASK6_DELIVERY_ENTRY_SET_MISMATCH", declaredEntries.join(",")));
  }
  const presentRoots = roots.filter((id) => graph.nodes.get(id)?.type === "ellipse");
  if (presentRoots.length !== roots.length) {
    issues.push(issue("TASK6_DELIVERY_ROOT_COUNT_MISMATCH", `${presentRoots.length}/4`));
  }
  for (const root of roots) {
    const node = graph.nodes.get(root);
    if (!node) continue;
    if ((graph.incoming.get(root) ?? []).length !== 0) {
      issues.push(issue("TASK6_ROOT_HAS_PHYSICAL_INGRESS", root));
    }
    const expectedLabel = expectedRootLabels.get(root);
    if (node.label.replace(/\s+/g, " ").trim() !== expectedLabel) {
      issues.push(issue("TASK6_ROOT_LABEL_MISMATCH", root));
    }
  }
  for (const root of producerRoots) {
    if (!graph.nodes.has(root)) continue;
    if ((graph.incoming.get(root) ?? []).length !== 0) {
      issues.push(issue("TASK6_EXTERNAL_PRODUCER_HAS_PHYSICAL_INGRESS", root));
    }
  }

  const presentSinks = sinks.filter((id) => graph.nodes.has(id));
  if (presentSinks.length !== TASK6_CONTRACT.sinks) {
    issues.push(issue("TASK6_SINK_COUNT_MISMATCH", `${presentSinks.length}/${TASK6_CONTRACT.sinks}`));
  }
  for (const sink of sinks) {
    if (graph.nodes.has(sink) && (graph.outgoing.get(sink) ?? []).length !== 0) {
      issues.push(issue("TASK6_SINK_HAS_EGRESS", sink));
    }
  }

  const allowedMachineEgress = new Set(
    [
      ...contracts.TASK6_M_ADAPTER_TRIPLES,
      ...contracts.TASK6_M_NONTERMINAL_ADAPTER_CONTRACTS,
    ].map(([from, guard, to]) => `${from}\u0000${guard}\u0000${to}`),
  );
  for (const edge of graph.edges) {
    const fromMachine = task6MachineForNode(edge.from);
    const toMachine = task6MachineForNode(edge.to);
    if (toMachine && fromMachine !== toMachine) {
      issues.push(issue("TASK6_CLOSED_INGRESS_VIOLATION", `${edge.from}->${edge.to}`));
    }
    if (fromMachine && toMachine !== fromMachine) {
      const key = `${edge.from}\u0000${edge.guard}\u0000${edge.to}`;
      if (!allowedMachineEgress.has(key)) {
        issues.push(issue("TASK6_CLOSED_EGRESS_VIOLATION", `${edge.from}->${edge.to}`));
      }
    }
    if (fromMachine && (edge.to.startsWith("alg2_c_") || edge.to === "alg2_m_terminal")) {
      issues.push(issue("TASK6_FORBIDDEN_AUTHORITY_PATH", `${edge.from}->${edge.to}`));
    }
  }
  return issues;
}

export function validateTask6PhysicalGraph(graph, manifest) {
  const rows = task6PhysicalSourceContracts(manifest);
  if (rows.length === 0) return [];
  const issues = [];
  const sourceIds = rows.map(([source]) => source);
  if (sourceIds.length !== TASK6_CONTRACT.ownedSources) {
    issues.push(
      issue(
        "TASK6_SOURCE_ORACLE_COUNT_MISMATCH",
        `${sourceIds.length}/${TASK6_CONTRACT.ownedSources}`,
      ),
    );
  }
  if (new Set(sourceIds).size !== sourceIds.length) {
    issues.push(issue("TASK6_SOURCE_OWNERSHIP_DUPLICATE", "physical source oracle"));
  }

  const sourceSet = new Set(sourceIds);
  const expectedNodeIds = [];
  const expectedNodeSet = new Set();
  for (const [source, pairs] of rows) {
    if (!expectedNodeSet.has(source)) {
      expectedNodeSet.add(source);
      expectedNodeIds.push(source);
    }
    for (const [, target] of pairs) {
      if (!expectedNodeSet.has(target)) {
        expectedNodeSet.add(target);
        expectedNodeIds.push(target);
      }
    }
  }
  const expectedEdgeCount = rows.reduce((count, [, pairs]) => count + pairs.length, 0);
  if (expectedNodeIds.length !== TASK6_CONTRACT.nodes) {
    issues.push(
      issue(
        "TASK6_NODE_ORACLE_COUNT_MISMATCH",
        `${expectedNodeIds.length}/${TASK6_CONTRACT.nodes}`,
      ),
    );
  }
  if (sha256Json(expectedNodeIds) !== TASK6_CONTRACT.logicalNodeOrderSha256) {
    issues.push(
      issue(
        "TASK6_LOGICAL_NODE_ORDER_MISMATCH",
        `${sha256Json(expectedNodeIds)}/${TASK6_CONTRACT.logicalNodeOrderSha256}`,
      ),
    );
  }
  if (expectedEdgeCount !== TASK6_CONTRACT.edges) {
    issues.push(
      issue(
        "TASK6_EDGE_ORACLE_COUNT_MISMATCH",
        `${expectedEdgeCount}/${TASK6_CONTRACT.edges}`,
      ),
    );
  }

  const presentNodes = expectedNodeIds.filter((id) => graph.nodes.has(id));
  if (presentNodes.length !== TASK6_CONTRACT.nodes) {
    issues.push(issue("TASK6_NODE_COUNT_MISMATCH", `${presentNodes.length}/${TASK6_CONTRACT.nodes}`));
  }
  const presentSources = sourceIds.filter((id) => graph.nodes.has(id));
  if (presentSources.length !== TASK6_CONTRACT.ownedSources) {
    issues.push(
      issue(
        "TASK6_OWNED_SOURCE_COUNT_MISMATCH",
        `${presentSources.length}/${TASK6_CONTRACT.ownedSources}`,
      ),
    );
  }
  const actualEdges = graph.edges.filter(({ from }) => sourceSet.has(from));
  if (actualEdges.length !== TASK6_CONTRACT.edges) {
    issues.push(issue("TASK6_EDGE_COUNT_MISMATCH", `${actualEdges.length}/${TASK6_CONTRACT.edges}`));
  }
  if (presentNodes.length === TASK6_CONTRACT.nodes) {
    const sceneNodeOrder = [...graph.nodes.keys()].filter((id) => expectedNodeSet.has(id));
    if (sha256Json(sceneNodeOrder) !== TASK6_CONTRACT.sceneNodeOrderSha256) {
      issues.push(issue("TASK6_SCENE_NODE_ORDER_MISMATCH", "929 raw node IDs"));
    }
  }
  if (actualEdges.length === TASK6_CONTRACT.edges) {
    const edgeOrder = actualEdges.map(({ id, from, guard, to }) => ({ id, from, guard, to }));
    if (sha256Json(edgeOrder) !== TASK6_CONTRACT.edgeOrderSha256) {
      issues.push(issue("TASK6_EDGE_ORDER_MISMATCH", "2478 raw edge instances"));
    }
    if (sha256Json(actualEdges.map(({ id }) => id)) !== TASK6_CONTRACT.edgeIdOrderSha256) {
      issues.push(issue("TASK6_EDGE_ID_ORDER_MISMATCH", "2478 deterministic edge IDs"));
    }
    const loopRows = manifest.task6Oracle.contracts.TASK6_LOOP_CONTRACTS;
    const rawBackedgeIds = actualEdges
      .filter((edge) => loopRows.some(
        ({ from, budgetLabel, to }) =>
          edge.from === from && edge.guard === budgetLabel && edge.to === to,
      ))
      .map(({ id }) => id);
    if (
      rawBackedgeIds.length !== TASK6_CONTRACT.loops ||
      sha256Json(rawBackedgeIds) !== TASK6_CONTRACT.rawBackedgeIdOrderSha256
    ) {
      issues.push(issue("TASK6_RAW_BACKEDGE_ID_ORDER_MISMATCH", `${rawBackedgeIds.length}/175`));
    }
  }

  for (const [source, expectedPairs] of rows) {
    if (!graph.nodes.has(source)) continue;
    const actualPairs = (graph.outgoing.get(source) ?? []).map(({ guard, to }) => [guard, to]);
    if (JSON.stringify(actualPairs) !== JSON.stringify(expectedPairs)) {
      issues.push(issue("TASK6_PHYSICAL_SOURCE_CONTRACT_MISMATCH", source));
    }
  }

  for (const [id] of graph.nodes) {
    if (
      (/^alg2_(mm|rb|brf|brr)_/.test(id) || /^alg2_m_(mm|rb|brf|brr|task6)_/.test(id)) &&
      !expectedNodeSet.has(id)
    ) {
      issues.push(issue("TASK6_UNDECLARED_NODE", id));
    }
  }
  const targetOnly = expectedNodeIds.filter((id) => !sourceSet.has(id));
  if (
    JSON.stringify(targetOnly) !==
    JSON.stringify(manifest.task6Oracle.contracts.TASK6_EXTERNAL_TERMINAL_TARGET_IDS)
  ) {
    issues.push(issue("TASK6_TARGET_ONLY_SET_MISMATCH", targetOnly.join(",")));
  }
  return issues;
}
