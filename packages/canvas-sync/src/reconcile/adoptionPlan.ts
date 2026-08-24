/**
 * What each way of meeting would DO, worked out before anything is written.
 *
 * A first pairing is the one moment sync can destroy work: one of its three
 * modes rebuilds a file from the other, and until this existed the direction was
 * chosen entirely in the plugin while Crystal's panel said nothing and asked
 * nothing. The person reading a pairing code out of Crystal had no way to know
 * their document was about to be rebuilt.
 *
 * So both surfaces are told, in the same words, from the same numbers: which
 * side is authoritative, which is rebuilt, and how much each of them holds. And
 * because a merge cannot be a semantic merge — see {@link SyncAdoption}, there is
 * no identity between two files that have never met — the one consequence a merge
 * genuinely has is measured too: how much arriving content lands on top of
 * content already there.
 *
 * ## Derived from the reconciler, never from a second reading of its rules
 *
 * Every number here comes from running `reconcile` in that mode and counting the
 * operations it produced. That is the whole design: a plan cannot promise
 * something other than what will happen, because the thing that makes the plan is
 * the thing that does the work. A hand-written summary of "adoption removes the
 * losing side's pages" would agree with the reconciler on the day it was written
 * and drift the first time a cut, a page limit or a refusal changed what actually
 * crosses.
 *
 * It costs one extra reconcile pass per mode, at pairing time, once. Nothing on
 * an editing path calls this.
 *
 * ## Pure
 *
 * Plain objects in, plain objects out, exactly like everything else in this
 * folder — so every claim a surface makes about a pairing is a table test over
 * literals.
 */

import type { SyncPropertyBag, SyncPropertyValue } from '../properties';
import { reconcile, type ReconcileInput, type ReconcileResult } from './reconcile';
import {
  SYNC_ADOPTIONS,
  type AdoptionPlan,
  type AdoptionSideOutcome,
  type SyncAdoption,
  type SyncFileState,
  type SyncOperation,
  type SyncPageOperation,
} from './state';

/**
 * How many elements each side holds that its own read could NOT describe.
 *
 * A count rather than a list, and it stops here rather than reaching the
 * reconciler, because that is exactly how much of it is usable. The reconciler
 * works in sync keys and these elements have none — nobody could read them, so
 * there was nothing to key. What a person deciding needs is the size of what
 * they cannot see, and that is a number.
 *
 * Both sides, because both have one. Figma's read drops a `GROUP` and its whole
 * subtree; Crystal's read has its own refusals, which reach `reconcile` as
 * {@link ReconcileInput.unreadable} and are likewise absent from
 * `document.nodes`. A plan that reported only one side's blind spot would be a
 * second asymmetry to discover later.
 *
 * Absent means zero — a caller with nothing to declare should not have to
 * declare it — and zero is the honest default, because a side that reported no
 * refusals genuinely has none.
 */
export interface AdoptionUnreported {
  readonly document?: number;
  readonly client?: number;
}

/** Everything a plan needs, which is everything a pass needs except the mode. */
export interface AdoptionPlanInput extends Omit<ReconcileInput, 'adopt'> {
  /**
   * What each side could not describe. See {@link AdoptionUnreported}.
   *
   * On the PLAN rather than on `SyncFileState`, deliberately. `reconcile` never
   * reads it and never could — it is a count with no keys in it — so putting it
   * in the reconciler's own vocabulary would add a field every pass must ignore
   * and every test fixture must carry. The plan is the thing that speaks to
   * people, and this is a fact only people need.
   */
  readonly unreported?: AdoptionUnreported;
}

/**
 * The order the three modes are offered in.
 *
 * Merge first, because it is the default and the only one that cannot destroy
 * anything, and a list is read from the top. The two rebuilds follow in the order
 * a person thinks about them: the client's file first, since the client is where
 * the pairing was started from.
 */
export const ADOPTION_ORDER: readonly SyncAdoption[] = ['merge', 'client', 'document'];

/** An axis-aligned box in one page's coordinates. */
interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const finiteNumber = (value: SyncPropertyValue | undefined): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

/**
 * The box an element occupies, or `null` when this side did not report one.
 *
 * A missing or non-finite measurement is not an error and not a zero: a text node
 * whose host reports no width, or an element whose read refused its geometry,
 * genuinely has no box here. It is counted as unmeasured rather than guessed.
 */
function boxOf(properties: SyncPropertyBag): Box | null {
  const x = finiteNumber(properties.x);
  const y = finiteNumber(properties.y);
  const width = finiteNumber(properties.width);
  const height = finiteNumber(properties.height);
  if (x === null || y === null || width === null || height === null) return null;
  return { x, y, width, height };
}

