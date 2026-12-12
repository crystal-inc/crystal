import { expect, it } from 'vitest';
import {
  AgentUserAnswerSchema,
  AgentUserRequestStreamItemSchema,
  agentRequestSubject,
  agentRequestToolName,
  parseAgentRequestToolName,
} from './agent-requests';

it('round-trips the reserved tool name', () => {
  expect(agentRequestToolName('command', true)).toBe('native:request:command:conversation');
  expect(agentRequestToolName('edit')).toBe('native:request:edit');
  expect(parseAgentRequestToolName(agentRequestToolName('command', true))).toEqual({
    kind: 'command',
    allowedForConversation: true,
  });
  expect(parseAgentRequestToolName(agentRequestToolName('question'))).toEqual({
    kind: 'question',
    allowedForConversation: false,
  });
  expect(parseAgentRequestToolName('native:claude:Bash')).toBeNull();
  expect(parseAgentRequestToolName('native:request:bogus')).toBeNull();
});

it('builds the row subject', () => {
  const command = `${'a'.repeat(300)}\nsecond line`;
  expect(agentRequestSubject({ kind: 'command', command })).toBe(`${'a'.repeat(200)}…`);
  expect(agentRequestSubject({ kind: 'command', command: 'ls   -la\nx' })).toBe('ls -la');
  expect(agentRequestSubject({ kind: 'edit', paths: ['a.ts', 'b.ts', 'c.ts'] })).toBe('a.ts +2');
  expect(agentRequestSubject({ kind: 'edit', paths: ['a.ts'] })).toBe('a.ts');
  expect(agentRequestSubject({ kind: 'tool', title: 'Fetch' })).toBe('Fetch');
  expect(agentRequestSubject({ kind: 'question', question: 'Which?', options: [] })).toBe('Which?');
});

it('keeps the row subject empty when the first line is blank', () => {
  expect(agentRequestSubject({ kind: 'command', command: ' \nnext line' })).toBe('');
});

it('refuses whitespace-only text answers and unknown stream kinds', () => {
  expect(AgentUserAnswerSchema.safeParse({ kind: 'text', text: '   ' }).success).toBe(false);
  expect(AgentUserAnswerSchema.safeParse({ kind: 'text', text: ' hi ' }).success).toBe(true);
  expect(AgentUserRequestStreamItemSchema.safeParse({ kind: 'mystery' }).success).toBe(false);
  expect(
    AgentUserRequestStreamItemSchema.safeParse({ kind: 'closed', requestId: 'r1' }).success,
  ).toBe(true);
});
