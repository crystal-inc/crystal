import { expect, it } from 'vitest';
import {
  agentDraftText,
  agentMessageText,
  removeDraftAttachment,
} from '@/features/agent/domain/agentDraft';

it('resolves file references with tray numbering, repeated uses and literal surrounding text', () => {
  const files = [
    { id: 'a', name: 'first.png', kind: 'image' as const },
    { id: 'b', name: 'brief.pdf', kind: 'file' as const },
  ];
  expect(
    agentMessageText(
      'Compare [[attachment:b]]\nto [[attachment:a]], then [[attachment:b]].',
      files,
    ),
  ).toBe('Compare [F2]\nto [F1], then [F2].');
  expect(agentDraftText('No file [[attachment:missing]] here', files)).toBe(
    'No file  here',
  );
});
it('removes every use of a removed file without changing other draft content', () => {
  expect(
    removeDraftAttachment(
      'A [[attachment:a]] B [[attachment:b]] C [[attachment:a]]',
      'a',
    ),
  ).toBe('A  B [[attachment:b]] C ');
});

it('renders only explicitly mapped message aliases and appends unmentioned files', async () => {
  const { splitAgentMessageMentions } =
    await import('@/features/agent/domain/agentMessageMentions');
  const file = {
    id: 'F2',
    name: 'file [name].txt',
    kind: 'file' as const,
    source: { kind: 'local-file' as const, path: '/tmp/file.txt' },
  };
  expect(
    splitAgentMessageMentions('Use [F2], then [F2]. Keep [F1] literal.', [
      file,
    ]),
  ).toEqual(['Use ', file, ', then ', file, '. Keep [F1] literal.']);
  expect(splitAgentMessageMentions('Read this', [file])).toEqual([
    'Read this',
    ' ',
    file,
  ]);
});

it('preserves readable clipboard text independently of compact message aliases', () => {
  const files = [{ id: 'a', name: 'photo.png', kind: 'image' as const }];
  expect(agentDraftText('Use [[attachment:a]]', files)).toBe(
    'Use [1: photo.png]',
  );
  expect(agentMessageText('Use [[attachment:a]]', files)).toBe('Use [F1]');
});
