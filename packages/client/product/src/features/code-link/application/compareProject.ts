// What differs between the design on the canvas and the code of a project.
//
// The design side is the LIVE document (what the designer sees now), not the
// project's saved `.crystal/design.crystal`. The code side is a fresh plain
// copy of the project, captured the way it was linked.

import { fromWorkspace } from '@repo/crystal-format';
import type { Instrumented } from '@repo/code-link/channel';
import { check, type Report } from '@repo/code-link/check';
import type { Contract } from '@repo/code-link/contract';
import { instrumentAtTier } from '@repo/code-link/link';
import { pageScript } from '@repo/code-link/web';
import type { WorkspaceDoc } from '@repo/workspace';
import { designClaims } from './designClaims';
import type { ProjectLink } from './projectLink';

export interface ProjectChanges {
  readonly report: Report;
  readonly sources: ReadonlyMap<string, string>;
  /** the file as `report` read it (`WorkspaceDoc.getRevision`) */
  readonly revision: string;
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

export function assertDesignInFile(
  doc: WorkspaceDoc,
  contract: Contract,
): void {
  const pageId = contract.link?.pageId;
  if (pageId) {
    if (!doc.getPage(pageId)) throw new LinkedDesignMissingError();
    return;
  }
  const { nodes } = fromWorkspace(doc);
  if (!Object.keys(contract.nodes).some((id) => nodes.has(id)))
    throw new LinkedDesignMissingError();
}

/** What the canvas says now, against what the program of `sources` shows. */
function held(
  doc: WorkspaceDoc,
  contract: Contract,
  frame: Report['frame'],
  sources: ReadonlyMap<string, string>,
): Pick<ProjectChanges, 'report' | 'revision'> {
  // the page may have been deleted while the program ran
  assertDesignInFile(doc, contract);
  const design = designClaims(fromWorkspace(doc), contract);
  return {
    report: check(contract, design, frame, sources),
    revision: doc.getRevision(),
  };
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
  return { ...held(doc, contract, frame, sources), sources, live };
}

/** The same code held to `contract` and the canvas as they are now; nothing runs again. */
export function checkedAgain(
  doc: WorkspaceDoc,
  contract: Contract,
  { report, sources, live }: Omit<ProjectChanges, 'revision'>,
): ProjectChanges {
  return { ...held(doc, contract, report.frame, sources), sources, live };
}
