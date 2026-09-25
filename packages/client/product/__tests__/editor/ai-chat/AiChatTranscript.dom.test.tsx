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
  it('formats assistant answers while preserving the user prompt as written', async () => {
    await renderWithDoc(
      <AiChatTranscript
        items={[
          {
            kind: 'message',
            id: 'prompt',
            role: 'user',
            content: 'Make it **cinematic**',
          },
          {
            kind: 'message',
            id: 'answer',
            role: 'assistant',
            content:
              '### A cinematic starting point\n\nThe **hero** is ready.\n\n- Featured title\n- Content rows\n\n[Reference](https://example.com)\n\n[Unsafe](javascript:alert(1))\n\n<button>Injected control</button>',
          },
        ]}
        nodeLabel={() => 'Agent'}
        onOpenNode={vi.fn()}
      />,
    );

    expect(screen.getByText('Make it **cinematic**')).toBeTruthy();
    expect(
      screen.getByRole('heading', { name: 'A cinematic starting point' }),
    ).toBeTruthy();
    expect(screen.getByText('hero').tagName).toBe('STRONG');
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(
      screen.getByRole('link', { name: 'Reference' }).getAttribute('href'),
    ).toBe('https://example.com');
    expect(screen.getByText('Unsafe').getAttribute('href')).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Injected control' }),
    ).toBeNull();
  });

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
    expect(screen.queryByText('Tool: private-server/private-tool')).toBeNull();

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

it('keeps completed gray progress between commentary and the final answer', async () => {
  const view = await renderWithDoc(
    <AiChatTranscript
      items={[
        {
          kind: 'message',
          id: 'start',
          role: 'assistant',
          content: 'Starting the design.',
        },
        {
          kind: 'activity',
          id: 'planning',
          label: 'Planning the layout',
          status: 'completed',
          rootProgress: true,
        },
        {
          kind: 'message',
          id: 'middle',
          role: 'assistant',
          content: 'The layout is ready.',
        },
        {
          kind: 'activity',
          id: 'polishing',
          label: 'Polishing the design',
          status: 'completed',
          rootProgress: true,
        },
        {
          kind: 'message',
          id: 'final',
          role: 'assistant',
          content: 'Here is the final design.',
        },
      ]}
      nodeLabel={() => 'Agent'}
      onOpenNode={vi.fn()}
    />,
  );
  const rows = view.container.querySelectorAll('[data-transcript-item-id]');
  expect(
    [...rows].map((row) => row.getAttribute('data-transcript-item-id')),
  ).toEqual(['start', 'planning', 'middle', 'polishing', 'final']);
  const planning = screen.getByText('Planning the layout').closest('details');
  const polishing = screen.getByText('Polishing the design').closest('details');
  expect(planning?.open).toBe(false);
  expect(polishing?.open).toBe(false);
  expect(planning).not.toBe(polishing);
});

it('inserts the design review before the final answer and breaks the connector at the next user turn', async () => {
  const view = await renderWithDoc(
    <AiChatTranscript
      nodeLabel={() => 'Agent'}
      onOpenNode={vi.fn()}
      items={[
        {
          kind: 'message',
          id: 'comment',
          role: 'assistant',
          content: 'Starting the design',
        },
        {
          kind: 'message',
          id: 'answer',
          role: 'assistant',
          content: 'Design completed',
        },
        {
          kind: 'message',
          id: 'follow-up',
          role: 'user',
          content: 'Make another design',
        },
      ]}
      reviewBeforeItemId='answer'
      review={<p>Canvas progress</p>}
    />,
  );
  const comment = screen.getByText('Starting the design');
  const progress = screen.getByText('Canvas progress');
  const answer = screen.getByText('Design completed');
  expect(
    comment.compareDocumentPosition(progress) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(
    progress.compareDocumentPosition(answer) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(comment.closest('[data-timeline-connected]')).toBeTruthy();
  expect(progress.closest('[data-timeline-connected]')).toBeTruthy();
  expect(answer.closest('[data-timeline-connected]')).toBeNull();
  expect(
    view.container.querySelectorAll('[data-timeline-connected]'),
  ).toHaveLength(2);
});

it('adds one completion branch below the final answer only after the run completes', async () => {
  const items = [
    {
      kind: 'message',
      id: 'answer',
      role: 'assistant',
      content: 'The design is ready.',
    },
  ] as const;
  const props = { items, nodeLabel: () => 'Agent', onOpenNode: vi.fn() };
  const view = await renderWithDoc(
    <AiChatTranscript
      {...props}
      runTiming={{ timing: { startedAt: 0 }, status: 'working' }}
    />,
  );
  expect(
    screen.queryByRole('status', { name: 'Response complete' }),
  ).toBeNull();
  view.rerender(
    <AiChatTranscript
      {...props}
      runTiming={{
        timing: { startedAt: 0, endedAt: 8000 },
        status: 'completed',
      }}
    />,
  );
  const done = screen.getByRole('status', { name: 'Response complete' });
  expect(done.textContent).toBe('Done');
  expect(
    screen.getByText('The design is ready.').compareDocumentPosition(done) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(done.closest('[data-timeline-connected]')).toBeNull();
  view.rerender(
    <AiChatTranscript
      {...props}
      runTiming={{ timing: { startedAt: 0, endedAt: 8000 }, status: 'stopped' }}
    />,
  );
  expect(
    screen.queryByRole('status', { name: 'Response complete' }),
  ).toBeNull();
});

it('retains one completion branch for a saved turn before the next unfinished turn', async () => {
  const localMessages = [
    {
      id: 'commentary',
      turnId: 'first-turn',
      role: 'assistant',
      content: 'Building the page.',
      turnCompleted: true,
    },
    {
      id: 'answer',
      turnId: 'first-turn',
      role: 'assistant',
      content: 'The page is ready.',
      turnCompleted: true,
    },
    {
      id: 'request',
      turnId: 'next-turn',
      role: 'user',
      content: 'Add another page.',
    },
    {
      id: 'next-commentary',
      turnId: 'next-turn',
      role: 'assistant',
      content: 'Starting the next page.',
      turnCompleted: false,
    },
  ] as const;
  await renderWithDoc(
    <AiChatTranscript
      items={localMessages.map((message) => ({ ...message, kind: 'message' }))}
      localMessages={localMessages}
      nodeLabel={() => 'Agent'}
      onOpenNode={vi.fn()}
      completed={false}
    />,
  );
  const done = screen.getByRole('status', { name: 'Response complete' });
  expect(
    screen.getByText('The page is ready.').compareDocumentPosition(done) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(
    done.compareDocumentPosition(screen.getByText('Add another page.')) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
});
