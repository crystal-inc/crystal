import { expect, it } from 'vitest';
import { parseResourceLink } from '@/features/workspace-catalog/resourceLinkContext';

const parse = (href: string) => parseResourceLink(new URL(href));

it('reads the resource and share link of a Crystal address', () => {
  expect(parse('https://crystal.test/project/p-1?linkId=abc')).toEqual({
    resource: { kind: 'project', id: 'p-1' },
    linkId: 'abc',
  });
  expect(parse('https://crystal.test/workspace/w%3A1')).toEqual({
    resource: { kind: 'workspace', id: 'w:1' },
  });
});

it('ignores other addresses and refuses malformed ids or links', () => {
  expect(parse('https://crystal.test/team/t-1')).toBeNull();
  expect(parse('https://crystal.test/project/p-1/files')).toBeNull();
  expect(() => parse('https://crystal.test/project/a%20b')).toThrow();
  expect(() =>
    parse('https://crystal.test/project/p-1?linkId=a&linkId=b'),
  ).toThrow('Invalid resource link URL.');
});
