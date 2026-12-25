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
import { check, same, type Item, type Report } from '@repo/code-link/check';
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
  assertDesignInFile(doc, contract);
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

/** The same comparison held to the contract as it is agreed now; nothing runs again. */
function checkedAgain(
  doc: WorkspaceDoc,
  contract: Contract,
  { report, sources, live }: ProjectChanges,
): ProjectChanges {
  return {
    report: check(contract, designOf(doc, contract), report.frame, sources),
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

/** Writes what `report` asks of the code, and agrees on everything both now show. */
async function writeDesign(
  doc: WorkspaceDoc,
  link: ProjectLink,
  contract: Contract,
  changes: ProjectChanges,
  plan: SyncPlan,
): Promise<DesignToCodeOutcome> {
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
  const after = written.size
    ? await compareProject(doc, link, contract)
    : changes;
  const next = reagree(contract, after.report, after.sources);
  await saveContract(link, next, changes.sources.get(CONTRACT_PATH));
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
 * holds back only the constant it is about, unless `conflicts` is `refuse`:
 * then one conflict keeps everything from being written.
 *
 * The canvas and the code are compared here, not taken from the comparison on
 * screen: either may have changed since the person read it.
 */
export async function applyDesignToCode(
  doc: WorkspaceDoc,
  link: ProjectLink,
  contract: Contract,
  { conflicts = 'leave' }: { conflicts?: 'leave' | 'refuse' } = {},
): Promise<DesignToCodeOutcome> {
  const changes = await compareProject(doc, link, contract);
  const plan = planDesignToCode(contract, changes.report, changes.sources);
  if (conflicts === 'refuse' && plan.conflicts.length)
    return { plan, contract, changes, stale: [] };
  return writeDesign(doc, link, contract, changes, plan);
}

const keyOf = (x: { node: string; attr: string }) => `${x.node}|${x.attr}`;

/** The conflicts of `decided` that are still the ones the person saw. */
function stillStanding(report: Report, decided: readonly Item[]): Item[] {
  return report.items.filter(
    (now) =>
      now.verdict === 'conflict' &&
      decided.some(
        (seen) =>
          keyOf(seen) === keyOf(now) &&
          same(seen.design, now.design) &&
          same(seen.code, now.code),
      ),
  );
}

export interface KeptDesign extends DesignToCodeOutcome {
  /** the decisions carried out or handed over; the others no longer apply */
  readonly settled: readonly Item[];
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
  decided: readonly Item[],
): Promise<KeptDesign> {
  const changes = await compareProject(doc, link, contract);
  const settled = stillStanding(changes.report, decided);
  const chosen = new Set(settled.map(keyOf));
  const constants = new Set(
    contract.bindings
      .filter((b) => chosen.has(keyOf(b)))
      .map((b) => b.literal.id),
  );
  const evidence = new Set(
    contract.bindings
      .filter((b) => constants.has(b.literal.id))
      .map((b) => keyOf(b)),
  );
  const items = changes.report.items.flatMap((item): Item[] => {
    const key = keyOf(item);
    if (chosen.has(key)) return [{ ...item, verdict: 'design-ahead' }];
    return evidence.has(key) ? [item] : [];
  });
  const plan = planDesignToCode(
    contract,
    { ...changes.report, items, tokens: [], violations: items },
    changes.sources,
  );
  const outcome = await writeDesign(doc, link, contract, changes, {
    ...plan,
    agent: plan.agent.filter((t) => chosen.has(keyOf(t))),
  });
  return { ...outcome, settled };
}

/** Carries the `code-ahead` changes of `report` onto the canvas, as one undo step. */
async function writeCode(
  doc: WorkspaceDoc,
  link: ProjectLink,
  contract: Contract,
  changes: ProjectChanges,
  report: Report,
): Promise<FollowedCode> {
  await runWorkspaceAction(doc, FOLLOW_CODE_LABEL, async () => {
    const current = fromWorkspace(doc);
    const patch = diff(current, designFollowsCode(current, contract, report));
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
  return writeCode(doc, link, contract, changes, changes.report);
}

/** One conflict a person settled for the code; only that layer follows. */
export async function keepCode(
  doc: WorkspaceDoc,
  link: ProjectLink,
  contract: Contract,
  decided: Item,
): Promise<FollowedCode & { readonly settled: readonly Item[] }> {
  const changes = await compareProject(doc, link, contract);
  const settled = stillStanding(changes.report, [decided]);
  if (!settled.length) return { contract, changes, settled };
  const items = settled.map((i): Item => ({ ...i, verdict: 'code-ahead' }));
  const followed = await writeCode(doc, link, contract, changes, {
    ...changes.report,
    items,
    tokens: [],
    violations: items,
  });
  return { ...followed, settled };
}
