import { act } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { bindingTargetKey } from '@repo/engine/tokens';
import { nodeSceneTarget } from '@repo/engine/scene';
import { useSelectedScene } from '@/features/editor/core/hooks/useSelectedScene';
import { useValueSource } from '@/features/editor/core/values/hooks/useValueSource';
import { renderEditorFixture } from './_editorFixture';

it('preserves an ordinary selection and its field sources through unrelated canonical edits', async () => {
  const frame = createNode('frame');
  const leaf = createNode('rect');
  leaf.parentId = frame.id;
  const peer = createNode('rect');
  const target = { kind: 'transform', field: 'width' } as const;
  const key = bindingTargetKey(target);
  const scene = vi.fn();
  const field = vi.fn();
  const unavailable = vi.fn();
  function Scene() {
    const { targets } = useSelectedScene('except-position');
    scene(targets[0]);
    return null;
  }
  function Field() {
    field(useValueSource(leaf.id, target, nodeSceneTarget(leaf.id)));
    return null;
  }
  function ReadOnly() {
    unavailable(useValueSource(undefined, undefined));
    return null;
  }
  const mounted = await renderEditorFixture(
    <>
      <Scene />
      <Field />
      <ReadOnly />
    </>,
    {
      nodes: [frame, leaf, peer],
      ids: [leaf.id],
      strict: true,
    },
  );
  try {
    const { graph } = mounted;
    scene.mockClear();
    field.mockClear();
    unavailable.mockClear();
    act(() => graph.updateComponent(peer.id, 'transform', { width: 912 }));
    expect({
      selection: scene.mock.calls.length,
      binding: field.mock.calls.length,
      unavailable: unavailable.mock.calls.length,
    }).toEqual({ selection: 0, binding: 0, unavailable: 0 });
    act(() =>
      graph.updateComponent(frame.id, 'transform', { x: 100, rotation: 90 }),
    );
    expect(scene.mock.lastCall?.[0].worldAffine.tx).toBeGreaterThan(0);
    expect(field).not.toHaveBeenCalled();
    act(() =>
      graph.batchUpdate(() => {
        graph.updateComponent(leaf.id, 'transform', { width: 135 });
        graph.updateComponent(leaf.id, 'valueSources', {
          sources: { [key]: { source: '{spacing.large}' } },
        });
      }),
    );
    expect(scene.mock.lastCall?.[0].node.components.transform.width).toBe(135);
    expect(field.mock.lastCall?.[0]).toEqual({ source: '{spacing.large}' });
    expect(unavailable).not.toHaveBeenCalled();
    // A Token source reads the Token store, never another node.
    scene.mockClear();
    act(() => graph.updateComponent(peer.id, 'appearance', { opacity: 0.4 }));
    expect(scene).not.toHaveBeenCalled();
    const x = scene.mock.lastCall?.[0].worldAffine.tx;
    act(() =>
      graph.updateComponent(frame.id, 'transform', { rotation: 0, x: 225 }),
    );
    expect(scene.mock.lastCall?.[0].worldAffine).not.toBeUndefined();
    expect(scene.mock.lastCall?.[0].worldAffine.tx).not.toBe(x);
    act(() => graph.updateComponent(leaf.id, 'valueSources', { sources: {} }));
    expect(field.mock.lastCall?.[0]).toBeUndefined();
  } finally {
    await mounted.close();
  }
});
