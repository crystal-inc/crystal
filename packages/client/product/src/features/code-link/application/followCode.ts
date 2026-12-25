import type { Contract } from '@repo/code-link/contract';
import { designFollowsCode } from '@repo/code-link/follow';
import type { WorkspaceDoc } from '@repo/workspace';
import { compareProject } from './compareProject';
import { keyOf, rowsOf } from './decisions';
import type { ProjectLink } from './projectLink';
import { writeCode, type FollowedCode } from './writeCode';

export interface FollowedChanges extends FollowedCode {
  /**
   * How many changes of the code no layer of the canvas took: the one they are
   * about was deleted, detached or shows another component. Both sides are
   * agreed on without them, so they are not listed again.
   */
  readonly unplaced: number;
}

/**
 * Code → design: what the code changed lands on the canvas, as one undo step.
 * Compared here for the same reason as in `applyDesignToCode`.
 */
export async function followCode(
  doc: WorkspaceDoc,
  link: ProjectLink,
  contract: Contract,
): Promise<FollowedChanges> {
  const changes = await compareProject(doc, link, contract);
  const followed = await writeCode(doc, link, contract, changes, (design) =>
    designFollowsCode(design, contract, changes.report),
  );
  const now = rowsOf(followed.changes.report);
  const unplaced = changes.report.violations.filter(
    (i) =>
      i.verdict === 'code-ahead' && now.get(keyOf(i))?.design === undefined,
  );
  return { ...followed, unplaced: unplaced.length };
}
