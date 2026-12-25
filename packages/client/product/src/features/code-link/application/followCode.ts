import type { Contract } from '@repo/code-link/contract';
import { designFollowsCode } from '@repo/code-link/follow';
import type { WorkspaceDoc } from '@repo/workspace';
import { compareProject } from './compareProject';
import type { ProjectLink } from './projectLink';
import { writeCode, type FollowedCode } from './writeCode';

/**
 * Code → design: what the code changed lands on the canvas, as one undo step.
 * Compared here for the same reason as in `applyDesignToCode`.
 */
export async function followCode(
  doc: WorkspaceDoc,
  link: ProjectLink,
  contract: Contract,
): Promise<FollowedCode> {
  const changes = await compareProject(doc, link, contract);
  return writeCode(doc, link, contract, changes, (design) =>
    designFollowsCode(design, contract, changes.report),
  );
}
