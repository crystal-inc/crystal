/**
 * fast-check arbitraries + deterministic op reducer for SceneGraph invariant
 * tests. Kept underscore-prefixed so Vitest doesn't pick it up as a test file
 * (see `vitest.config.ts` — the `__tests__` glob matches only `.test.ts`).
 *
 * The "ops" encode user-level scene mutations — addRect, addFrame, removeNode,
 * moveNode, reorderChildren. `applyOps` runs them against a fresh graph, but
 * skips ops whose preconditions are not met (e.g. moveNode referring to an id
 * that was already deleted by an earlier op in the same sequence). This keeps
 * the fast-check shrinker useful: failing sequences shrink towards minimal
 * counterexamples instead of getting stuck on "invalid op" noise.
 */
import fc from 'fast-check';
import * as Y from 'yjs';
import type { BaseNode } from '@repo/engine/nodes';
import { SceneGraph } from '../../../src/scene/SceneGraph';

export const TEST_ORIGIN = Symbol('invariant-test-origin');

export function freshGraph(): { ydoc: Y.Doc; graph: SceneGraph } {
  const ydoc = new Y.Doc();
  const yNodes = ydoc.getMap<Y.Map<unknown>>('nodes');
  const graph = new SceneGraph(ydoc, yNodes, TEST_ORIGIN);
  return { ydoc, graph };
}

export function makeRect(id: string, parentId: string | null = null): BaseNode {
  return {
    id,
    type: 'rect',
    name: `Rect-${id}`,
    parentId,
    components: {
      transform: { x: 0, y: 0, width: 100, height: 50, rotation: 0 },
      appearance: {
        opacity: 1,
        visible: true,
        locked: false,
        blendMode: 'normal',
      },
    },
  };
}

export function makeFrame(
  id: string,
  parentId: string | null = null,
): BaseNode {
  return {
    id,
    type: 'frame',
    name: `Frame-${id}`,
    parentId,
    components: {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
      appearance: {
        opacity: 1,
        visible: true,
        locked: false,
        blendMode: 'normal',
      },
      children: { clipContent: false },
    },
  };
}

// ---------------------------------------------------------------------------
// Op model
// ---------------------------------------------------------------------------

export type Op =
  | { kind: 'addRect'; id: string; parentHint: number | null }
  | { kind: 'addFrame'; id: string; parentHint: number | null }
  | { kind: 'remove'; targetHint: number }
  | { kind: 'move'; targetHint: number; parentHint: number | null }
  | { kind: 'reorder'; parentHint: number; seed: number }
  | { kind: 'updateTransform'; targetHint: number; x: number };

/**
 * Arbitrary for a single op. Parent/target "hints" are indices into the
 * live-node list at application time — this is what keeps the model robust
 * under shrinking. We don't hard-code ids in the arbitrary because the
 * "live" set depends on ops that already ran.
 */
const opArb = fc.oneof(
  fc.record({
    kind: fc.constant('addRect' as const),
    id: fc.string({ minLength: 1, maxLength: 4 }).map((s) => `r-${s}`),
    parentHint: fc.option(fc.integer({ min: 0, max: 20 }), { nil: null }),
  }),
  fc.record({
    kind: fc.constant('addFrame' as const),
    id: fc.string({ minLength: 1, maxLength: 4 }).map((s) => `f-${s}`),
    parentHint: fc.option(fc.integer({ min: 0, max: 20 }), { nil: null }),
  }),
  fc.record({
    kind: fc.constant('remove' as const),
    targetHint: fc.integer({ min: 0, max: 20 }),
  }),
  fc.record({
    kind: fc.constant('move' as const),
    targetHint: fc.integer({ min: 0, max: 20 }),
    parentHint: fc.option(fc.integer({ min: 0, max: 20 }), { nil: null }),
  }),
  fc.record({
    kind: fc.constant('reorder' as const),
    parentHint: fc.integer({ min: 0, max: 20 }),
    seed: fc.integer({ min: 0, max: 1_000_000 }),
  }),
  fc.record({
    kind: fc.constant('updateTransform' as const),
    targetHint: fc.integer({ min: 0, max: 20 }),
    x: fc.integer({ min: -1000, max: 1000 }),
  }),
);

