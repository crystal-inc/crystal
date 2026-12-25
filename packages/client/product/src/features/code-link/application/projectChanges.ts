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
  type CrystalDocument,
} from '@repo/crystal-format';
import { check, type Report } from '@repo/code-link/check';
import type { Contract } from '@repo/code-link/contract';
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
import {
  keptForDesign,
  keyOf,
  standing,
  type Conflict,
  type Decision,
} from './decisions';
import { designClaims } from './designClaims';
import { followDecisions } from './followDecisions';
import type { ProjectLink } from './projectLink';
import { saveContract } from './savedLink';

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

/**
 * The design a contract speaks of is not in this file. Compared anyway, a
 * layer that is not there makes no claim, and all of them would read as agreed.
 */
export class LinkedDesignMissingError extends Error {
  constructor() {
    super(
      'The page this project is linked to is not in this file. Open the file that has it, or connect the project to a page here.',
    );
    this.name = 'LinkedDesignMissingError';
  }
}

function assertDesignInFile(doc: WorkspaceDoc, contract: Contract): void {
  const pageId = contract.link?.pageId;
  if (pageId) {
    if (!doc.getPage(pageId)) throw new LinkedDesignMissingError();
    return;
  }
  const { nodes } = fromWorkspace(doc);
  if (!Object.keys(contract.nodes).some((id) => nodes.has(id)))
    throw new LinkedDesignMissingError();
}

export async function compareProject(
  doc: WorkspaceDoc,
  link: ProjectLink,
  contract: Contract,
): Promise<ProjectChanges> {
  assertDesignInFile(doc, contract);
  const { sources } = await link.readSources();
  const live = await startLiveCopy(link, sources, contract.channelTier);
  // the channel with no override is the program as it is (checked when it was opened)
  const frame = await link.capture(
    live.url,
    pageScript(live.inst.meta, new Map()),
  );
  return {
    report: check(
      contract,
      designClaims(fromWorkspace(doc), contract),
      frame,
      sources,
    ),
    sources,
    live,
  };
}

/** The same code held to `contract` and the canvas as they are now; nothing runs again. */
export function checkedAgain(
  doc: WorkspaceDoc,
  contract: Contract,
  { report, sources, live }: ProjectChanges,
): ProjectChanges {
  return {
    report: check(
      contract,
      designClaims(fromWorkspace(doc), contract),
      report.frame,
      sources,
    ),
    sources,
    live,
  };
}

export interface FollowedCode {
  readonly contract: Contract;
  /** what still differs, held to `contract` */
  readonly changes: ProjectChanges;
}

export interface DesignToCodeOutcome extends FollowedCode {
  readonly plan: SyncPlan;
  /** project files a developer changed since the comparison; not written */
  readonly stale: readonly string[];
}

/** Writes the plan's edits into the sources they were planned against; answers what a developer changed since. */
export async function writeEdits(
  link: ProjectLink,
  { sources }: ProjectChanges,
  { edits }: SyncPlan,
): Promise<readonly string[]> {
  if (!edits.length) return [];
  const { stale } = await link.writeSources(
    [...applyEdits(sources, edits)].map(([path, text]) => ({
      path,
      text,
      expected: sources.get(path) ?? null,
    })),
  );
  return stale;
}

/** Writes what `report` asks of the code, and agrees on everything both now show. */
async function writeDesign(
  doc: WorkspaceDoc,
  link: ProjectLink,
  contract: Contract,
  changes: ProjectChanges,
  plan: SyncPlan,
): Promise<DesignToCodeOutcome> {
  const stale = await writeEdits(link, changes, plan);
  const after = plan.edits.length
    ? await compareProject(doc, link, contract)
    : changes;
  const next = reagree(contract, after.report, after.sources);
  await saveContract(link, next, changes.sources);
  return {
    plan,
    contract: next,
    changes: checkedAgain(doc, next, after),
    stale,
  };
}

/**
 * Design → code: every design change a constant decides is written into that
 * constant; the rest comes back as agent tasks. A conflict is left as it is and
 * holds back only the constant it is about, unless a person kept the design in it.
 *
 * The canvas and the code are compared here, not taken from the comparison on
 * screen: either may have changed since the person read it.
 */
