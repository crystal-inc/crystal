import type { Contract } from '@repo/code-link/contract';
import type { ProjectLink } from './projectLink';

/** What a project keeps of its link, next to the code: the design, and the contract about it. */
export const DESIGN_PATH = '.crystal/design.crystal';
export const CONTRACT_PATH = '.crystal/contract.json';

/** Whether a file is the link's own, not part of the program. */
export const isOfLink = (path: string): boolean =>
  path === DESIGN_PATH || path === CONTRACT_PATH;

function parseContract(text: string): Contract {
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

/** The contract the project keeps, if it was opened in the design before. */
export async function readContract(
  link: ProjectLink,
): Promise<Contract | null> {
  const { sources, truncated } = await link.readSources();
  const text = sources.get(CONTRACT_PATH);
  if (text !== undefined) return parseContract(text);
  if (truncated)
    throw new Error(
      'The project source list is incomplete. Its existing live contract could not be verified.',
    );
  return null;
}

/** Whether the project keeps a design of its own: one that is not the saved copy of `pageId`. */
export function keepsOtherDesign(
  sources: ReadonlyMap<string, string>,
  pageId: string,
): boolean {
  if (!sources.has(DESIGN_PATH)) return false;
  const contract = sources.get(CONTRACT_PATH);
  return !contract || parseContract(contract).link?.pageId !== pageId;
}

/** Writes one file of the link; false when somebody changed it since it was read. */
async function save(
  link: ProjectLink,
  path: string,
  text: string,
  expected: string | undefined,
): Promise<boolean> {
  const { stale } = await link.writeSources([
    { path, text, expected: expected ?? null },
  ]);
  return stale.length === 0;
}

const contractText = (contract: Contract) =>
  JSON.stringify(contract, null, 2) + '\n';

/** Saves the contract over the one in `read`; false when another session saved one since. */
export function saveContract(
  link: ProjectLink,
  contract: Contract,
  read: ReadonlyMap<string, string>,
): Promise<boolean> {
  return save(
    link,
    CONTRACT_PATH,
    contractText(contract),
    read.get(CONTRACT_PATH),
  );
}

/**
 * Saves a new link over what `read` had: the design, then the contract, so a
 * project never keeps a contract about a design it refused.
 */
export async function saveLink(
  link: ProjectLink,
  design: string,
  contract: Contract,
  read: ReadonlyMap<string, string>,
): Promise<void> {
  for (const [path, text] of [
    [DESIGN_PATH, design],
    [CONTRACT_PATH, contractText(contract)],
  ] as const)
    if (!(await save(link, path, text, read.get(path))))
      throw new Error(
        `${path} changed in the project meanwhile and was left as it is, so the link was not saved. Connect the project to its page to try again.`,
      );
}
