import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import { useCanvasTokensStore } from '@/features/editor/core/stores/canvasTokens';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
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
  it('opens a new server chat draft from the workspace action', async () => {
    const { user } = await renderView();
    const button = screen.getByRole<HTMLButtonElement>('button', {
      name: 'New chat',
    });
    await waitFor(() => expect(button.disabled).toBe(false));
    await user.click(button);
    expect(
      screen.getByRole('status', { name: 'Workspace view' }).textContent,
    ).toBe('new-chat');
  });

  it('disables new chat when no model is available', async () => {
    await renderView({ models: [] });
    await waitFor(() =>
      expect(
        screen.getByRole<HTMLButtonElement>('button', { name: 'New chat' })
          .disabled,
      ).toBe(true),
    );
  });

  it.each(['page', 'space'] as const)(
    'places task history above layers only on Page (%s)',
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
      if (mode === 'page') {
        expect(screen.getByText('Make a hero')).toBeTruthy();
        expect(screen.getByRole('heading', { name: 'Tasks' })).toBeTruthy();
        expect(screen.getByRole('heading', { name: 'Layers' })).toBeTruthy();
      } else {
        expect(screen.queryByText('Make a hero')).toBeNull();
        expect(screen.queryByRole('heading', { name: 'Tasks' })).toBeNull();
      }
    },
  );

  it('keeps the Layers heading plain with one canvas on screen', async () => {
    const { doc } = await renderView({ layers: true });
    act(() =>
      useActivePageStore.setState({ activePageId: doc.getPages()[0]!.id }),
    );
    expect(await screen.findByRole('heading', { name: 'Layers' })).toBeTruthy();
    useActivePageStore.setState({ activePageId: null });
  });

  it('toggles Tokens in the same workspace slot', async () => {
    const { user } = await renderView();
    await user.click(screen.getByRole('button', { name: 'Tokens' }));
    expect(screen.getByRole('status', { name: 'Panel open' }).textContent).toBe(
      'true',
    );
    await user.click(screen.getByRole('button', { name: 'Tokens' }));
    expect(screen.getByRole('status', { name: 'Panel open' }).textContent).toBe(
      'false',
    );
  });
});
