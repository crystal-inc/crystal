import { same } from '@repo/code-link/check';
import {
  applyEdits,
  type LiteralEdit,
  type SyncPlan,
} from '@repo/code-link/sync';
import { verifyPlan, type RefusedEdit } from '@repo/code-link/verify';
import type { Contract } from '@repo/code-link/contract';
import type { WorkspaceDoc } from '@repo/workspace';
import {
  assertDesignInFile,
  checkedAgain,
  compareProject,
  type ProjectChanges,
} from './compareProject';
import { keyOf, rowsOf } from './decisions';
import type { ProjectLink } from './projectLink';

export interface WrittenPlan {
  /** what was carried out: the edits that were written, and the work left for an agent */
  readonly plan: SyncPlan;
  /** the edits a copy showed to do something else; `plan` has them as work for an agent */
  readonly refused: readonly RefusedEdit[];
  /** project files a developer changed since the comparison, which kept the edits from being written */
  readonly stale: readonly string[];
  /** the comparison with what was written */
  readonly after: ProjectChanges;
}

/**
 * Stops when the canvas no longer says what `edits` are for. Trying them takes
 * seconds, and the designer may undo the change, pick another value or delete
 * the page in them.
 */
function assertStillWanted(
  doc: WorkspaceDoc,
  contract: Contract,
  changes: ProjectChanges,
  edits: readonly LiteralEdit[],
): void {
  const then = rowsOf(changes.report);
  const now = rowsOf(checkedAgain(doc, contract, changes).report);
  const about = edits.flatMap((e) => [
    ...e.intends.map((i) => keyOf(i)),
    ...(e.token ? [keyOf({ path: e.token })] : []),
  ]);
  if (about.some((key) => !same(now.get(key)?.design, then.get(key)?.design)))
    throw new Error(
      'The canvas changed while its values were being tried in the code, so nothing was written. Try again with the canvas as it is now.',
    );
}

/**
 * The one way a plan reaches the project's files: it is tried on a private copy
 * first, and only what works there is written, in all of its files or in none.
 * Rejects, with nothing written, when the copy could not be looked at or the
 * canvas no longer asks for it. `linked` is the contract of the page that
 * follows the code afterwards, which has to be there too.
 */
export async function writePlan(
  doc: WorkspaceDoc,
  link: ProjectLink,
  contract: Contract,
  changes: ProjectChanges,
  planned: SyncPlan,
  linked: Contract = contract,
): Promise<WrittenPlan> {
  const { sources, report } = changes;
  const { plan, refused, copy } = await verifyPlan(
    contract,
    planned,
    { sources, frame: report.frame },
    link,
  );
  if (!copy) return { plan, refused, stale: [], after: changes };
  const { written, stale } = plan.edits.length
    ? await write(doc, link, contract, changes, plan.edits, linked)
    : { written: [], stale: [] };
  // the copy runs what the project's files say now, unless one was not written
  const after = stale.length
    ? await compareProject(doc, link, contract)
    : checkedAgain(doc, contract, {
        report: { ...report, frame: copy.frame },
        sources: copy.sources,
        live: { url: copy.url, inst: copy.inst },
      });
  const edits = plan.edits.filter((e) => written.includes(e.file));
  return { plan: { ...plan, edits }, refused, stale, after };
}

/** Writes the files of `edits`, unless a developer saved one of them since. */
async function write(
  doc: WorkspaceDoc,
  link: ProjectLink,
  contract: Contract,
  changes: ProjectChanges,
  edits: LiteralEdit[],
  linked: Contract,
): Promise<{ written: readonly string[]; stale: readonly string[] }> {
  const files = [...applyEdits(changes.sources, edits)].map(([path, text]) => ({
    path,
    text,
    expected: changes.sources.get(path) ?? null,
  }));
  // the device holds each file to its own text; the edits were tried together
  const { sources } = await link.readSources();
  const stale = files
    .filter((f) => (sources.get(f.path) ?? null) !== f.expected)
    .map((f) => f.path);
  if (stale.length) return { written: [], stale };
  assertDesignInFile(doc, linked);
  assertStillWanted(doc, contract, changes, edits);
  return link.writeSources(files);
}
