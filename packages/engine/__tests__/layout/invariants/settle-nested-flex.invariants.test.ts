import { fc, it } from '@fast-check/vitest';
import { expect } from 'vitest';
import { DEFAULT_FLEX_LAYOUT } from '../../../src/layout/defaults';
import {
  FLEX_SOLVES_PER_CONTAINER,
  canonicalizeFlexState,
  resolveFlexLayout,
  settleNestedFlexLayout,
  settleNestedFlexLayoutSteps,
  type FlexBoxChange,
  type FlexContainerSizing,
  type FlexItemSizing,
} from '../../../src/layout/flex';

/** A nested Flex tree in the shape the settler drives: containers own their
 * direct items, and a container is itself an item of its parent. */
interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation?: number;
}
interface TreeNode {
  readonly parent: number | null;
  readonly container: {
    readonly direction: 'horizontal' | 'vertical';
    readonly padding?: typeof DEFAULT_FLEX_LAYOUT.padding;
    readonly sizing: {
      horizontal: FlexContainerSizing;
      vertical: FlexContainerSizing;
    };
  } | null;
  readonly item: { horizontal: FlexItemSizing; vertical: FlexItemSizing };
  readonly box: Box;
}

const containerSizing = fc.constantFrom<FlexContainerSizing>('fixed', 'hug');
const itemSizing = fc.constantFrom<FlexItemSizing>('fixed', 'hug', 'fill');
const size = fc.integer({ min: 1, max: 400 });

const treeArbitrary = fc
  .array(
    fc.record({
      parentPick: fc.nat(),
      isContainer: fc.boolean(),
      direction: fc.constantFrom<'horizontal' | 'vertical'>(
        'horizontal',
        'vertical',
      ),
      sizing: fc.record({
        horizontal: containerSizing,
        vertical: containerSizing,
      }),
      item: fc.record({ horizontal: itemSizing, vertical: itemSizing }),
      width: size,
      height: size,
    }),
    { minLength: 1, maxLength: 24 },
  )
  .map((specs) => {
    const nodes: TreeNode[] = [];
    const containers: number[] = [];
    for (const [index, spec] of specs.entries()) {
      // Node 0 is the root container; others hang from an earlier container.
      const parent =
        index === 0 ? null : containers[spec.parentPick % containers.length]!;
      const isContainer = index === 0 || spec.isContainer;
      if (isContainer) containers.push(index);
      nodes.push({
        parent,
        container: isContainer
          ? { direction: spec.direction, sizing: spec.sizing }
          : null,
        item: spec.item,
        box: { x: 0, y: 0, width: spec.width, height: spec.height },
      });
    }
    return nodes;
  });

function solver(nodes: readonly TreeNode[], boxes: Map<number, Box>) {
  const childrenOf = new Map<number, number[]>();
  for (const [id, node] of nodes.entries()) {
    if (node.parent === null) continue;
    const list = childrenOf.get(node.parent) ?? [];
    list.push(id);
    childrenOf.set(node.parent, list);
  }
  return (id: number, changed: FlexBoxChange<number>): boolean => {
    const node = nodes[id]!;
    const container = node.container!;
    const children = childrenOf.get(id) ?? [];
    const canonical = canonicalizeFlexState({
      provenance: { surface: 'test', revision: 'current' },
      container: {
        ...DEFAULT_FLEX_LAYOUT,
        ...container,
        geometry: boxes.get(id)!,
      },
      items: children.map((child) => ({
        id: String(child),
        participation: 'flow' as const,
        sizing: nodes[child]!.item,
        geometry: boxes.get(child)!,
      })),
    });
    if (canonical.diagnostics.length > 0) return false;
    const resolution = resolveFlexLayout(canonical.state);
    if (resolution.diagnostics.length > 0) return false;
    const before = boxes.get(id)!;
    const after = { ...before, ...resolution.container };
    if (changed(id, node.parent, before, after)) boxes.set(id, after);
    for (const [childId, geometry] of resolution.items) {
      const child = Number(childId);
      const prior = boxes.get(child)!;
      const next = { ...prior, ...geometry };
      if (changed(child, id, prior, next)) boxes.set(child, next);
    }
    return true;
  };
}

const bottomUpContainers = (nodes: readonly TreeNode[]): number[] =>
  nodes.flatMap((node, id) => (node.container ? [id] : [])).reverse();

/** The sweep the settler replaced: every container, bottom-up, until a full
 * pass moves nothing. */
function referenceFixedPoint(
  nodes: readonly TreeNode[],
): Map<number, Box> | null {
  const boxes = new Map(nodes.map((node, id) => [id, { ...node.box }]));
  const solve = solver(nodes, boxes);
  const order = bottomUpContainers(nodes);
  for (let pass = 0; pass < 256; pass++) {
    let moved = false;
    const changed: FlexBoxChange<number> = (_id, _parent, before, after) => {
      const differs =
        before.x !== after.x ||
        before.y !== after.y ||
        before.width !== after.width ||
        before.height !== after.height;
      if (differs) moved = true;
      return differs;
    };
    for (const id of order) {
      if (!solve(id, changed)) return null;
    }
    if (!moved) return boxes;
  }
  return null;
}

