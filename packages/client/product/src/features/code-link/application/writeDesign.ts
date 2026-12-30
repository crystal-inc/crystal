import type { Contract } from '@repo/code-link/contract';
import type { SyncPlan } from '@repo/code-link/sync';
import type { WorkspaceDoc } from '@repo/workspace';
import { agree, type Agreed } from './agree';
import type { ProjectChanges } from './compareProject';
import type { ProjectLink } from './projectLink';
import { writePlan, type WrittenPlan } from './writePlan';

export interface DesignToCodeOutcome
  extends Agreed, Omit<WrittenPlan, 'after'> {}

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
  return {
    ...written,
    ...(await agree(doc, link, contract, after, changes.sources)),
  };
}
