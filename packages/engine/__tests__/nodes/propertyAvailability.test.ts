import { expect, it } from 'vitest';
import {
  createNode,
  preparePropertyAvailability,
  componentFieldTarget,
  resolvePropertyAvailability,
} from '../../src/nodes';
import { nodeSceneTarget } from '../../src/scene';
it('visits a homogeneous selection once before repeated property decisions', () => {
  let reads = 0;
  const targets = Array.from({ length: 400 }, () => {
    const node = createNode('rect');
    Object.defineProperty(node.components.appearance, 'locked', {
      get() {
        reads++;
        return false;
      },
    });
    return { node, target: nodeSceneTarget(node.id) };
  });
  const resolve = preparePropertyAvailability(targets);
  expect(reads).toBe(400);
  for (let i = 0; i < 20; i++)
    expect(resolve(componentFieldTarget('transform', ['width']))).toEqual({
      supported: true,
      decision: { enabled: true },
    });
  expect(reads).toBeLessThanOrEqual(420);
});
it('keeps the empty selection unavailable', () => {
  expect(
    preparePropertyAvailability([])(
      componentFieldTarget('transform', ['width']),
    ),
  ).toEqual({
    supported: false,
    decision: { enabled: false, reason: 'unsupported' },
  });
});

it('keeps distinct lock, read-only and occurrence decisions in one shape kind', () => {
  const make = () => {
    const node = createNode('rect');
    return { node, target: nodeSceneTarget(node.id) };
  };
  const editable = make();
  const locked = make();
  locked.node.components.appearance.locked = true;
  const readOnly = { ...make(), readOnly: true };
  const virtual: import('../../src/nodes').EditTargetContext = {
    ...make(),
    target: {
      kind: 'instance-layer',
      instanceId: 'instance',
      layerPath: [],
    },
  };
  for (const other of [locked, readOnly, virtual]) {
    const targets = [editable, other];
    const property = componentFieldTarget('transform', ['width']);
    const expected = resolvePropertyAvailability({ property, targets });
    expect(preparePropertyAvailability(targets)(property)).toEqual(expected);
    expect(
      preparePropertyAvailability([...targets].reverse())(property),
    ).toEqual(expected);
  }
});
