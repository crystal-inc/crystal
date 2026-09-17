import {
  deterministicErrorDetail,
  issue,
} from "./validate-algorithm-v0.2.core.mjs";
import {
  validateTask6ActualReachability,
  validateTask6GraphTheory,
  validateTask6SemanticLabels,
} from "./validate-algorithm-v0.2.graph-theory.mjs";
import {
  validateTask6Adapters,
  validateTask6Boundaries,
  validateTask6DerivedCounts,
  validateTask6Dominance,
  validateTask6EffectFences,
  validateTask6EffectResults,
  validateTask6LoopOracle,
  validateTask6PhysicalGraph,
  validateTask6SupportingSourceFamilies,
} from "./validate-algorithm-v0.2.graph-validation.mjs";
import { task6MalformedInputFinding } from "./validate-algorithm-v0.2.manifest-schema.mjs";
import {
  validateTask6DecisionOracle,
  validateTask6MutationCatalog,
  validateTask6MutationOracleReferences,
  validateTask6NamedContractMembers,
  validateTask6NamedMutationInvariants,
  validateTask6NamedOracle,
} from "./validate-algorithm-v0.2.mutation-invariants.mjs";
import { validateTask6SemanticOwnership } from "./validate-algorithm-v0.2.ownership.mjs";
import { validateTask6CompilerRuntimeContracts } from "./validate-algorithm-v0.2.runtime-validation.mjs";
import {
  validateTask6BaselineImmutability,
  validateTask6ScenePrimitives,
} from "./validate-algorithm-v0.2.scene-validation.mjs";

export function validateTask6SubmachinesUnchecked(scene, graph, manifest) {
  return [
    ...["memoryMachine", "rollbackMachine", "forwardBridge", "reverseBridge"]
      .filter((section) => !manifest[section])
      .map((section) => issue("TASK6_MANIFEST_SECTION_MISSING", section)),
    ...validateTask6NamedOracle(manifest),
    ...validateTask6NamedMutationInvariants(manifest),
    ...validateTask6NamedContractMembers(manifest),
    ...validateTask6BaselineImmutability(scene, manifest),
    ...validateTask6MutationCatalog(manifest),
    ...validateTask6MutationOracleReferences(manifest),
    ...validateTask6CompilerRuntimeContracts(manifest),
    ...validateTask6DerivedCounts(manifest),
    ...validateTask6DecisionOracle(graph, manifest),
    ...validateTask6EffectFences(graph, manifest),
    ...validateTask6Dominance(graph, manifest),
    ...validateTask6LoopOracle(graph, manifest),
    ...validateTask6SupportingSourceFamilies(graph, manifest),
    ...validateTask6Adapters(graph, manifest),
    ...validateTask6EffectResults(graph, manifest),
    ...validateTask6Boundaries(graph, manifest),
    ...validateTask6SemanticOwnership(graph),
    ...validateTask6PhysicalGraph(graph, manifest),
    ...validateTask6ActualReachability(graph, manifest),
    ...validateTask6GraphTheory(graph, manifest),
    ...validateTask6SemanticLabels(graph, manifest),
    ...validateTask6ScenePrimitives(scene, graph, manifest),
  ];
}

export function validateTask6Submachines(scene, graph, manifest) {
  const malformed = task6MalformedInputFinding(scene, graph, manifest);
  if (malformed) return [malformed];
  try {
    return validateTask6SubmachinesUnchecked(scene, graph, manifest);
  } catch (error) {
    return [
      issue(
        "TASK6_VALIDATOR_INTERNAL_FAILURE",
        deterministicErrorDetail(error),
      ),
    ];
  }
}
