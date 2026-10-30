import { countedResolveSceneTarget } from './countedResolveSceneTarget';
import {
  IDENTITY_AFFINE,
  nodeLocalAffine,
  transformBoxesCoincide,
  type TransformBox,
} from '@repo/engine/geometry';
import {
  getInlineEditMode,
  getParentingConfig,
  createsSelectionScope,
  hasComponent,
  isInertContainer,
  type BaseNode,
} from '@repo/engine/nodes';
import {
  sceneTargetKey,
  type SceneTargetKey,
  type ResolvedSceneTarget,
  type ResolveSceneTargetInput,
  type SceneTarget,
  type ClickTarget,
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

/**
 * Canvas pointing uses hierarchy scope once any target is selected. Initial
 * pointing retains the coincident-box guard; marquee keeps its separate rule.
 * Both hover and presses consume this policy so their answers cannot diverge.
 */
export function resolvePointingBodyTarget(
  hit: ClickTarget<SceneTarget>,
  read: GuardedBodySceneRead,
  selectedKeys: Pick<ReadonlySet<SceneTargetKey>, 'has' | 'size'>,
): GuardedBodyTarget {
  const initial =
    selectedKeys.size === 0
      ? resolveGuardedBodyTarget(hit.target, read, selectedKeys)
      : { target: hit.target, guardedChild: null };
  return {
    target: initial.target,
    guardedChild: initial.guardedChild ?? hit.childEntry,
  };
}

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
  return getInlineEditMode(node) !== null;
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
  interaction: 'pointing' | 'marquee' = 'pointing',
): GuardedBodyTarget {
  const unguarded: GuardedBodyTarget = { target: hit, guardedChild: null };

  // Entry guards apply before entering a child, never after it is selected.
  if (selectedKeys.has(sceneTargetKey(hit))) return unguarded;

  if (hit.kind === 'node') {
    const node = read.graph.getNode(hit.nodeId);
    if (!node?.parentId || ownsItsSecondClick(node)) return unguarded;
    const parent = read.graph.getNode(node.parentId);
    if (!parent) return unguarded;
    const parentTarget = { kind: 'node' as const, nodeId: parent.id };
    if (
      interaction === 'pointing' &&
      isInertContainer(parent) &&
      !selectedKeys.has(sceneTargetKey(parentTarget))
    )
      return unguarded;
    // For concrete nodes, world(child) = world(parent) × local(child).
    // Cancel the common ancestor transform before resolving either path. An
    // ordinary noncoincident child is the overwhelmingly common marquee/hover
    // case; instance geometry still takes the canonical resolver below.
    if (
      !hasComponent(node, 'instance') &&
      !hasComponent(parent, 'instance') &&
      !transformBoxesCoincide(
        {
          worldAffine: nodeLocalAffine(node),
          width: node.components.transform.width,
          height: node.components.transform.height,
        },
        {
          worldAffine: IDENTITY_AFFINE,
          width: parent.components.transform.width,
          height: parent.components.transform.height,
        },
      )
    )
      return unguarded;
  }

  const child = countedResolveSceneTarget({ ...read, target: hit });
  if (child === undefined || child.parentTarget === null) return unguarded;
  if (ownsItsSecondClick(child.node)) return unguarded;

  const parent = countedResolveSceneTarget({
    ...read,
    target: child.parentTarget,
  });
  if (parent === undefined) return unguarded;
  // Marquee includes organizational containers in coincident parent entry.
  // Pointing retains its effective scope, where inert containers pass through.
  const parentIsScope =
    interaction === 'marquee'
      ? getParentingConfig(parent.node).createsSelectionScope
      : createsSelectionScope(parent.node);
  if (!parentIsScope) return unguarded;

  if (!transformBoxesCoincide(transformBoxOf(child), transformBoxOf(parent))) {
    return unguarded;
  }

  return { target: child.parentTarget, guardedChild: hit };
}
