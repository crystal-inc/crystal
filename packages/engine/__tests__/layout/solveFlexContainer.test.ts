import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultStroke } from '@repo/paint';
import { uniformValue } from '@repo/shared';
import {
  canonicalizeFlexState,
  createRuntimeFlexState,
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
  resolveFlexLayout,
  solveFlexContainer,
  type FlexLayout,
} from '../../src/layout';
import type { BaseNode, NodeComponents } from '../../src/nodes';
import { createTestNode } from '../../src/testing';

const solver = vi.hoisted(() => ({ calls: 0 }));
vi.mock('../../src/layout/flex/resolveFlexLayout', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../src/layout/flex/resolveFlexLayout')
    >();
  return {
    ...actual,
    resolveFlexLayout: (
      ...args: Parameters<typeof actual.resolveFlexLayout>
    ) => {
      solver.calls += 1;
      return actual.resolveFlexLayout(...args);
    },
  };
});

const SOURCE = { surface: 'test', revision: 'test' };
const PARENT: FlexLayout = { ...DEFAULT_FLEX_LAYOUT, direction: 'vertical' };

function row(): { container: BaseNode; children: BaseNode[] } {
  const layout: FlexLayout = {
    ...DEFAULT_FLEX_LAYOUT,
    direction: 'horizontal',
    sizing: { horizontal: 'hug', vertical: 'hug' },
    distribution: { mode: 'packed', gap: 10 },
    padding: { top: 0, right: 0, bottom: 0, left: 0 },
    strokesIncludedInLayout: true,
  };
  const child = (width: number) =>
    createTestNode('frame', {
      transform: { width, height: 20 },
      layoutChild: DEFAULT_FLEX_ITEM_LAYOUT,
    });
  return {
    container: createTestNode('frame', {
      transform: { width: 300, height: 90 },
      children: { clipContent: false, flexLayout: layout },
      layoutChild: DEFAULT_FLEX_ITEM_LAYOUT,
    }),
    children: [child(30), child(50)],
  };
}

const withParts = (
  node: BaseNode,
  components: Partial<NodeComponents>,
): BaseNode => ({ ...node, components: { ...node.components, ...components } });

/** The same question asked of the solver itself. */
function asked(
  container: BaseNode,
  children: readonly BaseNode[],
  parentLayout: FlexLayout | null,
) {
  const { state } = canonicalizeFlexState(
    createRuntimeFlexState(
      container,
      children.map((child, index) => ({ ...child, id: String(index) })),
      SOURCE,
      container.components.appearance.visible,
      undefined,
      parentLayout,
    )!,
  );
  const { container: box, items } = resolveFlexLayout(state);
  return {
    status: 'solved',
    container: box,
    items: new Map([...items].map(([id, item]) => [Number(id), item])),
  };
}

