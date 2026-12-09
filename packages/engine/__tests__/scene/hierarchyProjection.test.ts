import { describe, expect, it } from 'vitest';
import {
  projectParentLinks,
  projectParentLinksInSteps,
} from '../../src/scene/hierarchyProjection';

describe('projectParentLinksInSteps', () => {
  it('suspends every few visits and projects exactly what one call does', () => {
    // A chain, a two-node cycle hanging a subtree, a self parent and a
    // missing parent.
    const nodes = new Map<string, { parentId: unknown }>([
      ...Array.from(
        { length: 50 },
        (_, index) =>
          [
            `c${index}`,
            { parentId: index === 0 ? null : `c${index - 1}` },
          ] as const,
      ),
      ['x', { parentId: 'y' }],
      ['y', { parentId: 'x' }],
      ['under', { parentId: 'y' }],
      ['self', { parentId: 'self' }],
      ['orphan', { parentId: 'gone' }],
    ]);
    const steps = projectParentLinksInSteps(nodes, 8);
    let suspensions = 0;
    let step = steps.next();
    while (!step.done) {
      suspensions += 1;
      step = steps.next();
    }
    expect(suspensions).toBeGreaterThan(nodes.size / 8);
    expect([...step.value]).toEqual([...projectParentLinks(nodes)]);
    expect(step.value.get('x')).toBeNull();
    expect(step.value.get('y')).toBe('x');
  });
});
