import { act, screen } from '@testing-library/react';
import { nodeSceneTarget } from '@repo/engine/scene';
import { createTestNode } from '@repo/engine/testing';
import { expect, it, vi } from 'vitest';
import { useSelectionName } from '@/features/editor/core/hooks/useSelectionName';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { renderEditorFixture } from './_editorFixture';

function Probe({ onRender }: { onRender?: () => void }) {
  onRender?.();
  return <output>{useSelectionName() ?? 'nothing'}</output>;
}

const nodes = [
  { ...createTestNode('rect'), id: 'card', name: 'Card' },
  { ...createTestNode('rect'), id: 'badge', name: 'Badge' },
];

it('names the selected layer, follows its name, and counts several', async () => {
  const fixture = await renderEditorFixture(<Probe />, {
    nodes,
    ids: ['card'],
  });
  const name = () => screen.getByRole('status').textContent;
  expect(name()).toBe('Card');

  act(() => fixture.graph.updateNode('card', { name: 'Hero card' }));
  expect(name()).toBe('Hero card');

  const select = (ids: string[]) =>
    act(() =>
      useSelectionStore.getState().setSelection(ids.map(nodeSceneTarget)),
    );
  select(['card', 'badge']);
  expect(name()).toBe('2 layers');
  select([]);
  expect(name()).toBe('nothing');
  await fixture.close();
});

it('does not re-render while the layer moves', async () => {
  const onRender = vi.fn();
  const fixture = await renderEditorFixture(<Probe onRender={onRender} />, {
    nodes,
    ids: ['card'],
  });
  onRender.mockClear();
  act(() =>
    fixture.graph.updateComponent('card', 'transform', { x: 240, y: 80 }),
  );
  expect(onRender).not.toHaveBeenCalled();
  await fixture.close();
});
