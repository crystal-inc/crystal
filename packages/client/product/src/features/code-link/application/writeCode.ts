import {
  applyPatch,
  diff,
  fromWorkspace,
  type CrystalDocument,
} from '@repo/crystal-format';
import type { Contract } from '@repo/code-link/contract';
import { reagree } from '@repo/code-link/sync';
import type { WorkspaceDoc } from '@repo/workspace';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import {
  checkedAgain,
  compareProject,
  type ProjectChanges,
} from './compareProject';
import type { ProjectLink } from './projectLink';
import { saveContract } from './savedLink';

const FOLLOW_CODE_LABEL = 'Follow code changes';

export interface FollowedCode {
  readonly contract: Contract;
  /** what still differs, held to `contract` */
  readonly changes: ProjectChanges;
}

/** Carries what `follow` takes from the code onto the canvas, as one undo step. */
export async function writeCode(
  doc: WorkspaceDoc,
  link: ProjectLink,
  contract: Contract,
  changes: ProjectChanges,
  follow: (design: CrystalDocument) => CrystalDocument,
): Promise<FollowedCode> {
  await runWorkspaceAction(doc, FOLLOW_CODE_LABEL, async () => {
    const current = fromWorkspace(doc);
    const patch = diff(current, follow(current));
    if (patch.length === 0) return;
    const result = await applyPatch(doc, patch, {
      label: FOLLOW_CODE_LABEL,
      authority: { kind: 'user' },
    });
    if (result.rejected.length)
      throw new Error(
        `The code changes could not be placed: ${result.rejected[0]?.reason ?? 'rejected'}`,
      );
  });
  const after = await compareProject(doc, link, contract);
  const next = reagree(contract, after.report, after.sources);
  await saveContract(link, next, changes.sources);
  return { contract: next, changes: checkedAgain(doc, next, after) };
}
