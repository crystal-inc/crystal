import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentRunProjection } from '@/features/ai-agent/agentRunState';
import { AiChatTranscript } from '@/features/editor/ai-chat/AiChatTranscript';
import { renderWithDoc } from '../../_test-utils';

afterEach(cleanup);

const DELEGATION = [
  {
    kind: 'delegation' as const,
    id: 'canvas-delegation',
    childNodeIds: ['canvas-child'],
    label: 'Canvas work',
    status: 'in-progress' as const,
  },
];

function canvasNodes(
  transcript: AgentRunProjection['nodes'][string]['transcript'],
  options: Readonly<{
    label?: string;
    workKind?: 'canvas';
  }> = {},
): AgentRunProjection['nodes'] {
  return {
    'canvas-child': {
      id: 'canvas-child',
      parentId: 'root',
      label: options.label ?? 'Canvas child',
      status: 'running',
      ...(options.workKind ? { workKind: options.workKind } : {}),
      capabilities: { directInput: false, targetedStop: true },
      transcript,
      transcriptTurnIdByItemId: {},
    },
  };
}

describe('AiChatTranscript', () => {
  it('derives only the newest safe child progress and normalizes it for display', async () => {
    const onOpenNode = vi.fn();
    const view = await renderWithDoc(
      <AiChatTranscript
        items={DELEGATION}
        nodeLabel={() => 'Canvas child'}
        onOpenNode={onOpenNode}
        nodes={canvasNodes([
          {
            kind: 'message',
            id: 'user-message',
            role: 'user',
            content: 'Do not expose this user input',
          },
          {
            kind: 'message',
            id: 'assistant-message',
            role: 'assistant',
            content: 'Building the hero section',
          },
          {
            kind: 'activity',
            id: 'completed-tool',
            label: 'Completed tool output must stay hidden',
            status: 'completed',
          },
          {
            kind: 'activity',
            id: 'active-progress',
            label: '  Adding\n   title cards  ',
            status: 'in-progress',
            rootProgress: true,
          },
          {
            kind: 'activity',
            id: 'unsafe-command',
            label: 'Command: print secrets',
            status: 'in-progress',
          },
          {
            kind: 'activity',
            id: 'unsafe-search',
            label: 'Search: private query',
            status: 'in-progress',
          },
          {
            kind: 'activity',
            id: 'unsafe-reasoning',
            label: 'Reasoning',
            status: 'in-progress',
          },
          {
            kind: 'activity',
            id: 'unsafe-tool',
            label: 'Tool: private-server/private-tool',
            status: 'in-progress',
          },
        ])}
      />,
    );

    expect(screen.getByText('Adding title cards')).toBeTruthy();
    expect(screen.queryByText('Do not expose this user input')).toBeNull();
    expect(
      screen.queryByText('Completed tool output must stay hidden'),
    ).toBeNull();
    expect(screen.queryByText('Command: print secrets')).toBeNull();
    expect(screen.queryByText('Search: private query')).toBeNull();
    expect(screen.queryByText('Reasoning')).toBeNull();
    expect(
      screen.queryByText('Tool: private-server/private-tool'),
    ).toBeNull();

    view.rerender(
      <AiChatTranscript
        items={DELEGATION}
        nodeLabel={() => 'Canvas child'}
        onOpenNode={onOpenNode}
        nodes={canvasNodes([
          {
            kind: 'activity',
            id: 'active-progress',
            label: 'Adding title cards',
            status: 'completed',
          },
          {
            kind: 'message',
            id: 'later-assistant-message',
            role: 'assistant',
            content: '  Polishing\n  the   final rail ',
          },
        ])}
      />,
    );

    expect(screen.getByText('Polishing the final rail')).toBeTruthy();
    expect(screen.queryByText('Adding title cards')).toBeNull();
  });

  it('uses the canvas fallback and a friendly label only for marked canvas work', async () => {
    await renderWithDoc(
      <AiChatTranscript
        items={DELEGATION}
        nodeLabel={() => 'Canvas child'}
        onOpenNode={vi.fn()}
        nodes={canvasNodes([], {
          label: '/root/netflix_canvas',
          workKind: 'canvas',
        })}
      />,
    );

    expect(screen.getByText('Working on the canvas')).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Open Canvas work' }),
    ).toBeTruthy();
    expect(screen.queryByText('/root/netflix_canvas')).toBeNull();
  });

  it('reserves canvas labels for marked work and keeps ordinary labels neutral', async () => {
    const view = await renderWithDoc(
      <AiChatTranscript
        items={[{ ...DELEGATION[0]!, label: '   ' }]}
        nodeLabel={() => '   '}
        onOpenNode={vi.fn()}
        nodes={canvasNodes([], { label: '   ' })}
      />,
    );

    expect(screen.queryByText('Working on the canvas')).toBeNull();
    expect(screen.getByRole('button', { name: 'Open Agent' })).toBeTruthy();
    expect(screen.queryByText('Canvas work')).toBeNull();

    view.rerender(
      <AiChatTranscript
        items={[{ ...DELEGATION[0]!, label: '   ' }]}
        nodeLabel={() => '   '}
        onOpenNode={vi.fn()}
        nodes={canvasNodes([], { label: '   ', workKind: 'canvas' })}
      />,
    );

    expect(screen.getByText('Working on the canvas')).toBeTruthy();
    expect(screen.getByText('Canvas work')).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Open Canvas work' }),
    ).toBeTruthy();

    view.rerender(
      <AiChatTranscript
        items={DELEGATION}
        nodeLabel={() => 'Resolved child'}
        onOpenNode={vi.fn()}
        nodes={canvasNodes([], { label: 'Research child' })}
      />,
    );

    expect(screen.getByText('Research child')).toBeTruthy();
    expect(screen.queryByText('Canvas work')).toBeNull();
    expect(screen.queryByText('Working on the canvas')).toBeNull();
  });
});
