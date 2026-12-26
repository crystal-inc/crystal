import { fromWorkspace } from '@repo/crystal-format';
import type { Contract } from '@repo/code-link/contract';
import { designFollowsCode } from '@repo/code-link/follow';
import type { WorkspaceDoc } from '@repo/workspace';
import type { Agreed } from './agree';
import { compareProject } from './compareProject';
import { keyOf, rowsOf } from './decisions';
import { designClaims } from './designClaims';
import type { ProjectLink } from './projectLink';
import { writeCode } from './writeCode';

export interface FollowedChanges extends Agreed {
  /** How many changes of the code the canvas did not take. They stay listed. */
  readonly unplaced: {
    /** their layer was deleted, detached or shows another component */
    readonly gone: number;
    /** their layer states no such value, as the size of one inside a component */
    readonly unstated: number;
  };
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
      i.verdict === 'code-ahead' &&
      // a size the content gives is agreed on by the code alone
      !i.laidOut &&
      now.get(keyOf(i))?.design === undefined,
  );
  const { values } = designClaims(fromWorkspace(doc), contract);
  const gone = unplaced.filter((i) => !values.has(i.node)).length;
  return { ...followed, unplaced: { gone, unstated: unplaced.length - gone } };
}
