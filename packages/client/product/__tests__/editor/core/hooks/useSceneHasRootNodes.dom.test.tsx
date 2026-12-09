import { act } from '@testing-library/react';
import { expect, it } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import { useSceneHasRootNodes } from '@/features/editor/core/hooks/useSceneHasRootNodes';
import { renderEditorFixture } from './_editorFixture';

it('updates root emptiness without re-rendering consumers while the scene stays non-empty', async () => {
  const renders: boolean[] = [];
  function RootPresence() {
    renders.push(useSceneHasRootNodes());
    return null;
  }

  const editor = await renderEditorFixture(<RootPresence />, { nodes: [] });
  try {
    expect(renders.at(-1)).toBe(false);
    act(() => {
      editor.graph.addNode({ ...createTestNode('frame'), id: 'a' });
    });
    expect(renders.at(-1)).toBe(true);
    const withFirstRoot = renders.length;
    act(() => {
      editor.graph.addNode({ ...createTestNode('frame'), id: 'b' });
    });
    act(() => {
      editor.graph.removeNode('a');
    });
    expect(renders).toHaveLength(withFirstRoot);
    act(() => {
      editor.graph.removeNode('b');
    });
    expect(renders.at(-1)).toBe(false);
  } finally {
    await editor.close();
  }
});
