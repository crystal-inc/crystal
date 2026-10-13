import type { OperationResult } from '@repo/workspace/operations';
import {
  IDENTITY_AFFINE,
  invertAffine,
  mapAffineVector,
  type Point,
} from '@repo/engine/geometry';
import { componentFieldTarget, resolveEditDecision } from '@repo/engine/nodes';
import {
  createSetPropertyIntent,
  type EditIntent,
} from '@repo/engine/operations';
import {
  resolveSceneTarget,
  sceneTargetKey,
  type ResolvedSceneTarget,
  type ResolveSceneTargetInput,
  type SceneTarget,
} from '@repo/engine/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { findScenePage } from '@/features/editor/core/engine/scenePage';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { commitEditIntents } from '@/features/editor/core/workspace/semanticEdits';
import type { WorkspaceSceneContext } from '@/features/editor/core/workspace/workspaceSceneContext';

/** An arrow key's direction on the canvas, in screen/world axes. */
export type NudgeDirection = 'left' | 'right' | 'up' | 'down';

/** A plain arrow press nudges; Shift + arrow is the big nudge. */
export type NudgeStep = 'nudge' | 'big-nudge';

/** World units one press moves a layer — Figma's defaults (1 and 10). */
export const NUDGE_DISTANCE: Readonly<Record<NudgeStep, number>> = {
  nudge: 1,
  'big-nudge': 10,
};

export const NUDGE_LABEL = 'Nudge';

const MOVE_X = componentFieldTarget('transform', ['x']);
const MOVE_Y = componentFieldTarget('transform', ['y']);

/** The world-space translation one press of `direction` asks for. */
export function nudgeDelta(direction: NudgeDirection, step: NudgeStep): Point {
  const distance = NUDGE_DISTANCE[step];
  switch (direction) {
    case 'left':
      return { x: -distance, y: 0 };
    case 'right':
      return { x: distance, y: 0 };
    case 'up':
      return { x: 0, y: -distance };
    case 'down':
      return { x: 0, y: distance };
  }
}

export interface NudgeTargetsInput {
  readonly targets: readonly SceneTarget[];
  /** Translation in WORLD units; each layer receives it in its parent's space. */
  readonly delta: Point;
}

type TargetSource = Omit<ResolveSceneTargetInput, 'target'>;

/**
 * Translate layers by a world-space delta as ONE labelled workspace action.
 *
 * The write is the same exact `transform.x` / `transform.y` property intent the
 * properties panel's X and Y fields emit, so it runs through the engine's edit
 * planner — locks, instance ownership and token bindings follow the one policy
 * every other edit path follows. A target whose move decision is disabled is
 * left where it is; the rest still move.
 *
 * The delta is a canvas direction, so it is carried into each layer's PARENT
 * space: under a turned frame a right-arrow press still moves the layer right
 * on screen. A target whose ancestor is also being nudged is skipped — the
 * ancestor already carries it, and moving both would move it twice.
 */
export async function nudgeTargets(
  input: NudgeTargetsInput,
  context?: WorkspaceSceneContext,
): Promise<OperationResult> {
  const doc = context?.doc ?? getCurrentDoc();
  if (!doc) {
    return {
      ok: false,
      error: { code: 'no-doc', message: 'No active workspace document' },
    };
  }
  const graph = context?.graph ?? requireGraph();
  const page = context?.page ?? findScenePage(doc, graph);
  if (!page) {
    return {
      ok: false,
      error: {
        code: 'nudge-failed',
        message: 'Scene does not belong to the current workspace document',
      },
    };
  }
  if (input.delta.x === 0 && input.delta.y === 0) return { ok: true };
  const source: TargetSource = {
    pageId: page.id,
    graph,
    components: doc.componentIndex,
  };

  const resolved = input.targets.flatMap((target) => {
    const entry = resolveSceneTarget({ ...source, target });
    return entry ? [entry] : [];
  });
  const keys = new Set(resolved.map(({ target }) => sceneTargetKey(target)));
  const intents = resolved.flatMap((entry): EditIntent[] => {
    if (hasNudgedAncestor(source, entry, keys)) return [];
    const local = parentLocalDelta(source, entry, input.delta);
    const transform = entry.node.components.transform;
    const writes: EditIntent[] = [];
    if (local.x !== 0) {
      if (!canWrite(MOVE_X, entry)) return [];
      writes.push(
        createSetPropertyIntent(entry.target, MOVE_X, transform.x + local.x),
      );
    }
    if (local.y !== 0) {
      if (!canWrite(MOVE_Y, entry)) return [];
      writes.push(
        createSetPropertyIntent(entry.target, MOVE_Y, transform.y + local.y),
      );
    }
    return writes;
  });
  if (intents.length === 0) return { ok: true };

  try {
    await commitEditIntents(
      NUDGE_LABEL,
      intents,
      graph,
      doc,
      context?.captureSelection,
    );
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      error: {
        code: 'nudge-failed',
        message: e instanceof Error ? e.message : String(e),
        cause: e,
      },
    };
  }
}

function canWrite(
  property: typeof MOVE_X | typeof MOVE_Y,
  { target, node }: ResolvedSceneTarget,
): boolean {
  return resolveEditDecision({ property, targets: [{ target, node }] }).enabled;
}

function hasNudgedAncestor(
  source: TargetSource,
  entry: ResolvedSceneTarget,
  nudged: ReadonlySet<string>,
): boolean {
  let parent = entry.parentTarget;
  while (parent !== null) {
    if (nudged.has(sceneTargetKey(parent))) return true;
    parent =
      resolveSceneTarget({ ...source, target: parent })?.parentTarget ?? null;
  }
  return false;
}

/** Carry a world vector into the target's parent space (its transform's space). */
function parentLocalDelta(
  source: TargetSource,
  entry: ResolvedSceneTarget,
  delta: Point,
): Point {
  const parentWorld =
    entry.parentTarget === null
      ? IDENTITY_AFFINE
      : (resolveSceneTarget({ ...source, target: entry.parentTarget })
          ?.worldAffine ?? IDENTITY_AFFINE);
  let local: Point;
  try {
    local = mapAffineVector(invertAffine(parentWorld), delta);
  } catch {
    // A degenerate parent has no space to carry the press into; the world
    // delta is the only honest reading left.
    local = delta;
  }
  return { x: snapNoise(local.x), y: snapNoise(local.y) };
}

/** Drop the last-ulp residue a matrix inversion leaves on an exact step. */
function snapNoise(value: number): number {
  const rounded = Math.round(value);
  return Math.abs(value - rounded) < 1e-9 ? rounded : value;
}
