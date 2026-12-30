import type { Contract } from '@repo/code-link/contract';
import { reagree } from '@repo/code-link/sync';
import type { WorkspaceDoc } from '@repo/workspace';
import { checkedAgain, type ProjectChanges } from './compareProject';
import type { ProjectLink } from './projectLink';
import { saveContract } from './savedLink';

export interface Agreed {
  readonly contract: Contract;
  /** what still differs, held to `contract` */
  readonly changes: ProjectChanges;
}

/**
 * Agrees on everything the canvas and the code both show in `after`, and saves
 * that over the contract in `read`, the sources as they were before.
 */
export async function agree(
  doc: WorkspaceDoc,
  link: ProjectLink,
  contract: Contract,
  after: Omit<ProjectChanges, 'revision'>,
  read: ReadonlyMap<string, string>,
): Promise<Agreed> {
  const next = reagree(contract, after.report, after.sources);
  await saveContract(link, next, read);
  return { contract: next, changes: checkedAgain(doc, next, after) };
}
