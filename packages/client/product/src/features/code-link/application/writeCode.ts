import {
  applyPatch,
  diff,
  fromWorkspace,
  type CrystalDocument,
} from '@repo/crystal-format';
import type { Contract } from '@repo/code-link/contract';
import type { WorkspaceDoc } from '@repo/workspace';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import { agree, type Agreed } from './agree';
import { compareProject, type ProjectChanges } from './compareProject';
import type { ProjectLink } from './projectLink';

const FOLLOW_CODE_LABEL = 'Follow code changes';

/** Carries what `follow` takes from the code onto the canvas, as one undo step. */
export async function writeCode(
  doc: WorkspaceDoc,
  link: ProjectLink,
  contract: Contract,
  changes: ProjectChanges,
  follow: (design: CrystalDocument) => CrystalDocument,
): Promise<Agreed> {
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
  return agree(doc, link, contract, after, changes.sources);
}