export function arbOpSequence(maxLen = 40): fc.Arbitrary<Op[]> {
  return fc.array(opArb, { maxLength: maxLen });
}

/** Deterministic reducer. Silently skips ops whose preconditions don't hold
 *  (target/parent no longer exists, would create a cycle, id collides). */
export function applyOps(graph: SceneGraph, ops: Op[]): void {
  const usedIds = new Set<string>();

  const pickLive = (hint: number): string | undefined => {
    const live = [...graph.getAllNodes().keys()];
    if (live.length === 0) return undefined;
    return live[hint % live.length];
  };

  const pickFrameOrRoot = (hint: number | null): string | null => {
    if (hint === null) return null;
    const frames: string[] = [];
    for (const n of graph.getAllNodes().values()) {
      if (n.components.children) frames.push(n.id);
    }
    if (frames.length === 0) return null;
    return frames[hint % frames.length]!;
  };

  const wouldCreateCycle = (
    movingId: string,
    targetParent: string | null,
  ): boolean => {
    if (targetParent === null) return false;
    if (targetParent === movingId) return true;
    // If targetParent is a descendant of movingId, moving would cycle.
    for (const desc of graph.getDescendants(movingId)) {
      if (desc.id === targetParent) return true;
    }
    return false;
  };

  for (const op of ops) {
    try {
      switch (op.kind) {
        case 'addRect': {
          if (usedIds.has(op.id) || graph.getNode(op.id)) break;
          const parent = pickFrameOrRoot(op.parentHint);
          graph.addNode(makeRect(op.id, parent), parent);
          usedIds.add(op.id);
          break;
        }
        case 'addFrame': {
          if (usedIds.has(op.id) || graph.getNode(op.id)) break;
          const parent = pickFrameOrRoot(op.parentHint);
          graph.addNode(makeFrame(op.id, parent), parent);
          usedIds.add(op.id);
          break;
        }
        case 'remove': {
          const id = pickLive(op.targetHint);
          if (!id) break;
          graph.removeNode(id);
          break;
        }
        case 'move': {
          const id = pickLive(op.targetHint);
          if (!id) break;
          const parent = pickFrameOrRoot(op.parentHint);
          if (wouldCreateCycle(id, parent)) break;
          graph.moveNode(id, parent);
          break;
        }
        case 'reorder': {
          // Pick a parent frame and reorder its children pseudo-randomly.
          const frameIds: string[] = [];
          for (const n of graph.getAllNodes().values()) {
            if (n.components.children) frameIds.push(n.id);
          }
          if (frameIds.length === 0) break;
          const pid = frameIds[op.parentHint % frameIds.length]!;
          const kids = [...graph.getChildIds(pid)];
          if (kids.length < 2) break;
          // Deterministic shuffle driven by op.seed.
          let s = op.seed;
          for (let i = kids.length - 1; i > 0; i--) {
            s = (s * 1664525 + 1013904223) >>> 0;
            const j = s % (i + 1);
            [kids[i], kids[j]] = [kids[j]!, kids[i]!];
          }
          graph.reorderChildren(pid, kids);
          break;
        }
        case 'updateTransform': {
          const id = pickLive(op.targetHint);
          if (!id) break;
          graph.updateComponent(id, 'transform', { x: op.x });
          break;
        }
      }
    } catch (err) {
      // Dev-mode throws (e.g. duplicate id race) should never occur because
      // of our precondition checks — but if they do, swallow so the shrinker
      // stays focused on invariant violations, not model mistakes.
      void err;
    }
  }
}

