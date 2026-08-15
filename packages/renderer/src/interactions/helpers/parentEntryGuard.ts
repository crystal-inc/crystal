import { transformBoxCoverage, type TransformBox } from '@repo/engine/geometry';
import { hasComponent, isTextEditable, type BaseNode } from '@repo/engine/nodes';
import {
  resolveSceneTarget,
  type ResolvedSceneTarget,
  type ResolveSceneTargetInput,
  type SceneTarget,
} from '@repo/engine/scene';
import { PARENT_ENTRY_COVERAGE_THRESHOLD } from '../../config';

/**
 * What an ordinary body press resolves to, once the parent-coverage entry guard
 * has had its say.
 *
 * The two fields are DIFFERENT targets on purpose: a guarded press selects the
 * parent now and owes the child a completed second click, so a caller that
 * stored only one of them could not settle the pair.
 */
export interface GuardedBodyTarget {
  /** What this press selects — the drilled hit, or its parent when guarded. */
  readonly target: SceneTarget;
  /**
   * The direct child a COMPLETED second click enters, or `null` when the hit is
   * not guarded and `target` is already the child a single click takes.
   */
  readonly guardedChild: SceneTarget | null;
}

/**
 * The scene the guard reads — the same one selection and drag resolve against.
 *
 * Derived from `resolveSceneTarget`'s own input rather than restated, so the
 * triple cannot drift away from the function it is handed to.
 */
export type GuardedBodySceneRead = Omit<
  ResolveSceneTargetInput,
  'target' | 'projection'
>;

function transformBoxOf(resolved: ResolvedSceneTarget): TransformBox {
  const { width, height } = resolved.node.components.transform;
  return { worldAffine: resolved.worldAffine, width, height };
}

/**
 * Types whose own click semantics own the second click already. Text spends it
 * entering the editor and a path node spends it entering vertex editing, so
 * handing either a coverage guard would take a gesture away rather than add one.
 */
function ownsItsSecondClick(node: BaseNode): boolean {
  return isTextEditable(node) || hasComponent(node, 'path');
}

/**
 * Apply the parent-coverage entry guard to an already-drilled body hit.
 *
 * When a directly hit child's transform box covers at least
 * {@link PARENT_ENTRY_COVERAGE_THRESHOLD} of its direct parent's, there is
 * effectively no exposed parent surface left to grab, so one click can no
 * longer mean both "take the parent" and "take the child". The guard gives the
 * first click to the parent and puts the child behind a completed second one.
 *
 * IT EVALUATES THE HIT IT IS GIVEN AND NOTHING ELSE. There is no scan for a
 * large background sibling: a small foreground child stays one click away even
 * when a full-size sibling sits behind it, because the hit path already decided
 * that the small one is what the pointer is on.
 *
 * Concrete nodes and logical instance layers come through
 * {@link resolveSceneTarget} together, so both reach the same coverage question
 * with the same geometry — a placed box and its size — and neither can drift
 * onto a rule of its own.
 */
export function resolveGuardedBodyTarget(
  hit: SceneTarget,
  read: GuardedBodySceneRead,
): GuardedBodyTarget {
  const unguarded: GuardedBodyTarget = { target: hit, guardedChild: null };

  const child = resolveSceneTarget({ ...read, target: hit });
  if (child === undefined || child.parentTarget === null) return unguarded;
  if (ownsItsSecondClick(child.node)) return unguarded;

  const parent = resolveSceneTarget({ ...read, target: child.parentTarget });
  if (parent === undefined) return unguarded;

  const coverage = transformBoxCoverage(
    transformBoxOf(child),
    transformBoxOf(parent),
  );
  if (coverage < PARENT_ENTRY_COVERAGE_THRESHOLD) return unguarded;

  return { target: child.parentTarget, guardedChild: hit };
}
