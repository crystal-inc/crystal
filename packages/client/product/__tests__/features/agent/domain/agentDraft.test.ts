import { expect, it } from 'vitest';
import { canvasReference } from '@repo/api-contracts';
import { splitAgentMessageMentions } from '@/features/agent/domain/agentMessageMentions';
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

it('renders only explicitly mapped message aliases and appends unmentioned files', () => {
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

it('restores a canvas reference and a file reference from the same sent message', () => {
  const canvas = { label: 'Hero [F1]', nodeIds: ['hero (wide)', 'footer'] };
  const file = { id: 'a', name: 'brief.pdf', kind: 'file' as const };
  const mention = {
    id: 'F1',
    name: file.name,
    kind: file.kind,
    source: { kind: 'attachment' as const, attachmentId: 'uploaded' },
  };
  const draft = `Compare ${canvasReference(canvas)} with [[attachment:a]].`;
  expect(agentDraftText(draft, [file])).toBe(
    'Compare [Hero [F1]] with [1: brief.pdf].',
  );
  expect(
    splitAgentMessageMentions(agentMessageText(draft, [file]), [mention]),
  ).toEqual(['Compare ', canvas, ' with ', mention, '.']);
});
