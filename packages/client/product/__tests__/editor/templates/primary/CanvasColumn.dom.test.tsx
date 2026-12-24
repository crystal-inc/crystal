import { act, cleanup, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentChildItem } from '@/features/agent/domain/agentTimeline';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { useEditorChromeStore } from '@/features/editor/core/stores/editorChrome';
import { CanvasColumn } from '@/features/editor/templates/primary/CanvasColumn';
import { useAppShellRightOverlayPanelController } from '@/shared/app-shell';
import { renderWithProductData } from '../../../_test-utils';
import {
  createFakeAgentSessionService,
  SCRIPTED_MODEL,
} from '../../../features/agent/_fakeAgentSessionService';
import { WorkSpaceHarness, WorkSpaceProbe } from './_workSpaceHarness';

const agents = vi.hoisted(() => ({
  children: [] as unknown[],
  reveal: vi.fn((frameId: string) => frameId !== 'gone'),
  notify: vi.fn(),
}));

vi.mock('@/features/agent/hooks/useAgentTimeline', () => ({
  useAgentTimeline: (sessionId: string) => ({
    timeline: {
      turns: [
        { items: [{ kind: 'child', childSessionId: 'old', name: 'Earlier' }] },
        { items: sessionId === 's1' ? agents.children : [] },
      ],
    },
  }),
}));
vi.mock('@/features/agent/hooks/useRevealAgentFrame', () => ({
  useRevealAgentFrame: () => agents.reveal,
}));
vi.mock('@repo/ui-kit/feedback/notify', () => ({ notify: agents.notify }));
vi.mock('@/features/editor/templates/primary/Inspector', () => ({
  InspectorContent: () => <div>Inspector content</div>,
}));

const child = (
  over: Partial<AgentChildItem> & { childSessionId: string },
): Partial<AgentChildItem> => ({
  kind: 'child',
  name: null,
  index: 0,
  brief: null,
  frameId: 'frame',
  done: false,
  status: 'running',
  ...over,
});

function Column({ inspecting }: { inspecting: boolean }) {
  const panel = useAppShellRightOverlayPanelController();
  return <CanvasColumn panel={panel} inspecting={inspecting} />;
}

async function renderColumn({ inspecting = false, running = true } = {}) {
  const fake = createFakeAgentSessionService();
  return renderWithProductData(
    <WorkSpaceHarness>
      <Column inspecting={inspecting} />
      <WorkSpaceProbe />
    </WorkSpaceHarness>,
    {
      agentService: fake.service,
      setup(doc) {
        act(() =>
          useActivePageStore
            .getState()
            .setActivePageId(doc.getUserPages()[0]!.id),
        );
        fake.setSessions(
          ['Landing page', 'Finished chat'].map((title, index) => ({
            sessionId: `s${index + 1}`,
            documentId: doc.id,
            model: { id: SCRIPTED_MODEL.id, executionLocation: 'crystal' },
            title,
            lastTurn:
              running && index === 0
                ? { turnId: 't1', status: 'running' as const }
                : null,
            createdAt: new Date(0).toISOString(),
          })),
        );
      },
    },
  );
}

const card = (name: 'Agents' | 'Canvas') =>
  screen.queryByRole('region', { name });

afterEach(() => {
  cleanup();
  localStorage.clear();
  agents.children = [];
  vi.clearAllMocks();
  act(() => {
    useActivePageStore.setState({ activePageId: null });
    useEditorChromeStore
      .getState()
      .update({ headerOpen: true, canvasOptionsOpen: false });
  });
});

describe('CanvasColumn', () => {
  it('lists the chats at work with the subagents of their current turn', async () => {
    agents.children = [
      child({ childSessionId: 'c1', name: 'Hero section' }),
      child({
        childSessionId: 'c2',
        index: 1,
        done: true,
        status: 'completed',
      }),
      child({ childSessionId: 'c3', index: 2, done: true, status: 'failed' }),
    ];
    const { user } = await renderColumn();
    const chat = await screen.findByRole('button', {
      name: 'Landing page Working',
    });
    expect(screen.queryByRole('button', { name: 'Finished chat' })).toBeNull();
    const subagents = within(
      screen.getByRole('list', { name: 'Subagents of Landing page' }),
    ).getAllByRole('button');
    expect(subagents.map((row) => row.textContent)).toEqual([
      'Hero section Working',
      'Subagent 2 Done',
      'Subagent 3 Not finished',
    ]);
    expect(
      screen.getByRole('list', { name: 'Agents at work' }).textContent,
    ).toContain('Hero section');
    expect(
      screen.getByRole('heading', { name: 'Agents at work' }),
    ).toBeTruthy();

    await user.click(chat);
    expect(screen.getByLabelText('Workspace view').textContent).toBe('chat:s1');
  });

  it('folds the agents at work away under their heading', async () => {
    const { user } = await renderColumn();
    await screen.findByRole('button', { name: 'Landing page Working' });
    const heading = screen.getByRole('button', { name: 'Agents at work' });
    await user.click(heading);
    expect(heading.getAttribute('aria-expanded')).toBe('false');
    expect(
      screen.queryByRole('button', { name: 'Landing page Working' }),
    ).toBeNull();
  });

  it('leads from a subagent to its frame, and says when the frame is gone', async () => {
    agents.children = [
      child({ childSessionId: 'c1', name: 'Hero' }),
      child({ childSessionId: 'c2', name: 'Footer', frameId: 'gone' }),
      child({ childSessionId: 'c3', name: 'Waiting', frameId: null }),
    ];
    const { user } = await renderColumn();
    await user.click(
      await screen.findByRole('button', { name: 'Hero Working' }),
    );
    expect(agents.reveal).toHaveBeenCalledExactlyOnceWith('frame');
    expect(agents.notify).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Footer Working' }));
    expect(agents.notify).toHaveBeenCalledOnce();
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Waiting Working' })
        .disabled,
    ).toBe(true);
  });

  it('gives the canvas options up for the inspector, and goes with nothing at work', async () => {
    await renderColumn({ inspecting: true });
    await screen.findByRole('button', { name: 'Landing page Working' });
    expect(screen.getByText('Inspector content')).toBeTruthy();
    expect(card('Agents')).toBeTruthy();
    expect(card('Canvas')).toBeNull();
    cleanup();

    await renderColumn({ inspecting: true, running: false });
    expect(card('Agents')).toBeNull();
    expect(card('Canvas')).toBeNull();
    cleanup();

    await renderColumn({ running: false });
    expect(card('Agents')).toBeNull();
    expect(card('Canvas')).toBeTruthy();
  });

  it('edits the page’s canvas color and dismisses the picker first', async () => {
    const { doc, user } = await renderColumn({ running: false });
    await user.click(screen.getByRole('button', { name: 'Canvas' }));
    await user.click(screen.getByRole('button', { name: /^Canvas color/ }));
    const hex = screen.getByRole('textbox', { name: 'Hex color' });
    await user.clear(hex);
    await user.type(hex, '#336699');
    await user.tab();
    const page = doc.getUserPages()[0]!;
    expect(doc.getPage(page.id)?.canvasBackground?.color).toBe('#336699');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('textbox', { name: 'Hex color' })).toBeNull();
    expect(card('Canvas')).toBeTruthy();
  });
});
