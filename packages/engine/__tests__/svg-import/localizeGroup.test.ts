import { describe, it, expect } from 'vitest';
import { localizeGroup } from '../../src/svg-import/localizeGroup';
import { createNode } from '../../src/nodes/factory';

describe('localizeGroup', () => {
  it('returns zero transform for an empty children list', () => {
    const { children, transform } = localizeGroup([]);
    expect(children).toEqual([]);
    expect(transform).toEqual({ x: 0, y: 0, width: 0, height: 0, rotation: 0 });
  });

  it('returns a transform enclosing all children and shifts them to local coords', () => {
    const a = createNode('rect', { transform: { x: 100, y: 50, width: 20, height: 10 } });
    const b = createNode('rect', { transform: { x: 200, y: 150, width: 30, height: 30 } });

    const { children, transform } = localizeGroup([a, b]);

    // Group bbox: x=[100..230], y=[50..180] → (100, 50, 130, 130).
    expect(transform).toEqual({ x: 100, y: 50, width: 130, height: 130, rotation: 0 });
    // Children shifted to local coords.
    expect(children[0]!.components.transform.x).toBe(0);
    expect(children[0]!.components.transform.y).toBe(0);
    expect(children[1]!.components.transform.x).toBe(100);
    expect(children[1]!.components.transform.y).toBe(100);
    // Widths/heights unchanged.
    expect(children[0]!.components.transform.width).toBe(20);
    expect(children[1]!.components.transform.height).toBe(30);
  });

  it('does not mutate the input children', () => {
    const a = createNode('rect', { transform: { x: 50, y: 50, width: 10, height: 10 } });
    const originalX = a.components.transform.x;

    localizeGroup([a]);

    expect(a.components.transform.x).toBe(originalX);
  });

  it('preserves transient _children on each localized child', () => {
    const a = createNode('frame', { transform: { x: 100, y: 100, width: 10, height: 10 } });
    const inner = createNode('rect', { transform: { x: 0, y: 0, width: 5, height: 5 } });
    (a as { _children?: unknown })._children = [inner];

    const { children } = localizeGroup([a]);

    expect((children[0] as { _children?: unknown })._children).toEqual([inner]);
  });

  it('handles a single child cleanly', () => {
    const only = createNode('rect', { transform: { x: 42, y: 17, width: 8, height: 4 } });
    const { children, transform } = localizeGroup([only]);
    expect(transform).toEqual({ x: 42, y: 17, width: 8, height: 4, rotation: 0 });
    expect(children[0]!.components.transform.x).toBe(0);
    expect(children[0]!.components.transform.y).toBe(0);
  });
});
