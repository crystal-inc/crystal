import { issue } from "./validate-algorithm-v0.2.core.mjs";

export function task6MachineForNode(id) {
  const match = /^alg2_(mm|rb|brf|brr)_/.exec(id);
  return match?.[1] ?? null;
}

export function validateTask6SemanticOwnership(graph) {
  const issues = [];
  for (const [id, node] of graph.nodes) {
    if (!task6MachineForNode(id)) continue;
    const clauses = node.label
      .split(/[.;\n]+/)
      .map((clause) => clause.replace(/\s+/g, " ").trim());
    const canonicalClaim = clauses.some((clause) =>
      /\bcanonical(?:-design| design)?\s+(?:mutation|write|commit)\b/i.test(clause) &&
      !/\b(?:no|not|never|without|forbid(?:s|den)?|does not|must not|cannot)\b[^.;\n]{0,100}\bcanonical(?:-design| design)?\s+(?:mutation|write|commit)\b/i.test(clause)
    );
    const finalClaim = clauses.some((clause) =>
      (/\b(?:emit|return|own|freeze|produce)s?\s+(?:the\s+)?final\s+RunOutcome\b/i.test(clause) ||
        /\bglobal transaction success\b/i.test(clause)) &&
      !/\b(?:no|not|never|without|forbid(?:s|den)?|does not|must not|cannot)\b[^.;\n]{0,100}(?:final\s+RunOutcome|global transaction success)/i.test(clause)
    );
    if (id.includes("cm100") || canonicalClaim) {
      issues.push(issue("TASK6_CANONICAL_OWNER_VIOLATION", id));
    }
    if (finalClaim) {
      issues.push(issue("TASK6_FINAL_OWNER_VIOLATION", id));
    }
  }
  return issues;
}