it.prop([treeArbitrary], { numRuns: 300 })(
  '[AL-SETTLE-001] dirty-driven settlement reaches the full sweep fixed point',
  (nodes) => {
    const reference = referenceFixedPoint(nodes);
    fc.pre(reference !== null);
    const boxes = new Map(nodes.map((node, id) => [id, { ...node.box }]));
    const settled = settleNestedFlexLayout(
      bottomUpContainers(nodes),
      solver(nodes, boxes),
    );
    expect(settled.rejected).toBe(false);
    expect(settled.converged).toBe(true);
    expect(boxes).toEqual(reference);
  },
);

it.prop([treeArbitrary, fc.array(fc.boolean(), { minLength: 1 })], {
  numRuns: 200,
})(
  '[AL-SETTLE-003] a suspended settlement solves and ends exactly as an uninterrupted one',
  (nodes, pauses) => {
    const order = bottomUpContainers(nodes);
    const initialBoxes = () =>
      new Map(nodes.map((node, id) => [id, { ...node.box }]));
    const direct = initialBoxes();
    const directOrder: number[] = [];
    const solveDirect = solver(nodes, direct);
    const settled = settleNestedFlexLayout(order, (id, changed) => {
      directOrder.push(id);
      return solveDirect(id, changed);
    });

    const suspended = initialBoxes();
    const suspendedOrder: number[] = [];
    const solveSuspended = solver(nodes, suspended);
    let polls = 0;
    const steps = settleNestedFlexLayoutSteps(
      order,
      (id, changed) => {
        suspendedOrder.push(id);
        return solveSuspended(id, changed);
      },
      () => pauses[polls++ % pauses.length]!,
    );
    let suspensions = 0;
    let step = steps.next();
    while (!step.done) {
      suspensions++;
      step = steps.next();
    }

    expect(suspensions).toBe(
      directOrder.filter((_, index) => pauses[index % pauses.length]).length,
    );
    expect(suspendedOrder).toEqual(directOrder);
    expect(suspended).toEqual(direct);
    expect(step.value).toEqual(settled);
  },
);

it('[AL-SETTLE-002] distinguishes a refused container from a layout cycle', () => {
  const refused = settleNestedFlexLayout([1, 2], () => false);
  expect(refused).toMatchObject({ converged: false, rejected: true });

  let width = 0;
  const cycle = settleNestedFlexLayout([1], (id, changed) => {
    const before = { x: 0, y: 0, width, height: 1 };
    width += 1;
    changed(id, null, before, { ...before, width });
    return true;
  });
  expect(cycle).toMatchObject({ converged: false, rejected: false });
});

/** Row 0 holds row 1, which holds `columns`; each gives its children its own
 * width. Row 0 learns its final width only after everything was laid out. */
function lateWidthSolver(columns: readonly number[]) {
  const widths = new Map([0, 1, ...columns].map((id) => [id, 1]));
  let rootSolves = 0;
  const solve = (id: number, changed: FlexBoxChange<number>): boolean => {
    if (id === 0) widths.set(0, 10 * Math.min(++rootSolves, 3));
    const width = widths.get(id)!;
    for (const child of id === 0 ? [1] : id === 1 ? columns : []) {
      const before = { x: 0, y: 0, width: widths.get(child)!, height: 1 };
      if (changed(child, id, before, { ...before, width }))
        widths.set(child, width);
    }
    return true;
  };
  return { widths, solve };
}

it('[AL-SETTLE-004] a late change runs through one row into many columns', () => {
  const columns = Array.from({ length: 40 }, (_, index) => index + 2);
  const { widths, solve } = lateWidthSolver(columns);
  const settled = settleNestedFlexLayout([...columns, 1, 0], solve);
  expect(settled).toMatchObject({ converged: true, unsettled: [] });
  expect(new Set(widths.values())).toEqual(new Set([30]));
});

it('[AL-SETTLE-005] a lone moving row stops without spending the allowance of settled ones', () => {
  const settledRows = Array.from({ length: 100 }, (_, index) => index + 1);
  let solves = 0;
  let width = 0;
  const settled = settleNestedFlexLayout([...settledRows, 0], (id, changed) => {
    solves++;
    if (id !== 0) return true;
    const before = { x: 0, y: 0, width, height: 1 };
    width++;
    changed(0, null, before, { ...before, width });
    return true;
  });
  expect(settled).toMatchObject({ converged: false, unsettled: [0] });
  expect(solves).toBe(101 + FLEX_SOLVES_PER_CONTAINER);
});

it('[AL-SETTLE-006] two rotated Fill rows can settle at different rates', () => {
  const nodes: TreeNode[] = [];
  for (const rotation of [22, 8]) {
    const parent = nodes.length;
    nodes.push(
      {
        parent: null,
        container: {
          direction: 'horizontal',
          sizing: { horizontal: 'fixed', vertical: 'hug' },
          padding: { top: 0, right: 0, bottom: 0, left: 0 },
        },
        item: { horizontal: 'fixed', vertical: 'fixed' },
        box: { x: 0, y: 0, width: 300, height: 100 },
      },
      {
        parent,
        container: null,
        item: { horizontal: 'fixed', vertical: 'fill' },
        box: { x: 0, y: 0, width: 20, height: 40, rotation },
      },
      {
        parent,
        container: null,
        item: { horizontal: 'fill', vertical: 'fixed' },
        box: { x: 0, y: 0, width: 100, height: 30, rotation },
      },
    );
  }
  const boxes = new Map(nodes.map((node, id) => [id, { ...node.box }]));
  const result = settleNestedFlexLayout(
    bottomUpContainers(nodes),
    solver(nodes, boxes),
  );
  expect(result.converged).toBe(true);
  expect(boxes).toEqual(referenceFixedPoint(nodes));
});
