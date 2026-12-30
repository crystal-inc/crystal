import { ORPCError } from '@orpc/client';
import { createNode } from '@repo/engine/nodes';
import { beforeEach, expect, it, vi } from 'vitest';
import {
  askPaper,
  readPaperFile,
} from '@/features/html-import/paper/importPaperFile';

const converted = vi.hoisted(() => ({ names: [] as string[] }));
// Measuring needs a browser (`convertHtmlDesign.browser.test.ts`); this is about what is read.
vi.mock('@/features/html-import/core/importHtmlDesign', () => ({
  convertDesign: async (_design: unknown, name: string) => {
    converted.names.push(name);
    const node = { ...createNode('frame'), name };
    return {
      pages: [
        {
          meta: { name: 'Page 1' },
          nodes: [node],
          rootIds: [node.id],
          imageNodeAssets: new Map(),
        },
      ],
      assets: new Map(),
      warnings: [],
    };
  },
}));

const signal = new AbortController().signal;
const jsx = `<div style={{ width: '1px' }} />`;
const frame = (id: string, x: number | null = 0) => ({
  id,
  name: `Frame ${id}`,
  x,
  y: x,
  width: 100,
  height: 50,
});
const reading = () => ({ pages: new Map(), code: new Map() });
const failure = (code: string) => new ORPCError(code);

const api = {
  files: vi.fn(),
  open: vi.fn(async () => ({
    id: 'F',
    name: 'Trips',
    tokens: [],
    pages: [
      { id: 'P1', name: 'One', frames: [frame('a', 10), frame('b', 400)] },
      { id: 'P2', name: 'Two', frames: null },
    ],
  })),
  page: vi.fn(async () => ({ frames: [frame('c', null)], unlisted: 0 })),
  frame: vi.fn(async (_input: { id: string; nodeId: string }) => ({ jsx })),
};
type Api = Parameters<typeof readPaperFile>[1];
const read = (state = reading()) =>
  readPaperFile('F', api as unknown as Api, state, signal);

beforeEach(() => {
  vi.clearAllMocks();
  api.frame.mockImplementation(async () => ({ jsx }));
  converted.names = [];
});

it('reads every page and puts each frame where it stood', async () => {
  const { ir, missing } = await read();
  expect(missing).toBe(0);
  expect(
    ir.pages.map(({ meta, nodes }) => [
      meta.name,
      nodes.map(({ name, components }) => [name, components.transform.x]),
    ]),
  ).toEqual([
    [
      'One',
      [
        ['Frame a', 10],
        ['Frame b', 400],
      ],
    ],
    ['Two', [['Frame c', 0]]],
  ]);
});

it("keeps what was read when the account's limit ends, and names the rest", async () => {
  api.frame.mockImplementation(async ({ nodeId }) => {
    if (nodeId !== 'a') throw failure('DESIGN_TOOL_LIMIT_REACHED');
    return { jsx };
  });
  const { ir, missing, total } = await read();
  expect([missing, total]).toEqual([2, 3]);
  expect(ir.pages[0]!.nodes.map(({ name }) => name)).toEqual(['Frame a']);
  expect(ir.warnings.map(({ reason }) => reason).join()).toContain('Frame b');
});

it('says so when the limit left nothing, and reads only what is missing next', async () => {
  const state = reading();
  api.frame.mockRejectedValue(failure('DESIGN_TOOL_LIMIT_REACHED'));
  await expect(read(state)).rejects.toMatchObject({ code: 'paper-limit' });
  api.frame.mockImplementation(async () => ({ jsx }));
  await read(state);
  api.frame.mockClear();
  await read(state);
  expect(api.open).toHaveBeenCalledTimes(1);
  expect(api.page).toHaveBeenCalledTimes(1);
  expect(api.frame).not.toHaveBeenCalled();
});

it('leaves out a frame deleted meanwhile, not the file', async () => {
  api.frame.mockImplementation(async ({ nodeId }) => {
    if (nodeId === 'b') throw failure('DESIGN_FILE_NO_ACCESS');
    return { jsx };
  });
  const { ir, missing } = await read();
  expect(missing).toBe(0);
  expect(ir.pages[0]!.nodes).toHaveLength(1);
  expect(ir.warnings).toHaveLength(1);
});

it.each([
  ['DESIGN_FILE_EDIT_ACCESS_REQUIRED', 'paper-edit-access'],
  ['DESIGN_TOOL_NOT_CONNECTED', 'paper-disconnected'],
])('fails with its own reason: %s', async (code, expected) => {
  api.frame.mockRejectedValue(failure(code));
  await expect(read()).rejects.toMatchObject({ code: expected });
});

it('asks again while Paper is out of reach', async () => {
  const ask = vi
    .fn<() => Promise<string>>()
    .mockRejectedValueOnce(new TypeError('network'))
    .mockRejectedValueOnce(failure('DESIGN_IMPORT_BUSY'))
    .mockResolvedValue('answer');
  expect(await askPaper(ask, signal, [0, 0])).toBe('answer');
  ask.mockRejectedValue(failure('DESIGN_TOOL_UNAVAILABLE'));
  await expect(askPaper(ask, signal, [0])).rejects.toMatchObject({
    code: 'paper-unavailable',
  });
});
