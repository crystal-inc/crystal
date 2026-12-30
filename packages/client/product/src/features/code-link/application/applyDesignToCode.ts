import type { Contract } from '@repo/code-link/contract';
import { planDesignToCode } from '@repo/code-link/sync';
import type { WorkspaceDoc } from '@repo/workspace';
import { compareProject } from './compareProject';
import { keptForDesign, type Decision } from './decisions';
import type { ProjectLink } from './projectLink';
import { writeDesign, type DesignToCodeOutcome } from './writeDesign';

/**
 * Design → code: every design change a constant decides is written into that
 * constant; the rest comes back as agent tasks. A conflict is left as it is and
 * holds back only the constant it is about, unless a person kept the design in it.
 *
 * The canvas and the code are compared here, not taken from the comparison on
 * screen: either may have changed since the person read it.
 */
export async function applyDesignToCode(
  doc: WorkspaceDoc,
  link: ProjectLink,
  contract: Contract,
  decisions: readonly Decision[] = [],
): Promise<DesignToCodeOutcome> {
  const changes = await compareProject(doc, link, contract);
  const plan = planDesignToCode(
    contract,
    keptForDesign(contract, changes.report, decisions),
    changes.sources,
  );
  return writeDesign(doc, link, contract, changes, plan);
}
