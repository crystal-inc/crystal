import type { Contract } from '@repo/code-link/contract';
import { reagree, type SyncPlan } from '@repo/code-link/sync';
import type { WorkspaceDoc } from '@repo/workspace';
import { checkedAgain, type ProjectChanges } from './compareProject';
import type { ProjectLink } from './projectLink';
import { saveContract } from './savedLink';
import type { FollowedCode } from './writeCode';
import { writePlan, type WrittenPlan } from './writePlan';

export interface DesignToCodeOutcome
  extends FollowedCode, Omit<WrittenPlan, 'after'> {}

/** Writes what `report` asks of the code, and agrees on everything both now show. */
export async function writeDesign(
  doc: WorkspaceDoc,
  link: ProjectLink,
  contract: Contract,
  changes: ProjectChanges,
  planned: SyncPlan,
): Promise<DesignToCodeOutcome> {
  const { after, ...written } = await writePlan(
    doc,
    link,
    contract,
    changes,
    planned,
  );
  const next = reagree(contract, after.report, after.sources);
  await saveContract(link, next, changes.sources);
  return {
    ...written,
    contract: next,
    changes: checkedAgain(doc, next, after),
  };
}
