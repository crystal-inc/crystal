import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { createTestNode } from '@repo/engine/testing';
import { LocalScene } from '@repo/engine/scene';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { setCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import { LayoutSection } from '@/features/editor/ui/properties/sections/LayoutSection';
import { PropertyPanelSelectionHarness } from '@test/_sceneTargetTestUtils';
import { renderWithDoc } from '../../../../_test-utils';

afterEach(() => {
  setCurrentLocalScene(null);
  cleanup();
});

async function renderSize(ids: readonly string[]) {
  return renderWithDoc(
    <PropertyPanelSelectionHarness ids={[...ids]} component={LayoutSection} />,
    {
      setup: (doc) => {
        const graph = doc.getPages()[0]!.sceneGraph;
        graph.addNode({
          ...createTestNode('rect', {
            transform: { x: 0, y: 0, width: 200, height: 100, rotation: 0 },
          }),
          id: 'wide',
        });
        graph.addNode({
          ...createTestNode('rect', {
            transform: { x: 0, y: 200, width: 50, height: 100, rotation: 0 },
          }),
          id: 'tall',
        });
        attachSceneGraph(graph);
        // The editor always has one; a live edit previews through it.
        setCurrentLocalScene(new LocalScene(graph));
      },
    },
  );
}

async function typeInto(
  rendered: Awaited<ReturnType<typeof renderSize>>,
  label: 'Width' | 'Height',
  text: string,
) {
  const input = screen.getByLabelText(label) as HTMLInputElement;
  await rendered.user.click(input);
  await act(
    () =>
      new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
  );
  await rendered.user.clear(input);
  await rendered.user.type(input, text);
  await rendered.user.keyboard('{Enter}');
}

const size = (rendered: Awaited<ReturnType<typeof renderSize>>, id: string) => {
  const transform = rendered.doc.getPages()[0]!.sceneGraph.getNode(id)!
    .components.transform;
  return { width: transform.width, height: transform.height };
};

describe('Layout section: aspect ratio lock', () => {
  it('keeps unlocked width independent and locks either edit axis in the same sidebar', async () => {
    const rendered = await renderSize(['wide']);
    const lock = screen.getByRole('button', { name: 'Lock aspect ratio' });
    expect(lock.getAttribute('aria-pressed')).toBe('false');

    await typeInto(rendered, 'Width', '400');

    await waitFor(() =>
      expect(size(rendered, 'wide')).toEqual({ width: 400, height: 100 }),
    );

    act(() => rendered.doc.undo.undo());
    await waitFor(() =>
      expect(size(rendered, 'wide')).toEqual({ width: 200, height: 100 }),
    );
    expect(lock.getAttribute('aria-pressed')).toBe('false');
    await rendered.user.click(lock);
    expect(lock.getAttribute('aria-pressed')).toBe('true');
    const undoBefore = rendered.doc.undo.undoStackLength;

    await typeInto(rendered, 'Width', '400');
    await waitFor(() =>
      expect(size(rendered, 'wide')).toEqual({ width: 400, height: 200 }),
    );
    expect(rendered.doc.undo.undoStackLength).toBe(undoBefore + 1);

    await typeInto(rendered, 'Height', '50');
    await waitFor(() =>
      expect(size(rendered, 'wide')).toEqual({ width: 100, height: 50 }),
    );
  });

  it('keeps each element its own ratio across a multi-selection', async () => {
    const rendered = await renderSize(['wide', 'tall']);
    await rendered.user.click(
      screen.getByRole('button', { name: 'Lock aspect ratio' }),
    );

    await typeInto(rendered, 'Height', '200');

    await waitFor(() => {
      expect(size(rendered, 'wide')).toEqual({ width: 400, height: 200 });
      expect(size(rendered, 'tall')).toEqual({ width: 100, height: 200 });
    });
  });
});
