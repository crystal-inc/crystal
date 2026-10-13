/**
 * Where a drag puts things: one frozen value per sample, published by the live
 * preview and applied verbatim by the terminal commit. Move and Duplicate share
 * the same shape; they differ only in what is carried.
 */
import type { Point } from '@repo/engine/geometry';
import type { SceneTarget } from '@repo/engine/scene';
import type {
  DuplicateRootPlacement,
  PreparedSiblingReparent,
} from '@repo/engine/operations';

/** What a drag does to what it carries; also the commit's undo label. */
export type DragMode = 'Move' | 'Duplicate';

/** The sibling order a completed auto-layout reorder means to write. */
export interface DragReorderPlacement {
  readonly parentId: string;
  readonly order: readonly string[];
}

export interface DragPlacementPlan {
  /** The sample's mode and commit label; frozen so a late Option release cannot relabel it. */
  readonly mode: DragMode;
  /**
   * World position of every displaced node (world, since the parent is only a
   * preview until release). ORDER MATTERS: the commit converts each against a
   * graph it is already writing — primary, other roots, then reflowed siblings.
   */
  readonly worldTargets: ReadonlyMap<string, Point>;
  /**
   * Structural placement per placed root id, consumable by a prepared duplicate
   * forest. The terminal re-checks each with `canAcceptChildInGraph` before
   * writing. Empty for a plain Move, which writes through {@link worldTargets}.
   */
  readonly rootPlacements: ReadonlyMap<string, DuplicateRootPlacement>;
  /** The primary's final parent — `null` for the page root. */
  readonly primaryParentId: string | null;
  /** The auto-layout sibling order to write, or `null` when none was recorded. */
  readonly reorder: DragReorderPlacement | null;
  /**
   * Displaced siblings' parent-local flow positions during an auto-layout
   * reorder; already folded into {@link worldTargets}.
   */
  readonly siblingReflow: ReadonlyMap<string, Point>;
  /** Sibling absorptions for the commit's atomic; only a terminal plan carries them. */
  readonly absorptions: readonly PreparedSiblingReparent[];
  /**
   * The carried roots (copies in Duplicate, originals in Move). The session
   * writes the selection only when this changes, so a pure Move writes none.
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
  /** Stable selection for the carried roots, prepared once per gesture mode. */
  readonly selection: readonly SceneTarget[];
}

/**
 * Freeze one sample's answer. The world targets and root placements are fresh
 * maps owned by this sample; only sibling reflow is mutable gesture state and
 * must be copied before the terminal can await the commit.
 */
export function buildDragPlacementPlan(
  input: DragPlacementPlanInput,
): DragPlacementPlan {
  return Object.freeze({
    mode: input.mode,
    worldTargets: input.worldTargets,
    rootPlacements: input.rootPlacements,
    primaryParentId: input.primaryParentId,
    reorder: input.reorder
      ? Object.freeze({
          parentId: input.reorder.parentId,
          order: [...input.reorder.order],
        })
      : null,
    siblingReflow: new Map(input.siblingReflow),
    absorptions: [...input.absorptions],
    selection: input.selection,
  });
}
