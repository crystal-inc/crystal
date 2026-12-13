import { expect, it } from 'vitest';
import {
  createInstanceNode,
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
    const target = { node, target: nodeSceneTarget(node.id) };
    Object.defineProperty(target, 'readOnly', {
      enumerable: true,
      get() {
        reads++;
        return false;
      },
    });
    return target;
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

it('keeps distinct read-only and occurrence decisions in one shape kind, whatever the lock', () => {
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

it('offers behavior on any non-slice node, read-only on instance layers', () => {
  const target = componentFieldTarget('behavior', ['entries']);
  const rect = createNode('rect');
  expect(
    resolvePropertyAvailability({
      property: target,
      targets: [{ node: rect, target: nodeSceneTarget(rect.id) }],
    }),
  ).toEqual({ supported: true, decision: { enabled: true } });
  const slice = createNode('slice');
  expect(
    resolvePropertyAvailability({
      property: target,
      targets: [{ node: slice, target: nodeSceneTarget(slice.id) }],
    }).supported,
  ).toBe(false);
  const layer = {
    node: createNode('rect'),
    target: { kind: 'instance-layer', instanceId: 'i', layerPath: [] },
  } as const;
  expect(
    resolvePropertyAvailability({ property: target, targets: [layer] }),
  ).toEqual({
    supported: true,
    decision: { enabled: false, reason: 'restricted-by-instance' },
  });
  const root = createInstanceNode({
    transform: rect.components.transform,
    componentSetId: 's',
    variantId: 'v',
  });
  expect(
    resolvePropertyAvailability({
      property: target,
      targets: [{ node: root, target: nodeSceneTarget(root.id) }],
    }).decision,
  ).toEqual({ enabled: true });
});

it('offers Clip content on a frame but not on a section, which never clips', () => {
  const target = componentFieldTarget('children', ['clipContent']);
  const availability = (type: 'frame' | 'section') => {
    const node = createNode(type);
    return resolvePropertyAvailability({
      property: target,
      targets: [{ node, target: nodeSceneTarget(node.id) }],
    }).supported;
  };
  expect(availability('frame')).toBe(true);
  expect(availability('section')).toBe(false);
});
