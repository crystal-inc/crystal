import { useState } from 'react';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { AgentTimelineEventPayload } from '@/features/agent/domain/agentTimeline';
import {
  EMPTY_AGENT_TIMELINE,
  foldAgentEvents,
} from '@/features/agent/domain/agentTimeline';
import { buildAgentChatView } from '@/features/agent/domain/agentChatView';
import {
  AgentChat,
  type AgentChatContextValue,
} from '@/features/editor/ui/agent-chat';
import { RouterProvider } from '@/navigation/RouterProvider';

const drawn = vi.hoisted(() => ({ requests: [] as string[], rows: 0 }));

vi.mock('@/features/editor/ui/agent-chat/AgentUserMessageText', () => ({
  AgentUserMessageText: ({ text }: { text: string }) => {
    drawn.requests.push(text);
    return <p>{text}</p>;
  },
}));
vi.mock(
  '@/features/editor/ui/agent-chat/AgentChatToolRow',
  async (original) => {
    const real =
      await original<
        typeof import('@/features/editor/ui/agent-chat/AgentChatToolRow')
      >();
    return {
      ...real,
      AgentChatToolRow: (
        props: Parameters<typeof real.AgentChatToolRow>[0],
      ) => {
        drawn.rows++;
        return real.AgentChatToolRow(props);
      },
    };
  },
);

const TURNS = 12;

function turnEvents(index: number, last: boolean): AgentTimelineEventPayload[] {
  return [
    {
      kind: 'turn.queued',
      ordinal: index,
      text: `Request ${index}`,
      attachmentIds: [],
    },
    { kind: 'turn.started', ordinal: index },
    ...(['read', 'look'] as const).flatMap(
      (name, step): AgentTimelineEventPayload[] => [
        {
          kind: 'tool.started',
          step,
          toolCallId: `c${index}-${step}`,
          name,
          subject: 'Hero',
          count: 1,
        },
        {
          kind: 'tool.completed',
          toolCallId: `c${index}-${step}`,
          name,
          subject: 'Hero',
          count: 1,
          changedIds: [],
          lint: null,
        },
      ],
    ),
    ...(last
      ? []
      : ([
          { kind: 'message.completed', step: 9, text: `Answer ${index}` },
          { kind: 'turn.completed' },
        ] as AgentTimelineEventPayload[])),
  ];
}

let seq = 0;
const event = (turnId: string, payload: AgentTimelineEventPayload) => ({
  seq: ++seq,
  turnId,
  sessionPath: [],
  createdAt: '2026-01-01T00:00:00.000Z',
  payload,
});

function conversation(turns: number) {
  return foldAgentEvents(
    EMPTY_AGENT_TIMELINE,
    Array.from({ length: turns }, (_, index) =>
      turnEvents(index, index === turns - 1).map((payload) =>
        event(`t${index}`, payload),
      ),
    ).flat(),
  );
}

const view = (timeline: ReturnType<typeof conversation>) =>
  buildAgentChatView({ timeline, pending: [] });

function renderChat(turns = TURNS) {
  let timeline = conversation(turns);
  const renderLookImage = (ref: string) => <span>{ref}</span>;
  // As the panel's hook answers: its actions close over the draft and the live turn.
  const actions = () =>
    new Proxy({} as AgentChatContextValue['actions'], { get: () => vi.fn() });
  let update!: (state: Partial<AgentChatContextValue['state']>) => void;
  function Chat() {
    const [state, setState] = useState<AgentChatContextValue['state']>(() => ({
      turns: view(timeline),
      models: [],
      diagnostics: [],
      modelCatalogStatus: 'ready',
      selectedModelId: '',
      modelNeedsAction: false,
      busy: true,
      running: true,
      sending: false,
      draft: '',
      attachments: [],
      notices: [],
      title: null,
      loading: false,
    }));
    update = (next) => setState((current) => ({ ...current, ...next }));
    return (
      <AgentChat.Provider
        value={{
          state,
          actions: actions(),
          meta: { sessionId: 's1', retryableTurnId: null, renderLookImage },
        }}
      >
        <AgentChat.Timeline />
      </AgentChat.Provider>
    );
  }
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RouterProvider>
        <Chat />
      </RouterProvider>
    </QueryClientProvider>,
  );
  return {
    type: (draft: string) => act(() => update({ draft })),
    stream: (delta: string) =>
      act(() => {
        timeline = foldAgentEvents(timeline, [
          event(`t${turns - 1}`, {
            kind: 'message.delta',
            step: 9,
            attempt: 1,
            delta,
          }),
        ]);
        update({ turns: view(timeline) });
      }),
  };
}

beforeEach(() => {
  seq = 0;
  drawn.requests = [];
  drawn.rows = 0;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  Reflect.deleteProperty(Element.prototype, 'scrollBy');
});

it('draws no message again while a request is typed', () => {
  const chat = renderChat();
  expect(drawn.requests).toHaveLength(TURNS);
  expect(drawn.rows).toBeGreaterThanOrEqual(TURNS);
  drawn.requests = [];
  drawn.rows = 0;

  chat.type('m');
  chat.type('ma');

  expect(drawn).toEqual({ requests: [], rows: 0 });
});

it('draws only the running turn again while its answer streams in', () => {
  const chat = renderChat();
  drawn.requests = [];
  drawn.rows = 0;

  chat.stream('The hero');

  expect(new Set(drawn.requests)).toEqual(new Set([`Request ${TURNS - 1}`]));
  expect(drawn.rows).toBeLessThanOrEqual(4);
});

it('opens a long conversation on its newest messages and draws the older ones above them', async () => {
  const turns = 60;
  const row = 100;
  const requests = () =>
    Array.from(
      screen.getByRole('log').children,
      (item) => item.querySelector('p')?.textContent,
    );
  const expected = Array.from(
    { length: turns },
    (_, index) => `Request ${index}`,
  );
  // jsdom has no layout, so a row is 100 px here and the chat shows three.
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(
    3 * row,
  );
  vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(
    function (this: Element) {
      return this.querySelectorAll('[role=log] > li').length * row;
    },
  );
  Element.prototype.scrollBy = function (this: Element, options) {
    this.scrollTop += (options as ScrollToOptions).top!;
  } as Element['scrollBy'];

  vi.useFakeTimers();
  // A frame and the older messages drawn after it.
  const frame = () => act(() => vi.advanceTimersByTimeAsync(17));
  renderChat(turns);
  const newest = requests();
  expect(newest.length).toBeLessThan(turns / 2);
  expect(newest).toEqual(expected.slice(-newest.length));

  await frame();
  expect(requests().length).toBeGreaterThan(newest.length);
  const scroll = screen.getByRole('log').parentElement!;
  expect(scroll.scrollTop).toBe(scroll.scrollHeight);
  // The reader scrolls up just before more is drawn, so the chat hears of it after.
  await act(() => vi.advanceTimersByTimeAsync(15));
  scroll.scrollTop = scroll.scrollHeight - 650;
  await act(() => vi.advanceTimersByTimeAsync(2));
  fireEvent.scroll(scroll);
  const fromTheEnd = new Set<number>();
  for (let left = 60; requests().length < turns && left > 0; left -= 1) {
    await frame();
    fromTheEnd.add(scroll.scrollHeight - scroll.scrollTop);
  }
  expect(requests()).toEqual(expected);
  expect(fromTheEnd).toEqual(new Set([650]));
  // Each message was drawn once.
  expect(drawn.requests).toHaveLength(turns);
});
