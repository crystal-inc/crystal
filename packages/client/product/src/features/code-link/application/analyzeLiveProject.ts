// Explicit live analysis: a code project becomes a page of the open document, every
// attribute of it tied to the literal in the code that decides it.
//
// The project is mapped through the live channel (`mapThroughChannel`), the
// evidence becomes a design (`derive`), and the design joins the document as
// one labelled action — one undo step — on its own page. The design and the
// contract are also written into the project's `.crystal/` folder, next to the
// code they describe. A design that is already there is the project's own and is
// never replaced; a file a developer changed meanwhile is never overwritten.

import {
  applyPatch,
  diff,
  fromWorkspace,
  parse,
  withPageFrom,
} from '@repo/crystal-format';
import { derive, withIdPrefix } from '@repo/code-link/derive';
import { emitCrystal } from '@repo/code-link/emit';
import { buildContract, type Contract } from '@repo/code-link/contract';
import { mapThroughChannel } from '@repo/code-link/link';
import type { Instrumented } from '@repo/code-link/channel';
import type { WorkspaceDoc } from '@repo/workspace';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import { assertWorkspaceCanEdit } from '@/features/editor/core/workspace/workspaceEditAuthority';
import { LINK_VIEWPORT, type ProjectLink } from './projectLink';
import { DESIGN_PATH, keepsOtherDesign, saveLink } from './savedLink';

export const ANALYZE_LIVE_PROJECT_LABEL = 'Analyze running project';

export interface LinkedProject {
  readonly pageId: string;
  readonly contract: Contract;
  /** the running instrumented copy: the live channel of this project */
  readonly url: string;
  readonly inst: Instrumented;
  readonly tier: string | null;
  readonly summary: {
    readonly literals: number;
    readonly bound: number;
    readonly components: readonly string[];
    readonly tokens: number;
    readonly unmapped: number;
    readonly truncated: boolean;
  };
}

/** Ids of a project's design live in their own namespace inside the document. */
export function linkPrefix(projectId: string): string {
  return `code-${projectId.replace(/[^A-Za-z0-9]/g, '').slice(0, 12)}-`;
}

function assertNoOtherDesign(
  sources: ReadonlyMap<string, string>,
  pageId: string,
): void {
  if (keepsOtherDesign(sources, pageId))
    throw new Error(
      `This project already has a design in ${DESIGN_PATH}. Import that file and connect the project to its page, or move the file away to analyze the project again.`,
    );
}

export async function analyzeLiveProject(input: {
  doc: WorkspaceDoc;
  projectId: string;
  name: string;
  link: ProjectLink;
  onStep?: (step: string) => void;
}): Promise<LinkedProject> {
  const { doc, link, onStep } = input;
  // the design is placed at the end: whoever may not edit hears it at once
  assertWorkspaceCanEdit(doc);
  const prefix = linkPrefix(input.projectId);
  const pageId = `${prefix}live`;
  onStep?.('Reading the project');
  const { sources, truncated } = await link.readSources();
  assertNoOtherDesign(sources, pageId);
  const mapped = await mapThroughChannel(sources, link, { onStep });
  onStep?.('Building the design from the code');
  const derived = withIdPrefix(derive(mapped.map, sources), prefix);
  const tokenSet = { id: `${prefix}tokens`, name: `${input.name} (code)` };
  const viewport = { w: LINK_VIEWPORT.width, h: LINK_VIEWPORT.height };
  const text = emitCrystal(derived, {
    title: `${input.name} — live`,
    viewport,
    pageId,
    tokenSet,
  });
  const contract: Contract = {
    ...buildContract(
      derived,
      mapped.map.baseline.boundary,
      viewport,
      tokenSet.id,
    ),
    channelTier: mapped.tier,
    link: { pageId, projectId: input.projectId },
  };
  const parsed = parse(text, { mode: 'strict' });
  if (!parsed.ok)
    throw new Error(
      `The design read from the code is not valid: ${parsed.diagnostics[0]?.message ?? 'unknown'}`,
    );

  // mapping takes a while: a design saved meanwhile is found before anything is placed
  assertNoOtherDesign((await link.readSources()).sources, pageId);
  onStep?.('Placing the design on the canvas');
  await runWorkspaceAction(doc, ANALYZE_LIVE_PROJECT_LABEL, async () => {
    const current = fromWorkspace(doc);
    const patch = diff(
      current,
      withPageFrom(current, parsed.doc, pageId, [tokenSet.id]),
    );
    const result = await applyPatch(doc, patch, {
      label: ANALYZE_LIVE_PROJECT_LABEL,
      authority: { kind: 'user' },
    });
    if (result.rejected.length)
      throw new Error(
        `The design could not be placed: ${result.rejected[0]?.reason ?? 'rejected'}`,
      );
  });

  onStep?.('Saving the contract in the project');
  await saveLink(link, text, contract, sources);
  return {
    pageId,
    contract,
    url: mapped.url,
    inst: mapped.inst,
    tier: mapped.tier,
    summary: {
      literals: mapped.map.literals.length,
      bound: derived.bindings.length,
      components: derived.components.map((c) => c.name),
      tokens: derived.tokens.length,
      unmapped: mapped.unmapped,
      truncated,
    },
  };
}
