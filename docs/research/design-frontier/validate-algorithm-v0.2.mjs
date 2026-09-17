import { runTask6CliIfMain } from "./validate-algorithm-v0.2.cli.mjs";
import { run } from "./validate-algorithm-v0.2.runner.mjs";

export {
  analyzeArrowCrossings,
  analyzeArrowThroughNodes,
  buildGraph,
  readScene,
  validateArrowLabels,
  validateArrowThroughNodes,
  validateAsyncRouter,
  validateBindings,
  validateCandidateEngine,
  validateContextEngine,
  validateDeadEnds,
  validateDecisionCommitEngine,
  validateDecisionGuards,
  validateIds,
  validateJoins,
  validateLoops,
  validateMutuallyExclusiveArrowCrossings,
  validateNoBypassToCommit,
  validateRawSceneElementIds,
  validateReachability,
  validateShapeOverlaps,
  validateUniqueCommitOwner,
} from "./validate-algorithm-v0.2.implementation.mjs";
export {
  TASK6_FAITHFUL_GRAPH_MUTATION_ORACLE,
  TASK6_FAITHFUL_NAMED_MUTATION_ORACLE,
  TASK6_INDEPENDENT_HYDRATION_ORACLE,
  TASK6_INDEPENDENT_LOOP_ORACLE,
  TASK6_MUTATION_SEMANTIC_ORACLE,
} from "./validate-algorithm-v0.2.oracles.generated.mjs";
export {
  TASK6_MUTATION_ORACLE_REFERENCE_REGISTRY,
  validateTask6FaithfulContractMutation,
  validateTask6FaithfulNamedMutation,
  validateTask6MutationOracleReferences,
  validateTask6NamedContractMembers,
  validateTask6NamedMutationInvariants,
  validateTask6ProductionBreakSemantic,
  validateTask6RawManifestJsonMutation,
} from "./validate-algorithm-v0.2.mutation-invariants.mjs";
export { validateTask6IndependentLoopOracle } from "./validate-algorithm-v0.2.graph-validation.mjs";
export {
  task6FaithfulGraphMutationTarget,
  validateTask6FaithfulGraphMutation,
  validateTask6GraphMutation,
} from "./validate-algorithm-v0.2.mutation-witnesses.mjs";
export { auditTask6HydrationTypesWithTypeScript } from "./validate-algorithm-v0.2.compiler-audit.mjs";
export {
  TASK6_FAITHFUL_RUNTIME_FIXTURES,
  validateTask6CompilerMutationWitness,
  validateTask6CompilerRuntimeContracts,
  validateTask6FaithfulRuntimeWitness,
} from "./validate-algorithm-v0.2.runtime-validation.mjs";
export { validateTask6BaselineImmutability } from "./validate-algorithm-v0.2.scene-validation.mjs";
export { task6FullSceneGeometryAudit } from "./validate-algorithm-v0.2.geometry.mjs";
export { validateTask6Submachines } from "./validate-algorithm-v0.2.task6.mjs";
export { validateTask7Contracts } from "./validate-algorithm-v0.2.task7.mjs";
export {
  readTask8ScenarioInventory,
  runTask8ScenarioSuite,
} from "./validate-algorithm-v0.2.task8-scenarios.mjs";
export { run } from "./validate-algorithm-v0.2.runner.mjs";

runTask6CliIfMain(import.meta.url, run);