/**
 * Do these two boxes share any area at all?
 *
 * Strict on every edge, so two elements laid exactly side by side do not count as
 * overlapping — touching is how a design is built, and reporting it would make
 * the number mean nothing. A zero-width or zero-height box overlaps nothing for
 * the same reason.
 */
function overlaps(left: Box, right: Box): boolean {
  return (
    left.x < right.x + right.width &&
    right.x < left.x + left.width &&
    left.y < right.y + right.height &&
    right.y < left.y + left.height
  );
}

function outcomeFor(
  side: SyncFileState,
  operations: readonly SyncOperation[],
  pageOperations: readonly SyncPageOperation[],
  unreported: number,
): AdoptionSideOutcome {
  const removedPages = pageOperations.filter((operation) => operation.kind === 'delete-page');
  const createdPages = pageOperations.flatMap((operation) =>
    operation.kind === 'create-page' ? [operation] : [],
  );
  const arriving = operations.flatMap((operation) => (operation.kind === 'create' ? [operation] : []));

  // A page that is going takes its content with it, and the reconciler emits no
  // per-element deletion for that content — every host removes a page's nodes
  // with the page, so asking for both would ask a side to delete something that
  // no longer exists. Counting only the explicit deletions would therefore
  // report "0 elements removed" for a rebuild that removes a whole file's worth
  // of work, which is the exact silence this plan exists to end.
  const goingPages = new Set(removedPages.map((operation) => operation.pageKey));
  const removed = new Set([
    ...operations.flatMap((operation) => (operation.kind === 'delete' ? [operation.nodeKey] : [])),
    ...side.nodes.flatMap((node) => (goingPages.has(node.pageKey) ? [node.nodeKey] : [])),
  ]);

  // Top-level elements this side will STILL be holding once the pass has run —
  // what arriving content could land on top of. A page this pass is CREATING
  // holds nothing at all, which is why a merge normally reports no overlap:
  // that falls out of the grouping below rather than being a case here.
  const staying = side.nodes.filter((node) => node.parentKey === null && !removed.has(node.nodeKey));
  const stayingByPage = new Map<string, Box[]>();
  for (const node of staying) {
    const box = boxOf(node.properties);
    if (box === null) continue;
    const boxes = stayingByPage.get(node.pageKey);
    if (boxes === undefined) stayingByPage.set(node.pageKey, [box]);
    else boxes.push(box);
  }

  let overlapping = 0;
  let unmeasured = 0;
  for (const operation of arriving) {
    // Only the ROOTS of arriving content. A child sits in its parent's frame, so
    // its coordinates are not comparable with a top-level element's — and it
    // overlaps its own parent by construction, which would make the number a
    // measure of how deeply the incoming file nests rather than of what collides.
    if (operation.parentKey !== null) continue;
    const box = boxOf(operation.properties);
    if (box === null) {
      unmeasured += 1;
      continue;
    }
    const here = stayingByPage.get(operation.pageKey) ?? [];
    if (here.some((other) => overlaps(box, other))) overlapping += 1;
  }

  return {
    holds: side.nodes.length,
    holdsPages: side.pages.length,
    arriving: arriving.length,
    arrivingPages: createdPages.length,
    arrivingPageNames: createdPages.map((operation) => operation.name),
    removed: removed.size,
    removedPages: removedPages.length,
    overlapping,
    unmeasured,
    unreported,
  };
}

/** Turn one pass's result into what it would do to each side. */
function planFrom(input: AdoptionPlanInput, mode: SyncAdoption, result: ReconcileResult): AdoptionPlan {
  return {
    mode,
    document: outcomeFor(input.document, result.document, result.documentPages, input.unreported?.document ?? 0),
    client: outcomeFor(input.client, result.client, result.clientPages, input.unreported?.client ?? 0),
  };
}

/** What ONE mode would do to both sides. */
export function planAdoption(input: AdoptionPlanInput, mode: SyncAdoption): AdoptionPlan {
  return planFrom(input, mode, reconcile({ ...input, adopt: mode }));
}

/**
 * What EVERY mode would do, in {@link ADOPTION_ORDER}.
 *
 * All three rather than only the one that was asked for, because the surface
 * that asks this is the one offering a person a different answer: "rebuilding
 * this document removes 214 elements — merge instead, which removes none" is a
 * sentence that needs both numbers, and computing the alternative later would
 * compute it against a document that has since moved.
 */
export function planEveryAdoption(input: AdoptionPlanInput): readonly AdoptionPlan[] {
  return ADOPTION_ORDER.map((mode) => planAdoption(input, mode));
}

