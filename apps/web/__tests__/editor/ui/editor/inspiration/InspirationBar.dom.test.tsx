/**
 * InspirationBar — the floating canvas chrome for the inspiration phase.
 *
 * - Inactive session → bar does not render.
 * - Active session → bar renders the label + a "Gotowe" button.
 * - Clicking "Gotowe" → runs the teardown close (chosen kept, rest removed,
 *   repositioned to baseX) and resets the session store (`active === false`).
 */
import { describe, expect, it, afterEach } from 'vitest';
import React from 'react';
import { cleanup, screen, waitFor } from '@testing-library/react';
import { createNode } from '@repo/engine/nodes';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { useInspirationStore } from '@/features/editor/core/stores/inspiration';
import { InspirationBar } from '@/features/editor/ui/editor/inspiration/InspirationBar';
import { renderWithDoc } from '../../../../_test-utils';

describe('InspirationBar', () => {
  afterEach(() => {
    cleanup();
    useInspirationStore.getState().close();
  });

  it('does not render when the inspiration session is inactive', async () => {
    await renderWithDoc(<InspirationBar />);
    expect(screen.queryByRole('button', { name: 'Gotowe' })).toBeNull();
  });

  it('renders the label + a "Gotowe" button when the session is active', async () => {
    await renderWithDoc(<InspirationBar />);

    useInspirationStore.getState().open({ proposalIds: ['a', 'b'], chosenId: 'a', baseX: 0 });

    expect(await screen.findByText(/Faza inspiracji/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Gotowe' })).toBeTruthy();
  });

  it('clicking "Gotowe" runs teardown and resets the session', async () => {
    const { doc, user } = await renderWithDoc(<InspirationBar />, {
      setup: (doc) => {
        const page = doc.getPages()[0]!;
        attachSceneGraph(page.sceneGraph);
        const a = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100 } });
        a.id = 'a';
        const b = createNode('frame', { transform: { x: 200, y: 0, width: 100, height: 100 } });
        b.id = 'b';
        page.sceneGraph.addNode(a);
        page.sceneGraph.addNode(b);
      },
    });
    setCurrentDoc(doc);

    useInspirationStore.getState().open({ proposalIds: ['a', 'b'], chosenId: 'a', baseX: 50 });

    const button = await screen.findByRole('button', { name: 'Gotowe' });
    await user.click(button);

    await waitFor(() => expect(useInspirationStore.getState().active).toBe(false));

    const page = doc.getPages()[0]!;
    // Chosen kept + repositioned, non-chosen removed.
    expect(page.sceneGraph.getNode('a')?.components.transform?.x).toBe(50);
    expect(page.sceneGraph.getNode('b')).toBeUndefined();
  });
});
