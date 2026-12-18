import {
  agentRequestToolName,
  type PendingAgentUserRequest,
} from '@repo/api-contracts';
import { describe, expect, it } from 'vitest';
import { buildAgentActivityView } from '@/features/agent/domain/agentActivityView';
import { buildAgentChatView } from '@/features/agent/domain/agentChatView';
import {
  EMPTY_AGENT_TIMELINE,
  foldAgentEvents,
  type AgentTimelineEventPayload,
} from '@/features/agent/domain/agentTimeline';

const pending: PendingAgentUserRequest = {
  requestId: 'request-1',
  sessionId: 'session-1',
  turnId: 'turn-1',
  toolCallId: 'tool-1',
  request: { kind: 'command', command: 'pnpm test' },
  answers: ['allow', 'allow-for-conversation', 'deny'],
};
const started = {
  kind: 'tool.started',
  step: 0,
  toolCallId: pending.toolCallId,
  name: agentRequestToolName('command'),
  subject: 'pnpm test',
  count: 1,
} as const;
const completed = {
  kind: 'tool.completed',
  toolCallId: pending.toolCallId,
  name: started.name,
  subject: started.subject,
  count: 1,
  changedIds: [],
  lint: null,
} satisfies AgentTimelineEventPayload;

function timeline(...payloads: readonly AgentTimelineEventPayload[]) {
  return foldAgentEvents(
    EMPTY_AGENT_TIMELINE,
    [{ kind: 'turn.started', ordinal: 1 } as const, started, ...payloads].map(
      (payload, index) => ({
        seq: index + 1,
        payload,
        sessionPath: [],
        turnId: pending.turnId,
        createdAt: '2026-12-12T10:00:00Z',
      }),
    ),
  );
}

function view(
  value: ReturnType<typeof timeline>,
  requests: readonly PendingAgentUserRequest[] = [],
) {
  return buildAgentChatView({
    timeline: value,
    pending: [],
    pendingRequests: requests,
    sessionAgent: { signIn: 'signed-in', displayName: 'Codex' },
  })[0]!;
}

describe('agent request rows', () => {
  it('updates the same running turn when the request opens or closes', () => {
    const running = timeline();
    expect(view(running).items).toMatchObject([
      { kind: 'tool', label: 'Run command · pnpm test', status: 'running' },
    ]);
    const active = view(running, [pending]);
    expect(active.items).toMatchObject([
      {
        kind: 'request',
        requestId: pending.requestId,
        request: pending.request,
        answers: pending.answers,
        agentName: 'Codex',
      },
    ]);
    expect(buildAgentActivityView(active).current?.label).toBe(
      'Waiting for your approval',
    );
    expect(view(running).items).toMatchObject([
      { kind: 'tool', status: 'running' },
    ]);
  });

  it('shows a live row while waiting for an answer', () => {
    const question = {
      kind: 'question',
      question: 'Which one?',
      options: [],
    } as const;
    const value = timeline({
      ...started,
      name: agentRequestToolName('question'),
      subject: question.question,
    });
    const waiting = view(value, [
      { ...pending, request: { ...question, options: [] }, answers: [] },
    ]);
    expect(buildAgentActivityView(waiting).current?.label).toBe(
      'Waiting for your answer',
    );
  });

  it('cancels a request still running in a replayed terminal turn', () => {
    expect(
      view(timeline({ kind: 'turn.cancelled' }), [
        { ...pending, turnId: 'another-turn' },
        pending,
      ]).items,
    ).toMatchObject([
      {
        kind: 'tool',
        label: 'Run command · pnpm test',
        status: 'failed',
        statusLabel: 'Failed',
        detail: 'The request was cancelled.',
      },
    ]);
  });

  it('cancels a running request when a later attempt starts', () => {
    expect(
      view(timeline({ kind: 'turn.started', ordinal: 1 }), [pending]).items,
    ).toMatchObject([
      { kind: 'tool', status: 'failed', detail: 'The request was cancelled.' },
    ]);
  });

  it.each([
    [started.name, null],
    [agentRequestToolName('command', true), 'Allowed for this conversation.'],
  ])('shows a completed request row for %s', (name, detail) => {
    const [item] = view(timeline({ ...completed, name }), [pending]).items;
    expect(item).toMatchObject({
      kind: 'tool',
      label: 'Run command · pnpm test',
      status: 'completed',
      detail,
    });
    expect(item).not.toHaveProperty('detailSeverity');
  });

  it.each([
    ['request-denied', 'You denied this.'],
    ['request-cancelled', 'The request was cancelled.'],
    ['tool-error', null],
  ])('shows the failed request for %s', (code, detail) => {
    const [item] = view(
      timeline({
        kind: 'tool.failed',
        toolCallId: pending.toolCallId,
        name: started.name,
        code,
      }),
      [pending],
    ).items;
    expect(item).toMatchObject({
      kind: 'tool',
      status: 'failed',
      statusLabel: 'Failed',
      detail,
    });
    expect(item).not.toHaveProperty('detailSeverity');
  });

  it.each([
    ['edit', 'src/theme.ts', 'Edit file · src/theme.ts'],
    ['tool', 'Canvas export', 'Use tool · Canvas export'],
    ['question', 'Which one?', 'Which one?'],
  ] as const)('labels a recorded %s request', (kind, subject, label) => {
    expect(
      view(timeline({ ...started, name: agentRequestToolName(kind), subject }))
        .items,
    ).toMatchObject([{ kind: 'tool', label }]);
  });
});