/**
 * Does this mode take content away from the Crystal document?
 *
 * The question the confirmation gate turns on, and it is deliberately about the
 * CONSEQUENCE rather than about the mode. "Rebuild this document from the other
 * file" removes everything when the document holds a design and removes nothing
 * when the document is empty — which is the common case, the case the whole
 * feature was built for, and one nobody should have to confirm. Asking what the
 * plan actually does gets both answers right from one rule.
 *
 * ELEMENTS, not pages, and that distinction is load-bearing rather than
 * incidental. A rebuild always replaces the losing side's pages, so a document
 * that has never been touched — one empty `Page 1`, which is what every new
 * Crystal document holds — would otherwise be a confirmation prompt on the most
 * ordinary pairing there is, and a prompt that always appears is one nobody
 * reads. What a person LOSES is what was drawn; `removed` counts that,
 * including everything carried away by a page that is going.
 *
 * The page count is still reported beside it, so a surface can say a page is
 * being replaced even when nothing was on it.
 */
export function removesFromDocument(plan: AdoptionPlan): boolean {
  return plan.document.removed > 0;
}

/**
 * The same question about the client's file — and it counts PAGES too.
 *
 * That is the whole of the difference from {@link removesFromDocument}, and it
 * is a difference in the QUESTION rather than a second opinion about the answer.
 *
 * ## Why elements alone was not enough here
 *
 * `removed` counts elements the pairing can talk about, which is elements the
 * client's own read could describe. A `GROUP` has no neutral kind, so figma
 * reports it — and, through `dropSubtree`, everything under it — as dropped
 * rather than as a node. A real page is mostly groups. So an ordinary figma
 * page full of work reports `nodes: []`, `removed` is 0, and a gate asking only
 * about elements concluded there was nothing there to lose. There was: a
 * rebuild removes the page, and a page going takes everything on it, described
 * or not.
 *
 * A page is the thing that CAN be counted exactly. It needs no guess about
 * which elements sit on it and no reading of a dropped list that carries no
 * page. So the gate turns on the fact it knows rather than on the one it does
 * not, and {@link AdoptionSideOutcome.unreported} is reported beside it so a
 * person reads the size of what they cannot see.
 *
 * ## Why the same clause is wrong for the document
 *
 * It would fire on every ordinary pairing. Every new Crystal document holds one
 * empty `Page 1`, a rebuild always replaces the losing side's pages, and a
 * prompt that always appears is one nobody reads — which is stated at length on
 * {@link removesFromDocument} and remains true.
 *
 * That reason does not transfer, because the two gates fire in different
 * situations. This one is only ever consulted through {@link needsClientConsent},
 * which has already established that Crystal is pressing the OPPOSITE of what
 * the client asked for. There is no ordinary pairing behind this clause to make
 * noisy: it costs zero extra prompts and closes the case of a client file whose
 * pages are named but empty, which could otherwise be replaced unasked.
 */
export function removesFromClient(plan: AdoptionPlan): boolean {
  return plan.client.removed > 0 || plan.client.removedPages > 0;
}

/**
 * May this mode be applied on Crystal's word alone, or does the client's own
 * person have to have asked for it?
 *
 * The mirror of {@link removesFromDocument}'s gate, and it exists because the
 * mirror was written and never wired. Crystal's panel offers every mode, so a
 * person here answering "rebuild this document from the other file" with its
 * OPPOSITE would rebuild a file they cannot see, whose owner had asked for the
 * other direction and was never asked about this one. Confirmed only by the side
 * NOT being rebuilt is not confirmed.
 *
 * `requested` is the exemption, and it is the whole of the asymmetry. A client
 * that asked for a mode has already consented to whatever that mode costs its
 * own file — the person choosing it is in that tool, looking at it, and the
 * plugin's own panel says what it removes. So the rule is not "a mode that
 * removes from the client is never applied"; it is "a mode that removes from the
 * client is applied only when the client is the one who asked for it".
 *
 * Stated as ONE predicate rather than as two conditions at the call site,
 * because it has two callers that must not drift: the session, which refuses,
 * and Crystal's panel, which labels the button so that pressing it is not a
 * surprise. A surface deciding this for itself would eventually decide it
 * differently from the gate.
 */
export function needsClientConsent(plan: AdoptionPlan, requested: SyncAdoption): boolean {
  return plan.mode !== requested && removesFromClient(plan);
}

/**
 * The plan for `mode` out of a list that already holds one for every mode.
 *
 * By own-property comparison rather than by index, so a caller cannot read a
 * plan for a mode it did not ask about — and `undefined` for a mode nobody
 * planned, which a caller has to answer for rather than receiving a plan for
 * something else.
 */
export function planFor(plans: readonly AdoptionPlan[], mode: string): AdoptionPlan | undefined {
  if (!Object.hasOwn(SYNC_ADOPTIONS, mode)) return undefined;
  return plans.find((plan) => plan.mode === mode);
}
