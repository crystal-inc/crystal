// The contract of a linked project, checked and kept: what differs between
// the design on the canvas and the code, and the two ways to settle it.
//
// The design side is the LIVE document (what the designer sees now), not the
// project's saved `.crystal/design.crystal`. The code side is a fresh plain
// copy of the project, captured the way it was linked.

import {
  applyPatch,
  diff,
  fromWorkspace,
  print,
  restrictToPages,
} from '@repo/crystal-format';
import { check, type Report } from '@repo/code-link/check';
import type { Contract } from '@repo/code-link/contract';
import { designState } from '@repo/code-link/design';
import { designFollowsCode } from '@repo/code-link/follow';
import {
  applyEdits,
  planDesignToCode,
  reagree,
  type SyncPlan,
} from '@repo/code-link/sync';
import { pageScript } from '@repo/code-link/web';
import type { Instrumented } from '@repo/code-link/channel';
import { instrumentAtTier } from '@repo/code-link/link';
import type { WorkspaceDoc } from '@repo/workspace';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import { CONTRACT_PATH } from './analyzeLiveProject';
import type { ProjectLink } from './projectLink';

export const FOLLOW_CODE_LABEL = 'Follow code changes';

export interface ProjectChanges {
  readonly report: Report;
  readonly sources: ReadonlyMap<string, string>;
  /** the running copy the comparison was made on: the project's live channel */
  readonly live: { readonly url: string; readonly inst: Instrumented };
}

/**
 * Starts the project's copy from its current sources, on the channel at
 * `tier` (the one it was mapped at), so the copy that is compared is also
 * the one the live tab follows. With no tier the copy is plain.
 */
export async function startLiveCopy(
  link: ProjectLink,
  sources: ReadonlyMap<string, string>,
  tier: string | null | undefined,
): Promise<{ url: string; inst: Instrumented }> {
  const inst = instrumentAtTier(sources, tier);
  return { url: await link.start(inst.files), inst };
}

/** The contract the project keeps, if it was opened in the design before. */
export async function readContract(
  link: ProjectLink,
): Promise<Contract | null> {
  const { sources, truncated } = await link.readSources();
  const text = sources.get(CONTRACT_PATH);
  if (text === undefined) {
    if (truncated)
      throw new Error(
        'The project source list is incomplete. Its existing live contract could not be verified.',
      );
    return null;
  }
  let contract: Contract;
  try {
    contract = JSON.parse(text) as Contract;
  } catch {
    throw new Error('The saved live contract is invalid.');
  }
  if (contract?.version !== 1)
    throw new Error('The saved live contract version is unsupported.');
  return contract;
}

/** What the design on the canvas claims, as the contract reads it. */
function designOf(doc: WorkspaceDoc, contract: Contract) {
  const pageId = contract.link?.pageId;
  const all = fromWorkspace(doc);
  return designState(
    print(pageId ? restrictToPages(all, [pageId]) : all),
    contract,
  );
}

export async function compareProject(
  doc: WorkspaceDoc,
  link: ProjectLink,
  contract: Contract,
): Promise<ProjectChanges> {
  const { sources } = await link.readSources();
  const live = await startLiveCopy(link, sources, contract.channelTier);
  // the channel with no override is the program as it is (checked when it was opened)
  const frame = await link.capture(
    live.url,
    pageScript(live.inst.meta, new Map()),
  );
  return {
    report: check(contract, designOf(doc, contract), frame, sources),
    sources,
    live,
  };
}

async function saveContract(
  link: ProjectLink,
  contract: Contract,
  previous: string | undefined,
): Promise<void> {
  await link.writeSources([
    {
      path: CONTRACT_PATH,
      text: JSON.stringify(contract, null, 2) + '\n',
      expected: previous ?? null,
    },
  ]);
}

export interface DesignToCodeOutcome {
  readonly plan: SyncPlan;
  readonly contract: Contract;
  /** project files a developer changed since the comparison; not written */
  readonly stale: readonly string[];
}

/**
 * Design → code: every design change a constant decides is written into that
 * constant; the rest comes back as agent tasks. The contract then agrees again
 * on everything the code now shows the way the design does.
 */
export async function applyDesignToCode(
  doc: WorkspaceDoc,
  link: ProjectLink,
  contract: Contract,
  changes: ProjectChanges,
): Promise<DesignToCodeOutcome> {
  const plan = planDesignToCode(contract, changes.report, changes.sources);
  if (plan.conflicts.length) return { plan, contract, stale: [] };
  const written = applyEdits(changes.sources, plan.edits);
  const { stale } = written.size
    ? await link.writeSources(
        [...written].map(([path, text]) => ({
          path,
          text,
          expected: changes.sources.get(path) ?? null,
        })),
      )
    : { stale: [] as string[] };
  const after = await compareProject(doc, link, contract);
  const next = reagree(contract, after.report, after.sources);
  await saveContract(link, next, changes.sources.get(CONTRACT_PATH));
  return { plan, contract: next, stale };
}

/** Code → design: what the code changed lands on the canvas, as one undo step. */
export async function followCode(
  doc: WorkspaceDoc,
  link: ProjectLink,
  contract: Contract,
  changes: ProjectChanges,
): Promise<Contract> {
  await runWorkspaceAction(doc, FOLLOW_CODE_LABEL, async () => {
    const current = fromWorkspace(doc);
    const patch = diff(
      current,
      designFollowsCode(current, contract, changes.report),
    );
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
  await saveContract(link, next, changes.sources.get(CONTRACT_PATH));
  return next;
}
