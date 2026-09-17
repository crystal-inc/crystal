import { deepFreezeTask6Oracle, issue } from "./validate-algorithm-v0.2.core.mjs";

export function createTask6MutationOracleReferenceRegistry(namedContractKeys) {
  return deepFreezeTask6Oracle([
    ...namedContractKeys,
    "TASK6_INDEPENDENT_LOOP_ORACLE",
  ]);
}

export function validateTask6OracleReferences(manifest, referenceRegistry) {
  const rows = manifest.task6Oracle?.mutationFamilies;
  if (!Array.isArray(rows)) {
    return [issue("TASK6_MUTATION_CATALOG_MISSING", "task6Oracle.mutationFamilies")];
  }
  const registry = new Set(referenceRegistry);
  const issues = [];
  rows.forEach((row, index) => {
    if (typeof row !== "string") return;
    const references = new Set([
      ...(row.match(/\bTASK6_(?:ORACLE_[A-Z0-9_]+|[A-Z0-9_]+_ORACLE)\b/g) ?? []),
      ...[...row.matchAll(/\[\[oracle:(TASK6_[A-Z0-9_]+)\]\]/g)]
        .map((match) => match[1]),
    ]);
    for (const reference of references) {
      if (!registry.has(reference)) {
        issues.push(
          issue(
            "TASK6_MUTATION_ORACLE_REF_UNDEFINED",
            `${index + 1}:${reference}`,
          ),
        );
      }
    }
  });
  return issues;
}
