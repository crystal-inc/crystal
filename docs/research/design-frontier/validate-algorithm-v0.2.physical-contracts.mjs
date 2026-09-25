export function task6PhysicalSourceContracts(manifest) {
  const contracts = manifest.task6Oracle?.contracts;
  if (!contracts) return [];
  const rows = [
    ...contracts.TASK6_DECISION_CONTRACTS,
    ...contracts.TASK6_CONSUMER_DECISIONS,
    ...contracts.TASK6_EFFECT_FENCE_CONTRACTS,
    ...contracts.TASK6_NONDECISION_OUTDEGREE_CONTRACTS,
    ...contracts.TASK6_PROCESS_EDGE_CONTRACTS,
  ].map(([source, pairs]) => [source, pairs]);
  const adapterRows = [
    ...contracts.TASK6_M_ADAPTER_TRIPLES,
    ...contracts.TASK6_M_NONTERMINAL_ADAPTER_CONTRACTS,
  ];
  for (const router of [
    "alg2_mm_result_router",
    "alg2_rb_result_router",
    "alg2_brf_result_router",
    "alg2_brr_result_router",
  ]) {
    rows.push([
      router,
      adapterRows
        .filter(([source]) => source === router)
        .map(([, guard, adapter]) => [guard, adapter]),
    ]);
  }
  for (const [, , adapter, guard, successor] of adapterRows) {
    rows.push([adapter, [[guard, successor]]]);
  }
  const effectRows = [];
  for (const [effect, guard, result] of contracts.TASK6_EFFECT_RESULT_CONTRACTS) {
    effectRows.push([effect, [[guard, result]]]);
  }
  for (const [effect, result] of contracts.TASK6_CONTINUATION_EFFECT_RESULT_CONTRACTS) {
    effectRows.push([effect, [["RESULT", result]]]);
  }
  for (const [effect, result] of contracts.TASK6_DEAD_LETTER_EFFECT_RESULT_CONTRACTS) {
    effectRows.push([effect, [["RESULT", result]]]);
  }
  for (const [, , effect, result] of contracts.TASK6_HUMAN_WAIT_CHECKPOINT_CONTRACTS) {
    effectRows.push([effect, [["RESULT", result]]]);
  }
  for (const effect of contracts.TASK6_DURABLE_EFFECT_IDS) {
    if (rows.some(([source]) => source === effect)) continue;
    const effectRow = effectRows.find(([source]) => source === effect);
    rows.push(effectRow ?? [effect, []]);
  }
  for (const [dispatch, pairs] of contracts.TASK6_RESTORE_TARGET_CONTRACTS) {
    rows.push([dispatch, pairs]);
  }
  for (const sink of contracts.TASK6_EXACT_SINK_IDS) rows.push([sink, []]);
  return rows;
}

export function task6ExpectedPhysicalGraph(manifest) {
  const rows = task6PhysicalSourceContracts(manifest);
  const nodeIds = [];
  const nodeSet = new Set();
  const edges = [];
  for (const [from, pairs] of rows) {
    if (!nodeSet.has(from)) {
      nodeSet.add(from);
      nodeIds.push(from);
    }
    for (const [guard, to] of pairs) {
      edges.push({ from, guard, to });
      if (!nodeSet.has(to)) {
        nodeSet.add(to);
        nodeIds.push(to);
      }
    }
  }
  return { rows, nodeIds, nodeSet, edges };
}
