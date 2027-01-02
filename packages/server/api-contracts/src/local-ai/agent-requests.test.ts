import { expect, it } from 'vitest';
import {
  AgentUserAnswerSchema,
  AgentUserRequestStreamItemSchema,
  agentRequestSubject,
  agentRequestToolName,
  parseAgentRequestToolName,
} from './agent-requests';

it('round-trips the reserved tool name', () => {
  expect(agentRequestToolName('command', true)).toBe(
    'native:request:command:conversation',
  );
  expect(agentRequestToolName('edit')).toBe('native:request:edit');
  expect(
    parseAgentRequestToolName(agentRequestToolName('command', true)),
  ).toEqual({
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
  expect(agentRequestSubject({ kind: 'command', command })).toBe(
    `${'a'.repeat(200)}…`,
  );
  expect(agentRequestSubject({ kind: 'command', command: 'ls   -la\nx' })).toBe(
    'ls -la',
  );
  expect(
    agentRequestSubject({ kind: 'edit', paths: ['a.ts', 'b.ts', 'c.ts'] }),
  ).toBe('a.ts +2');
  expect(agentRequestSubject({ kind: 'edit', paths: ['a.ts'] })).toBe('a.ts');
  expect(agentRequestSubject({ kind: 'tool', title: 'Fetch' })).toBe('Fetch');
  expect(
    agentRequestSubject({ kind: 'question', question: 'Which?', options: [] }),
  ).toBe('Which?');
});

it('keeps the row subject empty when the first line is blank', () => {
  expect(
    agentRequestSubject({ kind: 'command', command: ' \nnext line' }),
  ).toBe('');
});

it('includes the ellipsis and edit path count in an explicit subject budget', () => {
  const edit = {
    kind: 'edit' as const,
    paths: ['src/long-name.ts', 'src/other.ts'],
  };
  expect(agentRequestSubject(edit, 10)).toBe('src/lo… +1');
  expect(agentRequestSubject(edit, 3.5)).toBe('sr…');
  expect(agentRequestSubject({ kind: 'command', command: 'ab😀cd' }, 4)).toBe(
    'ab…',
  );
  expect(agentRequestSubject({ kind: 'command', command: 'abcd' }, 4)).toBe(
    'abcd',
  );
  expect(
    agentRequestSubject({ kind: 'edit', paths: ['a'.repeat(250), 'b.ts'] }),
  ).toBe(`${'a'.repeat(200)}… +1`);
});

it('refuses whitespace-only text answers and unknown stream kinds', () => {
  expect(
    AgentUserAnswerSchema.safeParse({ kind: 'text', text: '   ' }).success,
  ).toBe(false);
  expect(
    AgentUserAnswerSchema.safeParse({ kind: 'text', text: ' hi ' }).success,
  ).toBe(true);
  expect(
    AgentUserRequestStreamItemSchema.safeParse({ kind: 'mystery' }).success,
  ).toBe(false);
  expect(
    AgentUserRequestStreamItemSchema.safeParse({
      kind: 'closed',
      requestId: 'r1',
    }).success,
  ).toBe(true);
});
