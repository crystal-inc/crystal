import { describe, expect, it } from 'vitest';
import { LocalAiAssignmentSchema, LocalAiPublicationSchema } from './execution';
import { NativeTurnEventSchema } from './native-turn';

describe('hosted native agent turns', () => {
  it('transports private final reports separately from text and rejects malformed reports', () => {
    const report = { version: 1, batchKey: 'final', inputRevision: 15, coverage: 'partial', continuation: false, items: [] };
    expect(NativeTurnEventSchema.parse({ kind: 'activity-report', report })).toEqual({ kind: 'activity-report', report });
    expect(NativeTurnEventSchema.parse({ kind: 'activity-report-unavailable', reason: 'missing' })).toEqual({ kind: 'activity-report-unavailable', reason: 'missing' });
    expect(NativeTurnEventSchema.safeParse({ kind: 'activity-report', report: { ...report, inputRevision: -1 } }).success).toBe(false);
  });

  it('round trips an assignment and its native event without a bounded model step', () => {
    const fence = { assignmentId: 'a', connectionId: 'c', generation: 1 };
    const assignment = {
      fence,
      principalId: 'u',
      deviceId: 'd',
      offeringId: 'device:test',
      command: {
        kind: 'agent-turn',
        workspaceId: 'doc',
        sessionId: 's',
        inputId: 'i',
        deadlineAtMs: 4_000_000_000_000,
        conversation: 'native-thread',
        userContent: [{ kind: 'text', text: 'Draw a card' }],
        appendInstructions: 'Use Crystal tools.',
        activityReports: { enabled: true },
        model: 'gpt-5',
        effort: 'high',
        toolSession: {
          url: 'https://api.example.com/agent-turn-tools/t/mcp',
          bearer: 'scoped-turn-secret',
        },
      },
    };
    expect(
      LocalAiAssignmentSchema.parse(JSON.parse(JSON.stringify(assignment))),
    ).toEqual(assignment);
    const publication = {
      fence,
      sequence: 1,
      event: {
        kind: 'native-event',
        event: { kind: 'continuity', conversationId: 'native-thread' },
      },
    };
    expect(LocalAiPublicationSchema.parse(publication)).toEqual(publication);
  });
});

it.each([
  'https://api.example.com/agent-turn-tools/t/mcp',
  'http://localhost:3011/agent-turn-tools/t/mcp',
  'http://127.0.0.1:3011/agent-turn-tools/t/mcp',
  'http://[::1]:3011/agent-turn-tools/t/mcp',
])('allows a hosted or exact loopback tool URL: %s', (url) => {
  const command = {
    kind: 'agent-turn',
    workspaceId: 'd',
    sessionId: 's',
    inputId: 'i',
    deadlineAtMs: 4_000_000_000_000,
    model: 'm',
    userContent: [],
    appendInstructions: '',
    toolSession: { url, bearer: 'b' },
  };
  expect(
    LocalAiAssignmentSchema.safeParse({
      fence: { assignmentId: 'a', connectionId: 'c', generation: 1 },
      principalId: 'u',
      deviceId: 'd',
      offeringId: 'device:test',
      command,
    }).success,
  ).toBe(true);
});
it.each([
  'http://api.example.com/mcp',
  'https://user:secret@api.example.com/mcp',
  'https://api.example.com/mcp?token=secret',
  'https://api.example.com/mcp#token',
  'http://localhost.attacker.example/mcp',
])('refuses an unsafe tool URL: %s', (url) => {
  const command = {
    kind: 'agent-turn',
    workspaceId: 'd',
    sessionId: 's',
    inputId: 'i',
    deadlineAtMs: 4_000_000_000_000,
    model: 'm',
    userContent: [],
    appendInstructions: '',
    toolSession: { url, bearer: 'b' },
  };
  expect(
    LocalAiAssignmentSchema.safeParse({
      fence: { assignmentId: 'a', connectionId: 'c', generation: 1 },
      principalId: 'u',
      deviceId: 'd',
      offeringId: 'device:test',
      command,
    }).success,
  ).toBe(false);
});
