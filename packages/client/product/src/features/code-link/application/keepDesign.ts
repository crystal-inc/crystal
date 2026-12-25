import type { Contract } from '@repo/code-link/contract';
import { planDesignToCode } from '@repo/code-link/sync';
import type { WorkspaceDoc } from '@repo/workspace';
import { compareProject } from './compareProject';
import {
  keptForDesign,
  keyOf,
  standing,
  taskKey,
  type Decision,
} from './decisions';
import type { ProjectLink } from './projectLink';
import { writeDesign, type DesignToCodeOutcome } from './writeDesign';

export interface KeptDesign extends DesignToCodeOutcome {
  /** the decisions carried out or handed over; the others no longer apply */
  readonly settled: readonly Decision[];
}

/**
 * Conflicts a person settled for the design, and nothing else. The other
 * attributes the same constants decide stay in the report as evidence: while
 * one of them keeps another value, or is a conflict nobody settled, the
 * constant is not written: the decision comes back as an agent task, or waits
 * when the constant is a token's, which no single layer can change.
 */
export async function keepDesign(
  doc: WorkspaceDoc,
  link: ProjectLink,
  contract: Contract,
  decisions: readonly Decision[],
): Promise<KeptDesign> {
  const changes = await compareProject(doc, link, contract);
  const settled = standing(changes.report, decisions).filter(
    (d) => d.keep === 'design',
  );
  const chosen = new Set(settled.map((d) => keyOf(d.on)));
  const constants = new Set(
    [
      ...contract.bindings.filter((b) => chosen.has(keyOf(b))),
      ...contract.tokens.filter((t) => chosen.has(keyOf(t))),
    ].map((x) => x.literal.id),
  );
  const evidence = new Set(
    contract.bindings
      .filter((b) => constants.has(b.literal.id))
      .map((b) => keyOf(b)),
  );
  const kept = keptForDesign(contract, changes.report, settled);
  const items = kept.items.filter(
    (i) => evidence.has(keyOf(i)) || chosen.has(keyOf(i)),
  );
  const paths = new Set(
    contract.tokens
      .filter((t) => constants.has(t.literal.id))
      .map((t) => t.path),
  );
  const tokens = kept.tokens.filter((t) => paths.has(t.path));
  const plan = planDesignToCode(
    contract,
    { ...kept, items, tokens, violations: items },
    changes.sources,
  );
  // the token of a chosen layer is its work too, unless it waits as a conflict
  const carried = tokens.filter((t) => t.verdict !== 'conflict');
  const about = new Set([...chosen, ...carried.map((t) => keyOf(t))]);
  const outcome = await writeDesign(doc, link, contract, changes, {
    ...plan,
    agent: plan.agent.filter((t) => about.has(taskKey(t))),
  });
  return { ...outcome, settled };
}
