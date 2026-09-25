import { issue } from "./validate-algorithm-v0.2.core.mjs";
import { TASK6_CONTRACT } from "./validate-algorithm-v0.2.oracles.generated.mjs";
import {
  task6ExpectedPhysicalGraph,
  task6PhysicalSourceContracts,
} from "./validate-algorithm-v0.2.physical-contracts.mjs";

export function task6PhysicalGraphIsExact(graph, expected) {
  if (
    expected.nodeIds.length !== TASK6_CONTRACT.nodes ||
    expected.edges.length !== TASK6_CONTRACT.edges ||
    expected.nodeIds.some((id) => !graph.nodes.has(id))
  ) return false;
  const sourceSet = new Set(expected.rows.map(([source]) => source));
  if (graph.edges.filter(({ from }) => sourceSet.has(from)).length !== expected.edges.length) {
    return false;
  }
  return expected.rows.every(([source, pairs]) =>
    JSON.stringify((graph.outgoing.get(source) ?? []).map(({ guard, to }) => [guard, to])) ===
      JSON.stringify(pairs));
}

export function task6CyclicStrongComponents(nodeIds, edges) {
  const adjacency = new Map(nodeIds.map((id) => [id, []]));
  for (const { from, to } of edges) {
    if (adjacency.has(from) && adjacency.has(to)) adjacency.get(from).push(to);
  }
  const indexByNode = new Map();
  const lowLinkByNode = new Map();
  const stack = [];
  const onStack = new Set();
  const components = [];
  let nextIndex = 0;

  function visit(node) {
    indexByNode.set(node, nextIndex);
    lowLinkByNode.set(node, nextIndex);
    nextIndex += 1;
    stack.push(node);
    onStack.add(node);

    for (const target of adjacency.get(node) ?? []) {
      if (!indexByNode.has(target)) {
        visit(target);
        lowLinkByNode.set(
          node,
          Math.min(lowLinkByNode.get(node), lowLinkByNode.get(target)),
        );
      } else if (onStack.has(target)) {
        lowLinkByNode.set(
          node,
          Math.min(lowLinkByNode.get(node), indexByNode.get(target)),
        );
      }
    }

    if (lowLinkByNode.get(node) !== indexByNode.get(node)) return;
    const component = [];
    let member;
    do {
      member = stack.pop();
      onStack.delete(member);
      component.push(member);
    } while (member !== node);
    components.push(component);
  }

  for (const node of nodeIds) if (!indexByNode.has(node)) visit(node);
  return components.filter((component) =>
    component.length > 1 ||
    edges.some(({ from, to }) => from === component[0] && to === component[0]));
}

export function task6NumberDistribution(values) {
  const counts = new Map();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts.entries()].sort(([left], [right]) => left - right);
}

export function task6ComponentEdgeDistribution(components, declaredEdges) {
  const componentByNode = new Map();
  components.forEach((component, componentIndex) => {
    for (const node of component) componentByNode.set(node, componentIndex);
  });
  const counts = components.map(() => 0);
  let outside = 0;
  for (const { from, to } of declaredEdges) {
    const fromComponent = componentByNode.get(from);
    if (fromComponent === undefined || fromComponent !== componentByNode.get(to)) {
      outside += 1;
    } else {
      counts[fromComponent] += 1;
    }
  }
  return { distribution: task6NumberDistribution(counts), outside };
}

export function task6RemoveDeclaredEdges(rawEdges, declaredEdges) {
  const pending = declaredEdges.map((edge) => ({ ...edge, removed: false }));
  const remaining = [];
  for (const edge of rawEdges) {
    const declared = pending.find(
      (candidate) =>
        !candidate.removed &&
        candidate.from === edge.from &&
        candidate.guard === edge.guard &&
        candidate.to === edge.to,
    );
    if (declared) declared.removed = true;
    else remaining.push(edge);
  }
  return { remaining, missing: pending.filter(({ removed }) => !removed) };
}

export function task6ReachableSources(nodeIds, edges, roots, ownedSources) {
  const adjacency = new Map(nodeIds.map((id) => [id, []]));
  for (const { from, to } of edges) adjacency.get(from)?.push(to);
  const visited = new Set();
  const queue = [...roots];
  for (let index = 0; index < queue.length; index += 1) {
    const node = queue[index];
    if (visited.has(node)) continue;
    visited.add(node);
    for (const target of adjacency.get(node) ?? []) {
      if (!visited.has(target)) queue.push(target);
    }
  }
  return ownedSources.filter((source) => !visited.has(source));
}

