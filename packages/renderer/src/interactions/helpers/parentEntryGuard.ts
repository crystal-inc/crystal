import { countedResolveSceneTarget } from './countedResolveSceneTarget';
import {
  transformBoxesCoincide,
  type TransformBox,
} from '@repo/engine/geometry';
import {
  hasComponent,
  isInertContainer,
  isTextEditable,
  type BaseNode,
} from '@repo/engine/nodes';
import {
  sceneTargetKey,
  type SceneTargetKey,
  type ResolvedSceneTarget,
  type ResolveSceneTargetInput,
  type SceneTarget,
} from '@repo/engine/scene';

/**
 * What an ordinary body press resolves to, once the parent-entry guard has had
 * its say.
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
 * Apply the parent-entry guard to an already-drilled body hit.
 *
 * When a directly hit child's transform box is EXACTLY its parent's — the same
 * size, the same turn, the same place — there is no exposed parent surface left
 * to grab, so one click can no longer mean both "take the parent" and "take the
 * child". The guard gives the first click to the parent and puts the child
 * behind a completed second one.
 *
 * COINCIDENCE, NOT COVERAGE. A child that merely covers most of its parent, or
 * one that is LARGER and swallows it, keeps its ordinary single click: it is
 * the perfectly stacked pair — the full-bleed rectangle in a frame, the single
 * child of a group, a component layer filling its variant — that leaves the
 * parent nothing to be clicked on. Anything short of identical leaves a rim, an
 * overhang or a corner, and those are still the parent's to grab.
 *
 * IT EVALUATES THE HIT IT IS GIVEN AND NOTHING ELSE. There is no scan for a
 * large background sibling: a small foreground child stays one click away even
 * when a full-size sibling sits behind it, because the hit path already decided
 * that the small one is what the pointer is on.
 *
 * Concrete nodes and logical instance layers come through
 * {@link resolveSceneTarget} together, so both reach the same question with the
 * same geometry — a placed box and its size — and neither can drift onto a rule
 * of its own.
 */
export function resolveGuardedBodyTarget(
  hit: SceneTarget,
  read: GuardedBodySceneRead,
  selectedKeys: Pick<ReadonlySet<SceneTargetKey>, 'has'>,
): GuardedBodyTarget {
  const unguarded: GuardedBodyTarget = { target: hit, guardedChild: null };

  // Entry guards apply before entering a child, never after it is selected.
  if (selectedKeys.has(sceneTargetKey(hit))) return unguarded;

  const child = countedResolveSceneTarget({ ...read, target: hit });
  if (child === undefined || child.parentTarget === null) return unguarded;
  if (ownsItsSecondClick(child.node)) return unguarded;

  const parent = countedResolveSceneTarget({ ...read, target: child.parentTarget });
  if (parent === undefined) return unguarded;
  // An INERT container is one that hits pass straight through — a component set
  // is reachable by its name and nothing else. The guard hands a click to the
  // parent, so a parent that can never receive one has nothing to be handed:
  // asking the same question `hitTest` asks keeps the two from disagreeing.
  //
  // It bites for real. A set with a single variant auto-fits it with ZERO
  // padding, so the two boxes coincide exactly and the geometry alone would say
  // "guard" — which would make the one thing that is never clickable the thing
  // a click selects.
  if (isInertContainer(parent.node)) return unguarded;

  if (!transformBoxesCoincide(transformBoxOf(child), transformBoxOf(parent))) {
    return unguarded;
  }

  return { target: child.parentTarget, guardedChild: hit };
}