describe('solveFlexContainer', () => {
  beforeEach(() => {
    solver.calls = 0;
  });

  it('answers what the solver does', () => {
    const { container, children } = row();
    const solve = solveFlexContainer(container, children, null, SOURCE);
    expect(solve).toEqual(asked(container, children, null));
    expect(solve).toMatchObject({ container: { width: 90, height: 20 } });
  });

  it('asks the solver once about a container in which nothing changed', () => {
    const { container, children } = row();
    const first = solveFlexContainer(container, children, null, SOURCE);
    // Another copy's nodes: other names and paint, the same layout.
    const other = {
      ...withParts(container, {
        fills: { fills: [] },
        appearance: { ...container.components.appearance, opacity: 0.5 },
        transform: { ...container.components.transform },
      }),
      id: 'other',
      name: 'Other',
    };
    expect(solveFlexContainer(other, [...children], null, SOURCE)).toBe(first);
    expect(solver.calls).toBe(1);
  });

  it.each<[string, (node: BaseNode) => BaseNode, (node: BaseNode) => BaseNode]>(
    [
      [
        'the size of a child',
        (node) => node,
        (node) =>
          withParts(node, {
            transform: { ...node.components.transform, width: 31 },
          }),
      ],
      [
        'the angle of a child',
        (node) => node,
        (node) =>
          withParts(node, {
            transform: { ...node.components.transform, rotation: 90 },
          }),
      ],
      [
        'whether a child shows',
        (node) => node,
        (node) =>
          withParts(node, {
            appearance: { ...node.components.appearance, visible: false },
          }),
      ],
      [
        'how a child is sized',
        (node) => node,
        (node) =>
          withParts(node, {
            layoutChild: {
              ...DEFAULT_FLEX_ITEM_LAYOUT,
              participation: 'absolute',
            },
          }),
      ],
      [
        'the size of the container',
        (node) =>
          withParts(node, {
            transform: { ...node.components.transform, height: 40 },
          }),
        (node) => node,
      ],
      [
        'a stroke of the container',
        (node) =>
          withParts(node, {
            strokes: {
              strokes: [
                {
                  ...createDefaultStroke(),
                  position: 'inside',
                  weight: uniformValue(6),
                },
              ],
            },
          }),
        (node) => node,
      ],
    ],
  )('asks it again after a change of %s', (_name, container, child) => {
    const before = row();
    solveFlexContainer(before.container, before.children, null, SOURCE);
    const after = {
      container: container(before.container),
      children: before.children.map(child),
    };
    expect(
      solveFlexContainer(after.container, after.children, null, SOURCE),
    ).toEqual(asked(after.container, after.children, null));
  });

  it('lets go of answers nobody asked for while many others were found', () => {
    const rows = Array.from({ length: 9_000 }, row);
    const ask = ({ container, children }: ReturnType<typeof row>) => {
      const before = solver.calls;
      const solve = solveFlexContainer(container, children, null, SOURCE);
      expect(solve).toMatchObject({ container: { width: 90, height: 20 } });
      return solver.calls - before;
    };
    const [used, unused, ...others] = rows as [
      ReturnType<typeof row>,
      ReturnType<typeof row>,
      ...ReturnType<typeof row>[],
    ];
    expect([ask(used), ask(unused)]).toEqual([1, 1]);
    for (const [index, other] of others.entries()) {
      expect(ask(other)).toBe(1);
      if (index % 1_000 === 0) expect(ask(used)).toBe(0);
    }
    expect([ask(used), ask(unused)]).toEqual([0, 1]);
  });

  it('asks it again once a child was added or taken out', () => {
    const { container, children } = row();
    const [first, second] = children as [BaseNode, BaseNode];
    for (const shown of [[first, second], [first], [first, second, second]])
      expect(solveFlexContainer(container, shown, null, SOURCE)).toEqual(
        asked(container, shown, null),
      );
    expect(solver.calls).toBe(6);
  });

  it('tells apart parents that lay the container out differently', () => {
    const { container, children } = row();
    const filling = withParts(container, {
      layoutChild: {
        ...DEFAULT_FLEX_ITEM_LAYOUT,
        sizing: { horizontal: 'fill', vertical: 'fill' },
      },
    });
    const alone = solveFlexContainer(filling, children, null, SOURCE);
    const inside = solveFlexContainer(filling, children, PARENT, SOURCE);
    expect(inside).toEqual(asked(filling, children, PARENT));
    expect(inside).not.toEqual(alone);
  });

  it('places nothing without a layout, or with a malformed one', () => {
    const { container, children } = row();
    expect(
      solveFlexContainer(
        withParts(container, { children: { flexLayout: null } }),
        children,
        null,
        SOURCE,
      ),
    ).toEqual({ status: 'no-layout' });
    expect(
      solveFlexContainer(
        withParts(container, {
          transform: { ...container.components.transform, width: Number.NaN },
        }),
        children,
        null,
        SOURCE,
      ),
    ).toEqual({ status: 'refused' });
  });
});