export function task6ValidateSccFamily({
  codePrefix,
  nodeIds,
  edges,
  declaredEdges,
  expectedEdgeCount,
  expectedSizeDistribution,
  expectedBackedgeDistribution,
  expectedOutside,
}) {
  const issues = [];
  if (edges.length !== expectedEdgeCount) {
    issues.push(issue(`${codePrefix}_EDGE_COUNT_MISMATCH`, `${edges.length}/${expectedEdgeCount}`));
  }
  const components = task6CyclicStrongComponents(nodeIds, edges);
  const sizes = task6NumberDistribution(components.map(({ length }) => length));
  if (JSON.stringify(sizes) !== JSON.stringify(expectedSizeDistribution)) {
    issues.push(
      issue(
        `${codePrefix}_SCC_SIZE_DISTRIBUTION_MISMATCH`,
        `${JSON.stringify(sizes)}/${JSON.stringify(expectedSizeDistribution)}`,
      ),
    );
  }
  const ownership = task6ComponentEdgeDistribution(components, declaredEdges);
  if (JSON.stringify(ownership.distribution) !== JSON.stringify(expectedBackedgeDistribution)) {
    issues.push(
      issue(
        `${codePrefix}_BACKEDGE_DISTRIBUTION_MISMATCH`,
        `${JSON.stringify(ownership.distribution)}/${JSON.stringify(expectedBackedgeDistribution)}`,
      ),
    );
  }
  if (ownership.outside !== expectedOutside) {
    issues.push(
      issue(`${codePrefix}_BACKEDGE_OUTSIDE_MISMATCH`, `${ownership.outside}/${expectedOutside}`),
    );
  }
  return issues;
}

