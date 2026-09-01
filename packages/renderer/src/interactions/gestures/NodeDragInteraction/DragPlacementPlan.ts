/**
 * WHERE A DRAG PUTS THINGS — one value, computed from one sample, read by both
 * the live preview and the terminal commit.
 *
 * Before this existed the two halves of a drag each derived the answer for
 * themselves: the preview built world overrides in `collectOverrides`, and the
 * release rebuilt the same numbers a second time on its way into the atomic.
 * They agreed because they ran the same lines, which is not the same as being
 * the same answer — a change to one was a silent change to only half the
 * gesture, and the half nobody was looking at was the one that writes.
 *
 * So the plan is a VALUE and it is FROZEN. A sample produces one; the preview
 * publishes it; the terminal freezes the last one and applies exactly that.
 * Nothing downstream may recompute a placement, because there is no input left
 * to recompute it from — the sample is gone by then.
 *
 * The plan is mode-AWARE but not mode-SHAPED. A Move and a Duplicate differ in
 * WHAT they carry, never in where the carried thing lands, so both produce this
 * same value with the same fields; {@link DragPlacementPlan.mode} says which of
 * the two the sample was, and that one field is what the terminal reads for its
 * history label. There is no second plan and no second pipeline.
 */
import type { Point } from '@repo/engine/geometry';
import { nodeSceneTargets, type SceneTarget } from '@repo/engine/scene';
import type {
  DuplicateRootPlacement,
  PreparedSiblingReparent,
} from '@repo/engine/operations';

/**
 * What a drag is doing to the things it carries.
 *
 * The two spellings are the same string the history entry is labeled with, so
 * the label cannot drift from the mode that produced it.
 */
export type DragMode = 'Move' | 'Duplicate';

/** The sibling order a completed auto-layout reorder means to write. */
export interface DragReorderPlacement {
  readonly parentId: string;
  readonly order: readonly string[];
}

export interface DragPlacementPlan {
  /**
   * Which of the two things this sample was doing — and, verbatim, the label
   * its commit lands under. Frozen with the rest of the plan, so an Option
   * release racing the terminal cannot relabel a write already decided.
   */
  readonly mode: DragMode;
  /**
   * The WORLD position every node the gesture displaces ends up at — the
   * primary, the other carried roots, and the siblings an auto-layout reorder
   * pushes aside.
   *
   * World rather than parent-local because the primary's parent is a PREVIEW
   * until the release: the body renders under a claimed parent while the graph
   * still names the committed one, and a world position does not depend on
   * which of the two is true. The preview publishes these verbatim; the commit
   * subtracts the now-committed parent's offset.
   *
   * ITERATION ORDER IS PART OF THE VALUE, because the commit converts these
   * against the graph it is already writing into: a node written earlier moves
   * the parent offset a later one is measured with. Entries run primary → other
   * carried roots → reflowed siblings, which is the order the pre-session code
   * built its overrides in, and it is preserved for that reason alone. It is
   * NOT a hierarchy order — the carried roots follow selection order, with no
   * ancestor sort and no descendant filtering — so selecting a child before its
   * parent and dragging both still converts the child against the parent's
   * pre-write offset. That is pre-existing behaviour, faithfully kept.
   */
  readonly worldTargets: ReadonlyMap<string, Point>;
  /**
   * Where each root this plan PLACES structurally goes, keyed by the id that
   * will be placed — shaped as the engine's `DuplicateRootPlacement` so a
   * prepared duplicate forest can consume it unchanged.
   *
   * PRECONDITION: `parentId` is a destination the gesture has already accepted
   * for that root. Two things establish it, and the terminal re-establishes
   * BOTH before it writes. The PRIMARY's destination comes from the
   * dwell/drop-target machinery, whose `findDropTargetContainer` runs
   * `canAcceptChild` against the element being carried — the SOURCE, even when
   * a copy is what lands, because the copy is not in the graph to be asked
   * about and is the same kind of thing. Every OTHER root lands under the
   * parent the duplicate forest itself measured, which is where that root's own
   * family already sits. The terminal then re-checks every entry here with
   * `canAcceptChildInGraph` against the projected copy, because the engine
   * writes the parent link it is handed and nothing below catches an illegal
   * one.
   *
   * Empty for a plain Move, which writes its roots through {@link worldTargets}
   * and the commit-time world→local conversion.
   */
  readonly rootPlacements: ReadonlyMap<string, DuplicateRootPlacement>;
  /** The primary's final parent — `null` for the page root. */
  readonly primaryParentId: string | null;
  /** The auto-layout sibling order to write, or `null` when none was recorded. */
  readonly reorder: DragReorderPlacement | null;
  /**
   * The displaced siblings' resolved flow positions, PARENT-LOCAL, during an
   * auto-layout reorder. Folded into {@link worldTargets} for publishing and
   * writing; kept separately because it is the one part of the plan the
   * gesture did not carry — the layout pass did.
   */
  readonly siblingReflow: ReadonlyMap<string, Point>;
  /**
   * Sibling absorptions to apply inside the same atomic, prepared against the
   * final merged preview. Only a TERMINAL plan carries them: a preview absorbs
   * nothing, and preparing them per sample would sweep siblings on every
   * pointer move.
   */
  readonly absorptions: readonly PreparedSiblingReparent[];
  /**
   * What is selected while this plan is the visible one — the roots the gesture
   * is CARRYING, which in Duplicate mode are the copies and in Move mode the
   * originals.
   *
   * The plan is the authority for this in both modes. That is only worth having
   * because the session asserts it exactly once per change: a Move drag's
   * selection is already what the plan says, so a pure Move writes nothing at
   * all, and toggling Option writes once each way.
   */
  readonly selection: readonly SceneTarget[];
}

export interface DragPlacementPlanInput {
  readonly mode: DragMode;
  readonly worldTargets: ReadonlyMap<string, Point>;
  readonly rootPlacements: ReadonlyMap<string, DuplicateRootPlacement>;
  readonly primaryParentId: string | null;
  readonly reorder: DragReorderPlacement | null;
  readonly siblingReflow: ReadonlyMap<string, Point>;
  readonly absorptions: readonly PreparedSiblingReparent[];
  /** The roots the gesture carries, primary first. */
  readonly carriedRootIds: readonly string[];
}

/**
 * Freeze one sample's answer.
 *
 * Every collection is copied, so a plan cannot change under the terminal that
 * captured it — the session keeps mutating its own maps for as long as the
 * pointer is down, and a frozen plan holding those maps by reference would be
 * a plan that quietly follows the pointer past the release.
 */
export function buildDragPlacementPlan(
  input: DragPlacementPlanInput,
): DragPlacementPlan {
  return Object.freeze({
    mode: input.mode,
    worldTargets: new Map(input.worldTargets),
    rootPlacements: new Map(input.rootPlacements),
    primaryParentId: input.primaryParentId,
    reorder: input.reorder
      ? Object.freeze({
          parentId: input.reorder.parentId,
          order: [...input.reorder.order],
        })
      : null,
    siblingReflow: new Map(input.siblingReflow),
    absorptions: [...input.absorptions],
    selection: nodeSceneTargets([...input.carriedRootIds]),
  });
}
