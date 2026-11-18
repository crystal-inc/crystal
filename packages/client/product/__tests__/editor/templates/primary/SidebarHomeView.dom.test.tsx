import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import { useCanvasTokensStore } from '@/features/editor/core/stores/canvasTokens';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { CONTROL_HEIGHT } from '@/shared/app-shell/metrics';
import { SidebarHomeView } from '@/features/editor/templates/primary/SidebarHomeView';
import { renderWithProductData } from '../../../_test-utils';
import {
  createFakeAgentSessionService,
  SCRIPTED_MODEL,
} from '../../../features/agent/_fakeAgentSessionService';
import { agentQueryKeys } from '@/features/agent/queries/queryKeys';
import { WorkSpaceHarness, WorkSpaceProbe } from './_workSpaceHarness';

// Sidebar rendering is exercised without a document-sync runtime. The readiness
// barrier itself is covered by WorkSpaceContext.dom.test.tsx.
vi.mock(
  '@/features/editor/core/workspace/documentSync/DocumentSyncProvider',
  () => ({
    useDocumentSync: () => null,
  }),
);

function Harness({ mode }: { mode?: 'page' | 'space' }) {
  return (
    <WorkSpaceHarness>
      <SidebarHomeView mode={mode} />
      <WorkSpaceProbe />
    </WorkSpaceHarness>
  );
}

function renderView(
  options: { layers?: boolean; mode?: 'page' | 'space'; models?: [] } = {},
) {
  const fake = createFakeAgentSessionService(
    options.models ? { models: options.models } : {},
  );
  return renderWithProductData(<Harness mode={options.mode} />, {
    agentService: fake.service,
    setup: (doc) => {
      const page = doc.getPages()[0]!;
      attachSceneGraph(page.sceneGraph);
      if (options.layers)
        page.sceneGraph.addNode({ ...createTestNode('rect'), name: 'Rect A' });
    },
  }).then((result) => ({ ...result, fake }));
}

afterEach(() => {
  cleanup();
  useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
  useCanvasTokensStore.setState({ requested: false });
  window.localStorage.removeItem('editor:canvasTokensRequested');
});

describe('editor sidebar', () => {
  it('keeps the open Layers heading compact until the canvas has a layer', async () => {
    const { doc } = await renderView();
    const graph = doc.getPages()[0]!.sceneGraph;
    const card = screen.getByRole('region', { name: 'Layers' });
    const region = card.parentElement!;
    const heading = within(card).getByRole('button', { name: 'Layers' });

    expect(heading.getAttribute('aria-expanded')).toBe('true');
    expect(heading.style.height).toBe(`${CONTROL_HEIGHT}px`);
    expect(region.style.width).toBe('fit-content');
    expect(within(region).queryAllByRole('separator')).toHaveLength(0);

    const layer = { ...createTestNode('rect'), name: 'First layer' };
    act(() => graph.addNode(layer));
    expect(await within(card).findByText('First layer')).toBeTruthy();
    expect(heading.style.height).toBe('');
    expect(region.style.width).toMatch(/^\d+px$/);
    expect(within(region).getAllByRole('separator')).toHaveLength(2);

    act(() => graph.removeNode(layer.id));
    expect(within(card).queryByText('First layer')).toBeNull();
    expect(heading.getAttribute('aria-expanded')).toBe('true');
    expect(heading.style.height).toBe(`${CONTROL_HEIGHT}px`);
    expect(region.style.width).toBe('fit-content');
    expect(within(region).queryAllByRole('separator')).toHaveLength(0);
  });

  it('offers no New chat on the canvas: chats start from the Agents panel', async () => {
    const { fake } = await renderView();
    await waitFor(() => expect(fake.service.listModels).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: 'New chat' })).toBeNull();
    // Tokens open from the titlebar now, not from a row on the canvas.
    expect(screen.queryByRole('button', { name: 'Tokens' })).toBeNull();
  });

  it.each(['page', 'space'] as const)(
    'keeps task history out of the canvas sidebar (%s)',
    async (mode) => {
      const { doc, fake, queryClient } = await renderView({
        layers: true,
        mode,
      });
      await waitFor(() => expect(fake.service.listSessions).toHaveBeenCalled());
      fake.setSessions([
        {
          sessionId: 's1',
          documentId: doc.id,
          model: { id: SCRIPTED_MODEL.id, executionLocation: 'crystal' },
          title: 'Make a hero',
          lastTurn: null,
          createdAt: new Date(0).toISOString(),
        },
      ]);
      await act(async () => {
        await queryClient.refetchQueries({
          queryKey: agentQueryKeys.sessions(doc.id),
        });
      });
      expect(screen.queryByText('Make a hero')).toBeNull();
      expect(screen.queryByRole('heading', { name: 'Tasks' })).toBeNull();
      // The fixture only supplies the Main page; a Space needs a visible canvas.
      expect(screen.queryByRole('heading', { name: 'Layers' }) !== null).toBe(
        mode === 'page',
      );
    },
  );

  it('keeps the Layers heading plain with one canvas on screen', async () => {
    const { doc } = await renderView({ layers: true });
    act(() =>
      useActivePageStore.setState({ activePageId: doc.getPages()[0]!.id }),
    );
    expect(await screen.findByRole('heading', { name: 'Layers' })).toBeTruthy();
    expect(
      screen.queryByRole('combobox', {
        name: 'Filter layers by code sync status',
      }),
    ).toBeNull();
    useActivePageStore.setState({ activePageId: null });
  });
});
