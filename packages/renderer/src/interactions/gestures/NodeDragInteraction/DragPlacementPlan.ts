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
 * It is deliberately mode-agnostic. A Move and a Duplicate differ in WHAT they
 * carry, never in where the carried thing lands, so both produce this same
 * shape and Task 6 adds a mode rather than a second plan.
 */
import type { Point } from '@repo/engine/geometry';
import { nodeSceneTargets, type SceneTarget } from '@repo/engine/scene';
import type {
  DuplicateRootPlacement,
  PreparedSiblingReparent,
} from '@repo/engine/operations';

/** The sibling order a completed auto-layout reorder means to write. */
export interface DragReorderPlacement {
  readonly parentId: string;
  readonly order: readonly string[];
}

export interface DragPlacementPlan {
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
   * for that root. Today every parent here comes from the dwell/drop-target
   * machinery, whose `findDropTargetContainer` is `canAcceptChild`-aware, so
   * the check is already made for the PRIMARY's destination. A root placed
   * under its own unchanged parent needs no check. TODO(task-6): the duplicate
   * forest places roots the drop-target machinery never resolved a parent for,
   * and owes them an explicit `canAcceptChildInGraph` before writing — the
   * engine writes the parent link it is handed and nothing below catches an
   * illegal one.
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
  /** What is selected while this plan is the visible one. */
  readonly selection: readonly SceneTarget[];
}

export interface DragPlacementPlanInput {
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
