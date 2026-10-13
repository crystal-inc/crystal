import { describe, expect, it } from 'vitest';
import { createTestNode } from '../../src/testing';
import {
  canonicalizeFlexState,
  autoLayoutPaintOrder,
  createAuthoredFlexState,
  inferSnapshotAutoLayout,
  resolveFlexLayout,
} from '../../src/layout';
import type { BaseNode } from '../../src/nodes';

function child(
  x: number,
  y: number,
  width = 40,
  height = 30,
  rotation = 0,
): BaseNode {
  const node = createTestNode('rect');
  node.components.transform = { x, y, width, height, rotation };
  return node;
}
function verify(frame: BaseNode, children: BaseNode[]) {
  const original = children.map((node) => ({ ...node.components.transform }));
  const proposal = inferSnapshotAutoLayout(frame, children)!;
  expect(proposal).not.toBeNull();
  const host = {
    ...frame,
    components: {
      ...frame.components,
      children: { ...frame.components.children!, flexLayout: proposal.layout },
    },
  };
  const items = proposal.childOrder
    .map((id) => children.find((node) => node.id === id)!)
    .map((node) => ({
      ...node,
      components: {
        ...node.components,
        layoutChild: proposal.items.get(node.id)!,
      },
    }));
  const state = canonicalizeFlexState(
    createAuthoredFlexState(host, items, { surface: 'test', revision: '1' })!,
  );
  expect(state.diagnostics).toEqual([]);
  const resolution = resolveFlexLayout(state.state);
  expect(resolution.diagnostics).toEqual([]);
  expect(resolution.container).toEqual(frame.components.transform);
  for (const item of items) {
    const geometry = resolution.items.get(item.id) ?? item.components.transform;
    for (const field of ['x', 'y', 'width', 'height', 'rotation'] as const)
      expect(geometry[field]).toBeCloseTo(
        original[children.findIndex((node) => node.id === item.id)]![field],
        6,
      );
  }
  // Analysis must never mutate the measured input.
  expect(children.map((node) => node.components.transform)).toEqual(original);
  return proposal;
}
const frame = () =>
  createTestNode('frame', { transform: { width: 300, height: 200 } });

describe('solver-validated snapshot auto-layout', () => {
  it('recognizes rows with fractional gaps and asymmetric padding', () => {
    const nodes = [child(7.25, 12, 40, 20), child(55.625, 7, 80, 30)];
    const result = verify(frame(), nodes);
    expect(result.flowIds).toEqual(nodes.map((node) => node.id));
    expect(result.layout).toMatchObject({
      direction: 'horizontal',
      distribution: { gap: 8.375 },
      alignment: { vertical: 'center' },
      padding: { left: 7.25, right: 164.375, top: 7, bottom: 163 },
    });
  });
  it('recognizes a wrapped grid with a shorter last row', () => {
    const nodes = [child(10, 15), child(60, 15), child(10, 55)];
    const host = createTestNode('frame', {
      transform: { width: 130, height: 120 },
    });
    const result = verify(host, nodes);
    expect(result.flowIds).toEqual(nodes.map((node) => node.id));
    expect(result.layout).toMatchObject({
      direction: 'horizontal',
      wrap: true,
      distribution: { gap: 10 },
      counterAxis: { gap: 10 },
    });
  });
  it('does not measure in rotated parent world axes or reorder reversed siblings', () => {
    const host = frame();
    host.components.transform.rotation = 90;
    const nodes = [child(80, 10), child(10, 10)];
    const result = verify(host, nodes);
    expect(result.flowIds.length).toBeGreaterThan(0);
    expect(result.items.size).toBe(2);
  });
  it('admits transformed border-box reservations without altering the local transform', () => {
    const nodes = [child(10, 15, 40, 30, 30), child(90, 15, 40, 30, 30)];
    const result = verify(frame(), nodes);
    expect(result.flowIds).toEqual(nodes.map((node) => node.id));
  });
  it('preserves pre-existing absolute children and ignores hidden geometry', () => {
    const nodes = [
      child(10, 10),
      child(15, 15),
      child(80, 10),
      child(-20, -30),
    ];
    nodes[1]!.components.layoutChild = {
      participation: 'absolute',
      sizing: { horizontal: 'fixed', vertical: 'fixed' },
      bounds: { horizontal: {}, vertical: {} },
    };
    nodes[3]!.components.appearance.visible = false;
    const result = verify(frame(), nodes);
    expect(result.flowIds).toEqual([nodes[0]!.id, nodes[2]!.id]);
    expect(result.items.get(nodes[1]!.id)?.participation).toBe('absolute');
    expect(result.items.get(nodes[3]!.id)?.participation).toBe('absolute');
  });
  it('keeps a frame with no flow content at its sticky fixed size', () => {
    const result = verify(frame(), []);
    expect(result.layout.padding).toEqual({
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
    });
    expect(result.layout.sizing).toEqual({
      horizontal: 'fixed',
      vertical: 'fixed',
    });
  });
  it('rejects over-budget or invalid inputs without offering a truncated layout', () => {
    expect(
      inferSnapshotAutoLayout(
        frame(),
        Array.from({ length: 10001 }, () => child(0, 0)),
      ),
    ).toBeNull();
    const invalid = child(0, 0);
    invalid.components.transform.width = Infinity;
    expect(inferSnapshotAutoLayout(frame(), [invalid])).toBeNull();
  });
  it('recognizes a reversed grid among absolute decoration without changing painting order', () => {
    const nodes = [
      child(10, 55),
      child(60, 15),
      child(10, 15),
      child(90, 5, 15, 15),
    ];
    const host = createTestNode('frame', {
      transform: { width: 130, height: 120 },
    });
    const result = verify(host, nodes);
    expect(new Set(result.flowIds)).toEqual(
      new Set(nodes.slice(0, 3).map((node) => node.id)),
    );
    expect(result.layout).toMatchObject({
      wrap: true,
      stacking: 'first-on-top',
    });
    expect(
      autoLayoutPaintOrder(
        {
          ...host,
          components: {
            ...host.components,
            children: {
              ...host.components.children!,
              flexLayout: result.layout,
            },
          },
        },
        result.childOrder,
      ),
    ).toEqual(nodes.map((node) => node.id));
  });
});
