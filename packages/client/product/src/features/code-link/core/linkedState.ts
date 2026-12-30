import { notify } from '@repo/ui-kit/feedback/notify';
import type { Contract } from '@repo/code-link/contract';
import type { AgentTask } from '@repo/code-link/sync';
import type { WorkspaceDoc } from '@repo/workspace';
import type { Agreed } from '../application/agree';
import {
  codeInstructions,
  codeWork,
  type CodeWork,
} from '../application/codeInstructions';
import { checkedAgain } from '../application/compareProject';
import { agentTasks, standing, type Decision } from '../application/decisions';
import { variantContract } from '../application/makeLive';
import type { ProjectLink } from '../application/projectLink';
import { readContract } from '../application/savedLink';
import type { CodeLinkState } from './codeLinkStore';

/** The project's own copy of the contract: another session may have moved it on. */
export async function savedContract(link: ProjectLink): Promise<Contract> {
  const contract = await readContract(link);
  if (!contract) throw new Error('Analyze the running project first.');
  return contract;
}

/** What a comparison shows, with the decisions and the work on the code that still follow from it. */
export function linkedState(
  { contract, changes }: Agreed,
  decisions: readonly Decision[],
  planned: readonly AgentTask[] = [],
): Partial<CodeLinkState> {
  return {
    contract,
    changes,
    live: changes.live,
    decisions: standing(changes.report, decisions),
    instructions: codeInstructions(contract, changes),
    agentTasks: agentTasks(contract, changes, decisions, planned),
    notCarried: changes.report.notCarried,
    variantId: null,
    missing: null,
  };
}

/** What the code needs to show the canvas as it is now, not as it was when the list was made. */
export function workNow(
  doc: WorkspaceDoc,
  { contract, changes, decisions, variantId, ...state }: CodeLinkState,
): CodeWork {
  if (!contract || !changes)
    throw new Error('Compare with the running project first.');
  const held = variantId ? variantContract(doc, contract, variantId) : contract;
  return codeWork(
    held,
    checkedAgain(doc, held, changes),
    decisions,
    state.agentTasks,
  );
}

export function notifyOutdated(): void {
  notify(
    'The canvas or the code changed since this comparison, so nothing was written. The list shows how they compare now.',
    { severity: 'warning', durationMs: 10_000 },
  );
}