export async function applyDesignToCode(
  doc: WorkspaceDoc,
  link: ProjectLink,
  contract: Contract,
  decisions: readonly Decision[] = [],
): Promise<DesignToCodeOutcome> {
  const changes = await compareProject(doc, link, contract);
  const plan = planDesignToCode(
    contract,
    keptForDesign(contract, changes.report, decisions),
    changes.sources,
  );
  return writeDesign(doc, link, contract, changes, plan);
}

export interface KeptDesign extends DesignToCodeOutcome {
  /** the decisions carried out or handed over; the others no longer apply */
  readonly settled: readonly Decision[];
}

/**
 * Conflicts a person settled for the design, and nothing else. The other
 * attributes the same constants decide stay in the report as evidence: while
 * one of them keeps another value, or is a conflict nobody settled, the
 * constant is not written and the decision comes back as an agent task.
 */
export async function keepDesign(
  doc: WorkspaceDoc,
  link: ProjectLink,
  contract: Contract,
  decisions: readonly Decision[],
): Promise<KeptDesign> {
  const changes = await compareProject(doc, link, contract);
  const settled = standing(changes.report, decisions).filter(
    (d) => d.keep === 'design',
  );
  const chosen = new Set(settled.map((d) => keyOf(d.on)));
  const constants = new Set(
    [
      ...contract.bindings.filter((b) => chosen.has(keyOf(b))),
      ...contract.tokens.filter((t) => chosen.has(keyOf(t))),
    ].map((x) => x.literal.id),
  );
  const evidence = new Set(
    contract.bindings
      .filter((b) => constants.has(b.literal.id))
      .map((b) => keyOf(b)),
  );
  const kept = keptForDesign(contract, changes.report, settled);
  const items = kept.items.filter(
    (i) => evidence.has(keyOf(i)) || chosen.has(keyOf(i)),
  );
  const plan = planDesignToCode(
    contract,
    {
      ...kept,
      items,
      tokens: kept.tokens.filter((t) => chosen.has(keyOf(t))),
      violations: items,
    },
    changes.sources,
  );
  const outcome = await writeDesign(doc, link, contract, changes, {
    ...plan,
    agent: plan.agent.filter((t) => chosen.has(keyOf(t))),
  });
  return { ...outcome, settled };
}

/** Carries what `follow` takes from the code onto the canvas, as one undo step. */
async function writeCode(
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

/**
 * Code → design: what the code changed lands on the canvas, as one undo step.
 * Compared here for the same reason as in `applyDesignToCode`.
 */
export async function followCode(
  doc: WorkspaceDoc,
  link: ProjectLink,
  contract: Contract,
): Promise<FollowedCode> {
  const changes = await compareProject(doc, link, contract);
  return writeCode(doc, link, contract, changes, (design) =>
    designFollowsCode(design, contract, changes.report),
  );
}

export interface KeptCode extends FollowedCode {
  /** the decisions that still applied; the others no longer do */
  readonly settled: readonly Decision[];
  /** those of them that wait: carried out, they would move layers nobody kept the code for */
  readonly held: readonly Conflict[];
}

/** Conflicts a person settled for the code, and nothing else (`followDecisions`). */
export async function keepCode(
  doc: WorkspaceDoc,
  link: ProjectLink,
  contract: Contract,
  decisions: readonly Decision[],
): Promise<KeptCode> {
  const changes = await compareProject(doc, link, contract);
  const settled = standing(changes.report, decisions).filter(
    (d) => d.keep === 'code',
  );
  const follow = (design: CrystalDocument) =>
    followDecisions(design, contract, changes.report, settled);
  const { held } = follow(fromWorkspace(doc));
  // nothing may move yet: the canvas and the code are as they were compared
  if (held.length === settled.length)
    return { contract, changes, settled, held };
  const followed = await writeCode(
    doc,
    link,
    contract,
    changes,
    (design) => follow(design).document,
  );
  return { ...followed, settled, held };
}
