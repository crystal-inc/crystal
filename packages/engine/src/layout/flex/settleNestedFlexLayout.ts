import type { TransformComponent } from '../../nodes';

type Box = Pick<TransformComponent, 'x' | 'y' | 'width' | 'height'>;

export type FlexBoxChange<K> = (
  id: K,
  parent: K | null,
  before: Box,
  after: Box,
) => boolean;

function sameBox(a: Box, b: Box): boolean {
  return (
    a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height
  );
}

/** Bound unstable geometry by aggregate solver work, independently of tree depth. */
export const FLEX_SOLVES_PER_CONTAINER = 16;

/**
 * Bring a container outside the settlement into it: its parent's solve gave
 * it an allocation its children have not been laid out for yet. It settles
 * from the next pass on, bottom-up before that parent, with its own budget.
 */
export type FlexReach<K> = (id: K, parent: K) => void;

export interface FlexSettlement<K> {
  readonly converged: boolean;
  /** `solve` refused a container; otherwise non-convergence means the
   *  geometry kept moving past the solve budget (a layout cycle). */
  readonly rejected: boolean;
  readonly passes: number;
  readonly unsettled: readonly K[];
}

/**
 * Start bottom-up for Hug. An actual geometry change dirties its container
 * (which can allocate its children) and its parent (which can fit its contents).
 * A Hug child can shrink and receive its original Fill allocation in the same
 * pass. Compare the final box with its starting box before scheduling either.
 */
export function settleNestedFlexLayout<K>(
  bottomUp: readonly K[],
  solve: (id: K, changed: FlexBoxChange<K>, reach: FlexReach<K>) => boolean,
): FlexSettlement<K> {
  const steps = settleNestedFlexLayoutSteps(bottomUp, solve, () => false);
  for (;;) {
    const next = steps.next();
    if (next.done) return next.value;
  }
}

/**
 * `settleNestedFlexLayout`, suspendable before any solve where `pause`
 * answers true: the same solves in the same order, so a suspended settlement
 * ends exactly where an uninterrupted one does.
 */
export function* settleNestedFlexLayoutSteps<K>(
  bottomUp: readonly K[],
  solve: (id: K, changed: FlexBoxChange<K>, reach: FlexReach<K>) => boolean,
  pause: () => boolean,
): Generator<void, FlexSettlement<K>, void> {
  let passes = 0;
  const settlement = (
    converged: boolean,
    unsettled: readonly K[],
    rejected = false,
  ): FlexSettlement<K> => ({ converged, rejected, passes, unsettled });
  if (!bottomUp.length) return settlement(true, []);
  const order = new Map<K, number>();
  for (const key of bottomUp) if (!order.has(key)) order.set(key, order.size);
  let containers = [...order.keys()];
  let pending = containers;
  // Containers reached during the current pass, by the parent that reached them.
  const reached = new Map<K, Set<K>>();
  const reach: FlexReach<K> = (id, parent) => {
    if (order.has(id) || !order.has(parent)) return;
    let children = reached.get(parent);
    if (!children) reached.set(parent, (children = new Set()));
    children.add(id);
  };
  let allocationSweep = false;
  let completedAllocationSweep = false;
  // How many of these passes each container was still moving in.
  const unsettledPasses = new Map<K, number>();
  let carried = 0;
  let remaining = order.size * FLEX_SOLVES_PER_CONTAINER;
  while (pending.length) {
    if (remaining < pending.length) return settlement(false, pending);
    remaining -= pending.length;
    passes++;
    let resizingChildren = false;
    let current: K;
    const writes = new Map<K, { before: Box; after: Box; parent: K | null }>();
    const changed = (
      id: K,
      parent: K | null,
      before: Box,
      after: Box,
    ): boolean => {
      if (sameBox(before, after)) return false;
      if (
        id !== current &&
        order.has(id) &&
        (before.width !== after.width || before.height !== after.height)
      )
        resizingChildren = true;
      const prior = writes.get(id);
      if (prior) prior.after = after;
      else writes.set(id, { before, after, parent });
      return true;
    };
    for (const id of pending) {
      if (pause()) yield;
      current = id;
      if (!solve(id, changed, reach)) return settlement(false, pending, true);
    }
    const next = new Set<K>();
    if (reached.size) {
      // Each reached container goes right before its parent: children first.
      const grown: K[] = [];
      for (const id of containers) {
        for (const child of reached.get(id) ?? []) {
          if (order.has(child)) continue;
          order.set(child, -1);
          grown.push(child);
          next.add(child);
          remaining += FLEX_SOLVES_PER_CONTAINER;
        }
        grown.push(id);
      }
      reached.clear();
      containers = grown;
      containers.forEach((id, index) => order.set(id, index));
    }
    for (const [id, write] of writes) {
      if (sameBox(write.before, write.after)) continue;
      if (order.has(id)) next.add(id);
      if (write.parent !== null && order.has(write.parent))
        next.add(write.parent);
    }
    if (!next.size) break;
    if (resizingChildren && !completedAllocationSweep && !allocationSweep) {
      // Push final allocations down in one sweep. Replaying a bottom-up order
      // would propagate every different authored width one level per round.
      pending = [...containers].reverse();
      allocationSweep = true;
      continue;
    }
    if (allocationSweep) {
      // Check the result in canonical bottom-up order after that propagation.
      completedAllocationSweep = true;
      allocationSweep = false;
    }
    // A shrinking group can share its remaining solves, capped by its
    // current size. When the group grows again, returning containers still
    // have their own unspent passes. The aggregate work cap bounds both.
    let individual = 0;
    for (const id of next) {
      const spent = unsettledPasses.get(id) ?? 0;
      if (spent === 0) carried += FLEX_SOLVES_PER_CONTAINER;
      unsettledPasses.set(id, spent + 1);
      individual += Math.max(0, FLEX_SOLVES_PER_CONTAINER - spent);
    }
    carried = Math.min(carried, next.size * FLEX_SOLVES_PER_CONTAINER);
    if (Math.max(carried, individual) < next.size)
      return settlement(false, [...next]);
    carried = Math.max(0, carried - next.size);
    pending = [...next].sort((a, b) => order.get(a)! - order.get(b)!);
  }
  return settlement(true, []);
}
