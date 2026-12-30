import { ORPCError } from '@orpc/client';
import { beforeEach, expect, it, vi } from 'vitest';
import {
  figmaLinkProblem,
  readFigmaFile,
  type FigmaReading,
} from '@/features/figma-import/importFigmaLink';

const picture = (ref: string) => ({
  id: `1:${ref.length}${ref.charCodeAt(0)}`,
  type: 'RECTANGLE',
  name: ref,
  size: { x: 10, y: 10 },
  relativeTransform: [
    [1, 0, 0],
    [0, 1, 0],
  ],
  fills: [{ type: 'IMAGE', scaleMode: 'FILL', imageRef: ref }],
});
const answer = (children: unknown[]) =>
  new Blob([
    JSON.stringify({
      document: {
        id: '0:0',
        type: 'DOCUMENT',
        children: [{ id: '0:1', type: 'CANVAS', name: 'Home', children }],
      },
    }),
  ]);
const failure = (code: string, data?: unknown) => new ORPCError(code, { data });

const api = {
  read: vi.fn(),
  images: vi.fn(),
  image: vi.fn(),
};
const reading = (): FigmaReading => ({ pictures: new Map() });
const read = (state = reading()) =>
  readFigmaFile(
    { key: 'abcdefghij', nodeId: null },
    api as unknown as Parameters<typeof readFigmaFile>[1],
    state,
    {
      signal: new AbortController().signal,
      slices: { budgetMs: 1000, yield: async () => {} },
    },
  );

beforeEach(() => {
  api.read.mockReset().mockResolvedValue(answer([picture('a'), picture('b')]));
  api.images
    .mockReset()
    .mockResolvedValue({ images: { a: 'ta', b: 'tb', unused: 'tu' } });
  api.image
    .mockReset()
    .mockImplementation(
      async ({ ticket }: { ticket: string }) => new Blob([ticket]),
    );
});

it('reads the file once and only the pictures it uses', async () => {
  const state = reading();
  const ir = await read(state);
  expect(ir.pages.map(({ meta, nodes }) => [meta.name, nodes.length])).toEqual([
    ['Home', 2],
  ]);
  expect(ir.assets.size).toBe(2);
  expect(api.image).toHaveBeenCalledTimes(2);
  // A retry spends nothing of the account's.
  await read(state);
  expect(api.read).toHaveBeenCalledTimes(1);
  expect(api.images).toHaveBeenCalledTimes(1);
  expect(api.image).toHaveBeenCalledTimes(2);
});

it('leaves out a picture that cannot be read, and says so', async () => {
  api.image.mockImplementation(async ({ ticket }: { ticket: string }) => {
    if (ticket === 'tb') throw failure('DESIGN_FILE_NO_ACCESS');
    return new Blob([ticket]);
  });
  const ir = await read();
  expect(ir.pages[0]!.nodes).toHaveLength(2);
  expect(ir.assets.size).toBe(1);
  expect(ir.warnings.map(({ feature }) => feature)).toEqual(['Image']);
});

it('waits as long as Figma asks when it is short, and gives up on a real limit', async () => {
  vi.useFakeTimers();
  try {
    api.image.mockRejectedValueOnce(
      failure('DESIGN_TOOL_LIMIT_REACHED', { retryAfterSeconds: 20 }),
    );
    const ir = read();
    await vi.advanceTimersByTimeAsync(21_000);
    expect((await ir).assets.size).toBe(2);
  } finally {
    vi.useRealTimers();
  }
  api.read.mockRejectedValue(
    failure('DESIGN_TOOL_LIMIT_REACHED', { retryAfterSeconds: 90_000 }),
  );
  await expect(read()).rejects.toMatchObject({ code: 'figma-limit' });
});

it.each([
  ['DESIGN_FILE_NO_ACCESS', 'figma-no-access'],
  ['DESIGN_FILE_TOO_LARGE', 'figma-too-large'],
  ['DESIGN_TOOL_NOT_CONNECTED', 'figma-disconnected'],
])('fails with its own reason: %s', async (code, expected) => {
  api.read.mockRejectedValue(failure(code));
  await expect(read()).rejects.toMatchObject({ code: expected });
});

it('never speaks of a .fig file the user did not have', async () => {
  api.read.mockResolvedValue(new Blob(['<html>']));
  await expect(read()).rejects.toMatchObject({
    code: 'figma-unreadable',
    userMessage: 'This Figma file could not be read.',
  });
  expect(figmaLinkProblem(failure('DESIGN_FILE_LINK_INVALID'))).toBe(
    'This is not a link to a Figma design file.',
  );
  expect(figmaLinkProblem(new TypeError('network'))).toMatch(
    /cannot be reached/,
  );
});
