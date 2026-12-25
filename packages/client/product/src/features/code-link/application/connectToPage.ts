// Design first: a page of the file is the spec, and a code project connects
// to it. The page is never rewritten. While the running project misses part of
// the page, the result is what it misses and the brief for whoever writes the
// code; once it shows the page, the page — with its own layer ids and token
// names — is bound to the literals that now decide it, and the contract,
// saved in the project, starts agreed.

import { fromWorkspace, print, restrictToPages } from '@repo/crystal-format';
import {
  bindDesign,
  connectBrief,
  matchDesign,
  type Match,
} from '@repo/code-link/connect';
import type { Contract } from '@repo/code-link/contract';
import { derive } from '@repo/code-link/derive';
import { designTree } from '@repo/code-link/designTree';
import type { Instrumented } from '@repo/code-link/channel';
import { instrumentAtTier, mapThroughChannel } from '@repo/code-link/link';
import { pageScript } from '@repo/code-link/web';
import type { WorkspaceDoc } from '@repo/workspace';
import { LINK_VIEWPORT, type ProjectLink } from './projectLink';
import { keepsOtherDesign, saveLink } from './savedLink';

export type ConnectOutcome =
  /** the project keeps a design of its own, and the person did not let this page replace it */
  | { readonly kind: 'declined' }
  | { readonly kind: 'missing'; readonly match: Match; readonly brief: string }
  | {
      readonly kind: 'connected';
      readonly contract: Contract;
      readonly match: Match;
      readonly live: { readonly url: string; readonly inst: Instrumented };
    };

export interface ConnectInput {
  readonly doc: WorkspaceDoc;
  readonly pageId: string;
  readonly projectId: string;
  readonly projectName: string;
  readonly link: ProjectLink;
  readonly onStep?: (step: string) => void;
  /** Asked before the page replaces a design the project already keeps. */
  confirmReplace(): Promise<boolean>;
}

/** The brief an agent of this file gets to make the project show the page. */
function projectBrief(projectName: string, design: string): string {
  return `Work in the code project "${projectName}" of this file (through the code project tool): change its code, nothing in the design.\n\n${design}`;
}

export async function connectToPage(
  input: ConnectInput,
): Promise<ConnectOutcome> {
  const { doc, pageId, link, onStep } = input;
  if (!doc.getPage(pageId))
    throw new Error('The page to connect is not in this file.');
  const text = print(restrictToPages(fromWorkspace(doc), [pageId]));
  const tree = designTree(text);
  if (tree.layers.length === 0)
    throw new Error('The page is empty: there is no design to connect to.');

  const { sources } = await link.readSources();
  onStep?.('Running the project as it is');
  const plain = instrumentAtTier(sources, null);
  const match = matchDesign(
    tree,
    await link.capture(
      await link.start(plain.files),
      pageScript(plain.meta, new Map()),
    ),
  );
  if (match.unmet.length)
    return {
      kind: 'missing',
      match,
      brief: projectBrief(
        input.projectName,
        connectBrief(tree, 'the stack this project already uses', match),
      ),
    };

  if (keepsOtherDesign(sources, pageId) && !(await input.confirmReplace()))
    return { kind: 'declined' };

  const mapped = await mapThroughChannel(sources, link, { onStep });
  const viewport = { w: LINK_VIEWPORT.width, h: LINK_VIEWPORT.height };
  const contract: Contract = {
    ...bindDesign(
      tree,
      derive(mapped.map, sources),
      mapped.map.baseline,
      viewport,
      mapped.tier,
    ),
    link: { pageId, projectId: input.projectId },
  };
  onStep?.('Saving the contract in the project');
  await saveLink(link, text, contract, sources);
  return {
    kind: 'connected',
    contract,
    match,
    live: { url: mapped.url, inst: mapped.inst },
  };
}