export function validateTask6GraphTheory(graph, manifest) {
  const contracts = manifest.task6Oracle?.contracts;
  if (!contracts) return [];
  const rawOracle = contracts.TASK6_SCC_ORACLE;
  const successorOracle = contracts.TASK6_VIRTUAL_SUCCESSOR_SCC_ORACLE;
  const externalOracle = contracts.TASK6_EXTERNAL_RECOVERY_SCC_ORACLE;
  const successorRows = contracts.TASK6_VIRTUAL_SUCCESSOR_GRAPH_CONTRACTS;
  const successorBackedges = contracts.TASK6_VIRTUAL_SUCCESSOR_BACKEDGE_CONTRACTS;
  const externalRows = contracts.TASK6_EXTERNAL_RECOVERY_VIRTUAL_EDGE_CONTRACTS;
  if (
    !rawOracle ||
    !successorOracle ||
    !externalOracle ||
    !Array.isArray(successorRows) ||
    !Array.isArray(successorBackedges) ||
    !Array.isArray(externalRows)
  ) {
    return [issue("TASK6_SCC_ORACLE_MISSING", "raw/successor/external")];
  }

  const issues = [];
  const loops = contracts.TASK6_LOOP_CONTRACTS;
  const loopIds = Array.isArray(loops) ? loops.map(({ id }) => id) : [];
  if (JSON.stringify(rawOracle.graphBackedgeIds) !== JSON.stringify(loopIds)) {
    issues.push(issue("TASK6_SCC_BACKEDGE_ORDER_MISMATCH", "TASK6_LOOP_CONTRACTS"));
  }
  if (
    successorRows.length !== 71 ||
    successorBackedges.length !== 71 ||
    JSON.stringify(successorRows.map(({ id, from, to }) => [id, from, to])) !==
      JSON.stringify(successorBackedges.map(({ id, from, to }) => [id, from, to]))
  ) {
    issues.push(issue("TASK6_SUCCESSOR_VIRTUAL_EDGE_ORACLE_MISMATCH", "71 ordered edges"));
  }
  if (externalRows.length !== 14 || externalRows.some((row) => row.length !== 7 || row.some((value) => !value))) {
    issues.push(issue("TASK6_EXTERNAL_RECOVERY_ORACLE_MISMATCH", "14 complete rows"));
  }

  const expected = task6ExpectedPhysicalGraph(manifest);
  if (!task6PhysicalGraphIsExact(graph, expected)) return issues;

  const sourceIds = expected.rows.map(([source]) => source);
  const roots = [
    ...contracts.TASK6_ROOT_IDS,
    ...contracts.TASK6_EXTERNAL_RECOVERY_PRODUCER_ROOT_IDS,
  ];
  const indegree = new Map(expected.nodeIds.map((id) => [id, 0]));
  for (const { to } of expected.edges) indegree.set(to, indegree.get(to) + 1);
  const zeroIndegree = expected.nodeIds.filter((id) => indegree.get(id) === 0);
  if (
    zeroIndegree.length !== TASK6_CONTRACT.roots ||
    JSON.stringify([...zeroIndegree].sort()) !== JSON.stringify([...roots].sort())
  ) {
    issues.push(issue("TASK6_ROOT_SET_MISMATCH", zeroIndegree.join(",")));
  }
  const unreachable = task6ReachableSources(
    expected.nodeIds,
    expected.edges,
    roots,
    sourceIds,
  );
  if (unreachable.length > 0) {
    issues.push(issue("TASK6_OWNED_SOURCE_UNREACHABLE", unreachable.join(",")));
  }

  const declaredLoopEdges = loops.map(({ from, budgetLabel: guard, to }) => ({ from, guard, to }));
  issues.push(
    ...task6ValidateSccFamily({
      codePrefix: "TASK6_RAW",
      nodeIds: expected.nodeIds,
      edges: expected.edges,
      declaredEdges: declaredLoopEdges,
      expectedEdgeCount: TASK6_CONTRACT.edges,
      expectedSizeDistribution: TASK6_CONTRACT.rawSccSizeDistribution,
      expectedBackedgeDistribution: TASK6_CONTRACT.rawBackedgesPerSccDistribution,
      expectedOutside: TASK6_CONTRACT.rawBackedgesOutsideScc,
    }),
  );
  const reduced = task6RemoveDeclaredEdges(expected.edges, declaredLoopEdges);
  if (reduced.missing.length > 0) {
    issues.push(issue("TASK6_REDUCED_BACKEDGE_MISSING", reduced.missing.map(({ from }) => from).join(",")));
  }
  if (reduced.remaining.length !== TASK6_CONTRACT.reducedEdges) {
    issues.push(
      issue("TASK6_REDUCED_EDGE_COUNT_MISMATCH", `${reduced.remaining.length}/${TASK6_CONTRACT.reducedEdges}`),
    );
  }
  const reducedComponents = task6CyclicStrongComponents(expected.nodeIds, reduced.remaining);
  if (reducedComponents.length !== 0) {
    issues.push(issue("TASK6_REDUCED_GRAPH_CYCLIC", `${reducedComponents.length}/0`));
  }

  const virtualEdges = successorRows.map(({ id, from, to }) => ({ id, from, to, guard: id }));
  issues.push(
    ...task6ValidateSccFamily({
      codePrefix: "TASK6_SUCCESSOR",
      nodeIds: expected.nodeIds,
      edges: [...reduced.remaining, ...virtualEdges],
      declaredEdges: virtualEdges,
      expectedEdgeCount: TASK6_CONTRACT.successorEdges,
      expectedSizeDistribution: TASK6_CONTRACT.successorSccSizeDistribution,
      expectedBackedgeDistribution: TASK6_CONTRACT.successorBackedgesPerSccDistribution,
      expectedOutside: TASK6_CONTRACT.successorBackedgesOutsideScc,
    }),
  );
  if (task6CyclicStrongComponents(expected.nodeIds, reduced.remaining).length !== 0) {
    issues.push(issue("TASK6_SUCCESSOR_REDUCED_GRAPH_CYCLIC", "nonzero"));
  }

  const externalEdges = externalRows.flatMap((row, index) => {
    const [, publicationSource, typedIntentRoot, issuanceComplete, consumerRoot] = row;
    return [
      { id: `task6_external_${index + 1}_publication`, from: publicationSource, guard: "PUBLICATION", to: typedIntentRoot },
      { id: `task6_external_${index + 1}_issuance`, from: issuanceComplete, guard: "ISSUANCE", to: consumerRoot },
    ];
  });
  issues.push(
    ...task6ValidateSccFamily({
      codePrefix: "TASK6_EXTERNAL_RECOVERY",
      nodeIds: expected.nodeIds,
      edges: [...reduced.remaining, ...externalEdges],
      declaredEdges: externalEdges,
      expectedEdgeCount: TASK6_CONTRACT.externalRecoveryEdges,
      expectedSizeDistribution: TASK6_CONTRACT.externalRecoverySccSizeDistribution,
      expectedBackedgeDistribution: TASK6_CONTRACT.externalRecoveryEdgesPerSccDistribution,
      expectedOutside: TASK6_CONTRACT.externalRecoveryEdgesOutsideScc,
    }),
  );
  if (task6CyclicStrongComponents(expected.nodeIds, reduced.remaining).length !== 0) {
    issues.push(issue("TASK6_EXTERNAL_RECOVERY_REDUCED_GRAPH_CYCLIC", "nonzero"));
  }

  const combinedEdges = [...reduced.remaining, ...virtualEdges, ...externalEdges];
  if (combinedEdges.length !== TASK6_CONTRACT.combinedEdges) {
    issues.push(issue("TASK6_COMBINED_EDGE_COUNT_MISMATCH", `${combinedEdges.length}/${TASK6_CONTRACT.combinedEdges}`));
  }
  const combinedSizes = task6NumberDistribution(
    task6CyclicStrongComponents(expected.nodeIds, combinedEdges).map(({ length }) => length),
  );
  if (JSON.stringify(combinedSizes) !== JSON.stringify(TASK6_CONTRACT.combinedSccSizeDistribution)) {
    issues.push(
      issue(
        "TASK6_COMBINED_SCC_SIZE_DISTRIBUTION_MISMATCH",
        `${JSON.stringify(combinedSizes)}/${JSON.stringify(TASK6_CONTRACT.combinedSccSizeDistribution)}`,
      ),
    );
  }
  return issues;
}