// ---------------------------------------------------------------------------
// fc.commands model — stateful `fc.modelRun` driver
// ---------------------------------------------------------------------------
//
// The Model mirrors just enough of the SceneGraph to make `check()` cheap and
// keep shrinking useful: we track ids + parent relationships (for cycle and
// existence checks) and the set of frame ids (potential parents). Every
// command asserts hierarchy invariants on the real graph after applying —
// that way a bug surfaces at the earliest command that breaks them, and the
// shrinker produces a short reproducing sequence.

export interface Model {
  /** Every id currently alive in the model. */
  readonly ids: Set<string>;
  /** Ids that have a ChildrenComponent (valid reparent targets). */
  readonly frames: Set<string>;
  /** id → parent id (or null for roots). Mirrors SceneGraph.parentId. */
  readonly parentOf: Map<string, string | null>;
}

export function freshModel(): Model {
  return { ids: new Set(), frames: new Set(), parentOf: new Map() };
}

function ancestorsOf(model: Model, id: string): string[] {
  const out: string[] = [];
  let cur: string | null | undefined = model.parentOf.get(id) ?? null;
  const seen = new Set<string>([id]);
  while (cur && !seen.has(cur)) {
    out.push(cur);
    seen.add(cur);
    cur = model.parentOf.get(cur) ?? null;
  }
  return out;
}

function pickFromSet(
  set: ReadonlySet<string>,
  hint: number,
): string | undefined {
  if (set.size === 0) return undefined;
  const arr = [...set];
  return arr[hint % arr.length];
}

export class AddRectCommand implements fc.Command<Model, SceneGraph> {
  constructor(
    private readonly id: string,
    private readonly parentHint: number | null,
  ) {}
  check(m: Readonly<Model>): boolean {
    return !m.ids.has(this.id);
  }
  run(m: Model, real: SceneGraph): void {
    const parent =
      this.parentHint === null
        ? null
        : (pickFromSet(m.frames, this.parentHint) ?? null);
    real.addNode(makeRect(this.id, parent), parent);
    m.ids.add(this.id);
    m.parentOf.set(this.id, parent);
  }
  toString(): string {
    return `AddRect('${this.id}', parent#${this.parentHint ?? 'root'})`;
  }
}

export class AddFrameCommand implements fc.Command<Model, SceneGraph> {
  constructor(
    private readonly id: string,
    private readonly parentHint: number | null,
  ) {}
  check(m: Readonly<Model>): boolean {
    return !m.ids.has(this.id);
  }
  run(m: Model, real: SceneGraph): void {
    const parent =
      this.parentHint === null
        ? null
        : (pickFromSet(m.frames, this.parentHint) ?? null);
    real.addNode(makeFrame(this.id, parent), parent);
    m.ids.add(this.id);
    m.frames.add(this.id);
    m.parentOf.set(this.id, parent);
  }
  toString(): string {
    return `AddFrame('${this.id}', parent#${this.parentHint ?? 'root'})`;
  }
}

export class RemoveCommand implements fc.Command<Model, SceneGraph> {
  constructor(private readonly targetHint: number) {}
  check(m: Readonly<Model>): boolean {
    return m.ids.size > 0;
  }
  run(m: Model, real: SceneGraph): void {
    const id = pickFromSet(m.ids, this.targetHint);
    if (!id) return;
    real.removeNode(id);
    // Cascade in model: drop id + all descendants (anything whose ancestor
    // chain includes id). Simple O(n) sweep — tests stay small.
    const toDrop = new Set<string>([id]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const [child, parent] of m.parentOf) {
        if (parent !== null && toDrop.has(parent) && !toDrop.has(child)) {
          toDrop.add(child);
          changed = true;
        }
      }
    }
    for (const d of toDrop) {
      m.ids.delete(d);
      m.frames.delete(d);
      m.parentOf.delete(d);
    }
  }
  toString(): string {
    return `Remove(#${this.targetHint})`;
  }
}

