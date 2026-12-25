import { applyEdits, type SyncPlan } from '@repo/code-link/sync';
import { verifyPlan, type RefusedEdit } from '@repo/code-link/verify';
import type { Contract } from '@repo/code-link/contract';
import type { WorkspaceDoc } from '@repo/workspace';
import {
  checkedAgain,
  compareProject,
  type ProjectChanges,
} from './compareProject';
import type { ProjectLink } from './projectLink';

export interface WrittenPlan {
  /** what was carried out: the edits seen to work, and the work left for an agent */
  readonly plan: SyncPlan;
  /** the edits a copy showed to do something else; `plan` has them as work for an agent */
  readonly refused: readonly RefusedEdit[];
  /** project files a developer changed since the comparison; not written */
  readonly stale: readonly string[];
  /** the comparison with what was written */
  readonly after: ProjectChanges;
}

/**
 * The one way a plan reaches the project's files: it is tried on a private copy
 * first, and only what works there is written. Rejects, with nothing written,
 * when the copy could not be looked at.
 */
export async function writePlan(
  doc: WorkspaceDoc,
  link: ProjectLink,
  contract: Contract,
  changes: ProjectChanges,
  planned: SyncPlan,
): Promise<WrittenPlan> {
  const { sources, report } = changes;
  const { plan, refused, copy } = await verifyPlan(
    contract,
    planned,
    { sources, frame: report.frame },
    link,
  );
  if (!copy) return { plan, refused, stale: [], after: changes };
  const { stale } = plan.edits.length
    ? await link.writeSources(
        [...applyEdits(sources, plan.edits)].map(([path, text]) => ({
          path,
          text,
          expected: sources.get(path) ?? null,
        })),
      )
    : { stale: [] };
  // the copy runs what the project's files say now, unless one was not written
  const after = stale.length
    ? await compareProject(doc, link, contract)
    : checkedAgain(doc, contract, {
        report: { ...report, frame: copy.frame },
        sources: copy.sources,
        live: { url: copy.url, inst: copy.inst },
      });
  return { plan, refused, stale, after };
}
