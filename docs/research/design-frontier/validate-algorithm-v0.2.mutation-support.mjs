import { task6ExactJsonEqual } from "./validate-algorithm-v0.2.core.mjs";

export const TASK6_RAW_JSON_MUTATION_211 = Object.freeze({
  before: String.raw`"input": "OutboxCommand<\"RB\",SagaEnvelope<\"RB\",RollbackRequest>>",`,
  after: String.raw`"input": "OutboxCommand<\"RB\",SagaEnvelope<"RB\",RollbackRequest>>",`,
});

export function classifyTask6ExactWitness(candidate, fixtureOracle) {
  if (task6ExactJsonEqual(candidate, fixtureOracle.positive)) return "positive";
  if (task6ExactJsonEqual(candidate, fixtureOracle.attack)) return "attack";
  const expectedKeys = Object.keys(fixtureOracle.positive).sort();
  const actualKeys = candidate && typeof candidate === "object" && !Array.isArray(candidate)
    ? Object.keys(candidate).sort()
    : [];
  return task6ExactJsonEqual(actualKeys, expectedKeys) ? "operator" : "shape";
}

export function classifyTask6RawJsonMutation211(rawManifest, baselineManifest) {
  try {
    JSON.parse(rawManifest);
    return "valid";
  } catch {
    const { before, after } = TASK6_RAW_JSON_MUTATION_211;
    const index = baselineManifest.indexOf(before);
    if (index < 0 || baselineManifest.indexOf(before, index + before.length) >= 0) {
      return "invalid";
    }
    const exactAttack = `${baselineManifest.slice(0, index)}${after}${baselineManifest.slice(index + before.length)}`;
    return rawManifest === exactAttack ? "attack" : "invalid";
  }
}
