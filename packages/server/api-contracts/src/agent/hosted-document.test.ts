import { describe, expect, it } from 'vitest';
import { HostedAgentDocumentRequestSchema } from './hosted-document';

const write = (images: readonly { hash: string; bytesBase64: string }[]) => ({
  action: 'write',
  documentId: 'doc',
  turnId: 'turn',
  commandId: 'command',
  expected: {
    generation: 1,
    serverSequence: 1,
    stateHash: `sha256:${'0'.repeat(64)}`,
  },
  patch: [{ op: 'set', id: 'a', attrs: {} }],
  label: 'Place files',
  images,
});
const image = (index: number, chars = 8) => ({
  hash: index.toString(16).padStart(64, '0'),
  bytesBase64: 'A'.repeat(chars),
});
const fullSize = Math.ceil((8 * 1024 * 1024) / 3) * 4;

describe('hosted agent write images', () => {
  it.each([
    ['four full-size images, as shipped helpers send', 4, fullSize, true],
    ['many small images, as a folder brings', 60, 1024, true],
    ['more bytes than four full-size images', 5, fullSize, false],
  ])('%s', (_case, count, chars, ok) => {
    const parsed = HostedAgentDocumentRequestSchema.safeParse(
      write(Array.from({ length: count }, (_, index) => image(index, chars))),
    );
    expect(parsed.success).toBe(ok);
  });
});
