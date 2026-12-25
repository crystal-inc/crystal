// Variants: a designer duplicates the linked page and works on the copy;
// "Make live" turns the copy into the code. The copy is held to the contract
// through its own layers (paired with the linked page's by position in the
// tree), its changes are written into the constants that decide them, and the
// linked page then follows the code — so the file keeps both, the contract
// stays on the linked page, and design, variant and code agree.

import { retargetContract, type Contract } from '@repo/code-link/contract';
import { planDesignToCode } from '@repo/code-link/sync';
import type { SceneGraph } from '@repo/engine/scene';
import type { WorkspaceDoc } from '@repo/workspace';
import { compareProject, type ProjectChanges } from './compareProject';
import { followCode } from './followCode';
import { writePlan, type WrittenPlan } from './writePlan';
import type { ProjectLink } from './projectLink';

/**
 * Pairs the layers of a page with a copy of it: same place in the tree, same
 * layer type. Where the copy's structure differs, that branch stops pairing —
 * a new layer in a variant has no constant yet.
 */
export function variantIds(
  from: SceneGraph,
  to: SceneGraph,
): Map<string, string> {
  const pairs = new Map<string, string>();
  const walk = (a: readonly string[], b: readonly string[]) => {
    const free = new Set(b);
    const take = (id: string | undefined) => {
      const n = id === undefined || !free.has(id) ? undefined : to.getNode(id);
      if (n) free.delete(n.id);
      return n;
    };
    a.forEach((id, i) => {
      const na = from.getNode(id);
      if (!na) return;
      // a copy keeps its layers' names; their order among siblings may differ
      const byName = b
        .filter((x) => free.has(x))
        .find(
          (x) =>
            to.getNode(x)?.name === na.name && to.getNode(x)?.type === na.type,
        );
      const nb =
        take(byName) ??
        (to.getNode(b[i] ?? '')?.type === na.type ? take(b[i]) : undefined);
      if (!nb) return;
      pairs.set(id, nb.id);
      walk(from.getChildIds(id), to.getChildIds(nb.id));
    });
  };
  walk(from.getRootIds(), to.getRootIds());
  return pairs;
}

/** Whether a page is a variant of the linked page: most of its layers pair with it. */
export function isVariantOf(
  doc: WorkspaceDoc,
  linkedPageId: string,
  pageId: string,
): boolean {
  if (pageId === linkedPageId) return false;
  const from = doc.getPage(linkedPageId)?.sceneGraph;
  const to = doc.getPage(pageId)?.sceneGraph;
  if (!from || !to || from.getAllNodes().size === 0) return false;
  return variantIds(from, to).size >= from.getAllNodes().size * 0.8;
}

/** The contract held to a variant of its page, through the variant's own layers. */
export function variantContract(
  doc: WorkspaceDoc,
  contract: Contract,
  variantPageId: string,
): Contract {
  const linkedPageId = contract.link?.pageId;
  const from = linkedPageId ? doc.getPage(linkedPageId)?.sceneGraph : undefined;
  const to = doc.getPage(variantPageId)?.sceneGraph;
  if (!linkedPageId || !from || !to)
    throw new Error('The linked page or the variant is not in this file.');
  const pairs = variantIds(from, to);
  return {
    ...retargetContract(contract, (id) => pairs.get(id)),
    link: { ...contract.link!, pageId: variantPageId },
  };
}

export interface MakeLiveOutcome extends Omit<WrittenPlan, 'after'> {
  /** the contract, still on the linked page, now agreed with the code the variant made */
  readonly contract: Contract;
  /** the linked page against that code; null when a conflict kept it from being written */
  readonly changes: ProjectChanges | null;
}

export async function makeLive(
  doc: WorkspaceDoc,
  link: ProjectLink,
  contract: Contract,
  variantPageId: string,
): Promise<MakeLiveOutcome> {
  const onVariant = variantContract(doc, contract, variantPageId);
  /** The variant is held to the code like a linked page; without it, that is not what is missing. */
  const whileThere = <T>(work: Promise<T>): Promise<T> =>
    work.catch((error: unknown) => {
      throw doc.getPage(variantPageId)
        ? error
        : new Error('The page was deleted while it was being made live.');
    });

  // the variant → the code, or nothing at all while both changed the same value
  const compared = await whileThere(compareProject(doc, link, onVariant));
  const plan = planDesignToCode(onVariant, compared.report, compared.sources);
  if (plan.conflicts.length)
    return { plan, refused: [], contract, changes: null, stale: [] };
  const { after: _after, ...written } = await whileThere(
    writePlan(doc, link, onVariant, compared, plan, contract),
  );
  // The linked page follows the code, and only then is the contract saved, still
  // about that page. Stopped before that, the project keeps the contract it had
  // and the code reads as ahead of the page, which following the code settles.
  const followed = await followCode(doc, link, contract);
  return { ...followed, ...written };
}