export class MoveCommand implements fc.Command<Model, SceneGraph> {
  constructor(
    private readonly targetHint: number,
    private readonly parentHint: number | null,
  ) {}
  check(m: Readonly<Model>): boolean {
    if (m.ids.size === 0) return false;
    const id = pickFromSet(m.ids, this.targetHint);
    if (!id) return false;
    const parent =
      this.parentHint === null
        ? null
        : (pickFromSet(m.frames, this.parentHint) ?? null);
    // Reject only cases that would violate real preconditions (self or
    // descendant parent = cycle). Everything else is fair game.
    if (parent === id) return false;
    if (parent !== null && ancestorsOf(m, parent).includes(id)) return false;
    return true;
  }
  run(m: Model, real: SceneGraph): void {
    const id = pickFromSet(m.ids, this.targetHint);
    if (!id) return;
    const parent =
      this.parentHint === null
        ? null
        : (pickFromSet(m.frames, this.parentHint) ?? null);
    real.moveNode(id, parent);
    m.parentOf.set(id, parent);
  }
  toString(): string {
    return `Move(#${this.targetHint} → parent#${this.parentHint ?? 'root'})`;
  }
}

export class ReorderCommand implements fc.Command<Model, SceneGraph> {
  constructor(
    private readonly parentHint: number,
    private readonly seed: number,
  ) {}
  check(m: Readonly<Model>): boolean {
    return m.frames.size > 0;
  }
  run(_m: Model, real: SceneGraph): void {
    const pid = pickFromSet(_m.frames, this.parentHint);
    if (!pid) return;
    const kids = [...real.getChildIds(pid)];
    if (kids.length < 2) return;
    // Deterministic shuffle from seed so shrinking converges.
    let s = this.seed;
    for (let i = kids.length - 1; i > 0; i--) {
      s = (s * 1664525 + 1013904223) >>> 0;
      const j = s % (i + 1);
      [kids[i], kids[j]] = [kids[j]!, kids[i]!];
    }
    real.reorderChildren(pid, kids);
  }
  toString(): string {
    return `Reorder(parent#${this.parentHint}, seed=${this.seed})`;
  }
}

export class UpdateTransformCommand implements fc.Command<Model, SceneGraph> {
  constructor(
    private readonly targetHint: number,
    private readonly x: number,
  ) {}
  check(m: Readonly<Model>): boolean {
    return m.ids.size > 0;
  }
  run(m: Model, real: SceneGraph): void {
    const id = pickFromSet(m.ids, this.targetHint);
    if (!id) return;
    real.updateComponent(id, 'transform', { x: this.x });
  }
  toString(): string {
    return `UpdateTransform(#${this.targetHint}, x=${this.x})`;
  }
}

/** Arbitrary of SceneGraph commands. Wide ops mix so the shrinker can
 *  explore addRect/addFrame/move/remove/reorder/updateTransform orderings. */
export const arbCommand: fc.Arbitrary<fc.Command<Model, SceneGraph>> = fc.oneof(
  fc
    .tuple(
      fc.string({ minLength: 1, maxLength: 4 }),
      fc.option(fc.integer({ min: 0, max: 10 }), { nil: null }),
    )
    .map(([s, p]) => new AddRectCommand(`r-${s}`, p)),
  fc
    .tuple(
      fc.string({ minLength: 1, maxLength: 4 }),
      fc.option(fc.integer({ min: 0, max: 10 }), { nil: null }),
    )
    .map(([s, p]) => new AddFrameCommand(`f-${s}`, p)),
  fc.integer({ min: 0, max: 20 }).map((h) => new RemoveCommand(h)),
  fc
    .tuple(
      fc.integer({ min: 0, max: 20 }),
      fc.option(fc.integer({ min: 0, max: 10 }), { nil: null }),
    )
    .map(([t, p]) => new MoveCommand(t, p)),
  fc
    .tuple(
      fc.integer({ min: 0, max: 10 }),
      fc.integer({ min: 0, max: 1_000_000 }),
    )
    .map(([p, s]) => new ReorderCommand(p, s)),
  fc
    .tuple(
      fc.integer({ min: 0, max: 20 }),
      fc.integer({ min: -1000, max: 1000 }),
    )
    .map(([t, x]) => new UpdateTransformCommand(t, x)),
);
