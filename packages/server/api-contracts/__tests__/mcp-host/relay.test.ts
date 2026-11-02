import { expect, it } from 'vitest';
import { parseHostResult } from '../../src/mcp-host/relay';

const name = 'a'.repeat(64) + '.png';
const link = {
  type: 'resource_link',
  uri: 'crystal-image://12345678-1234-1234-1234-123456789abc/' + name,
  name,
  mimeType: 'image/png',
};

it('accepts an image and its narrowly scoped resource link together', () => {
  const content = [
    { type: 'image', mimeType: 'image/png', data: 'YWJj' },
    { type: 'text', text: 'Image file: /private/image.png' },
    link,
  ];
  expect(parseHostResult({ content })).toEqual({ content });
});

it.each([
  { ...link, uri: 'file:///private/image.png' },
  { ...link, uri: 'https://example.com/image.png' },
  { ...link, uri: link.uri + '?other=session' },
  { ...link, name: '../image.png' },
  { ...link, mimeType: 'image/jpeg' },
  { ...link, extra: 'untrusted' },
  { type: 'audio', mimeType: 'audio/wav', data: 'YWJj' },
  { type: 'resource', resource: { uri: link.uri, text: 'other content' } },
])('rejects unrelated or malformed relay content: %j', (item) => {
  expect(() => parseHostResult({ content: [item] })).toThrow(
    'Invalid host content',
  );
});