export function validateTask6ActualReachability(graph, manifest) {
  const contracts = manifest.task6Oracle?.contracts;
  if (!contracts) return [];
  const expected = task6ExpectedPhysicalGraph(manifest);
  const expectedNodeIds = new Set(expected.nodeIds);
  const actualEdges = graph.edges.filter(
    ({ from, to }) => expectedNodeIds.has(from) && expectedNodeIds.has(to),
  );
  const roots = [
    ...contracts.TASK6_ROOT_IDS,
    ...contracts.TASK6_EXTERNAL_RECOVERY_PRODUCER_ROOT_IDS,
  ];
  const sourceIds = expected.rows.map(([source]) => source);
  const unreachable = task6ReachableSources(
    expected.nodeIds,
    actualEdges,
    roots,
    sourceIds,
  );
  return unreachable.length === 0
    ? []
    : [issue("TASK6_OWNED_SOURCE_UNREACHABLE", unreachable.join(","))];
}

export function validateTask6SemanticLabels(graph, manifest) {
  const contracts = manifest.task6Oracle?.contracts;
  if (!contracts) return [];
  const issues = [];
  const normalized = (id) => (graph.nodes.get(id)?.label ?? "").replace(/\s+/g, " ").trim();

  for (const [fence] of contracts.TASK6_EFFECT_FENCE_CONTRACTS) {
    if (graph.nodes.has(fence) && !/CURRENT-LEASE FENCE/i.test(normalized(fence))) {
      issues.push(issue("TASK6_EFFECT_FENCE_LABEL_MISMATCH", fence));
    }
  }
  for (const effect of contracts.TASK6_DURABLE_EFFECT_IDS) {
    if (!graph.nodes.has(effect)) continue;
    const text = normalized(effect);
    if (!/DURABLE EFFECT/i.test(text) || !/CURRENT-LEASE FENCED IDENTITY/i.test(text)) {
      issues.push(issue("TASK6_DURABLE_EFFECT_LABEL_MISMATCH", effect));
    }
  }

  for (const router of [
    "alg2_mm_result_router",
    "alg2_rb_result_router",
    "alg2_brf_result_router",
    "alg2_brr_result_router",
  ]) {
    if (graph.nodes.has(router) && !/RESULT ROUTER/i.test(normalized(router))) {
      issues.push(issue("TASK6_RESULT_ROUTER_LABEL_MISMATCH", router));
    }
  }
  for (const [, , adapter] of [
    ...contracts.TASK6_M_ADAPTER_TRIPLES,
    ...contracts.TASK6_M_NONTERMINAL_ADAPTER_CONTRACTS,
  ]) {
    if (graph.nodes.has(adapter) && !/M-OWNED ADAPTER/i.test(normalized(adapter))) {
      issues.push(issue("TASK6_M_ADAPTER_LABEL_MISMATCH", adapter));
    }
  }
  const finalFreeze = "alg2_m_task6_final_outcome_freeze";
  if (graph.nodes.has(finalFreeze) && !/SOLE M-OWNED FINAL OUTCOME FREEZE/i.test(normalized(finalFreeze))) {
    issues.push(issue("TASK6_FINAL_FREEZE_LABEL_MISMATCH", finalFreeze));
  }

  const sandbox = "alg2_brf_code_branch";
  if (graph.nodes.has(sandbox)) {
    const expected = "EPHEMERAL CONTENT-ADDRESSED SANDBOX DESIGN ID ↔ IR ID ↔ MAPPING ID ↔ SOURCE SPAN NO REPOSITORY REF/BRANCH/COMMIT/PERMIT/OUTBOX WRITE";
    if (normalized(sandbox) !== expected) {
      issues.push(issue("TASK6_EPHEMERAL_SANDBOX_LABEL_MISMATCH", sandbox));
    }
  }
  return issues;
}
