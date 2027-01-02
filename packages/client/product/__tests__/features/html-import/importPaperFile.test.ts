import { ORPCError } from '@orpc/client';
import { createNode } from '@repo/engine/nodes';
import { beforeEach, expect, it, vi } from 'vitest';
import { askPaper } from '@/features/html-import/paper/askPaper';
import {
  importPaperFile,
  readPaperFile,
} from '@/features/html-import/paper/importPaperFile';
import { readPaperOutline } from '@/features/html-import/paper/readPaperOutline';

const converted = vi.hoisted(() => ({ names: [] as string[] }));
// Measuring needs a browser (`convertDesign.browser.test.ts`); this is about what is read.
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

// What becomes of the file is tested with the jobs (`import-jobs`); here it only has to be made.
const file = vi.hoisted(() => ({ made: 0, notify: vi.fn() }));
vi.mock('@repo/ui-kit/feedback/notify', () => ({ notify: file.notify }));
vi.mock('@/features/import-jobs/core/convertedFileImport', () => ({
  convertedFileImport: ({
    convert,
  }: {
    convert(signal: AbortSignal): Promise<unknown>;
  }) => ({ prepare: convert, write: async () => [] }),
}));
vi.mock('@/features/import-jobs/core/importIntoNewFile', () => ({
  importIntoNewFile: async (spec: {
    prepare(signal: AbortSignal): Promise<unknown>;
    write(): Promise<unknown>;
  }) => {
    file.made += 1;
    await spec.prepare(new AbortController().signal);
    await spec.write();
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
const reading = () => ({
  pages: new Map(),
  code: new Map(),
  refused: new Map(),
});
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
  file.made = 0;
});

it('reads every page and puts each frame where it stood', async () => {
  const { ir, limited } = await read();
  expect(limited).toBe(false);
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
  const { ir, limited } = await read();
  expect(limited).toBe(true);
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

it('reads only the frames of a file looked into before', async () => {
  const { file, pages } = await readPaperOutline(
    'F',
    api as unknown as Api,
    signal,
  );
  expect([...pages.values()].map(({ frames }) => frames.length)).toEqual([
    2, 1,
  ]);
  const { ir } = await readPaperFile(
    'F',
    api as unknown as Api,
    { ...reading(), file, pages: new Map(pages) },
    signal,
  );
  expect(ir.pages.flatMap(({ nodes }) => nodes)).toHaveLength(3);
  expect(api.open).toHaveBeenCalledTimes(1);
  expect(api.page).toHaveBeenCalledTimes(1);
});

/** On the free plan. `known`: the file was looked into before the user agreed to the calls. */
const importFile = async (known = true) =>
  importPaperFile(
    {
      file: 'F',
      name: 'Trips',
      ...(known
        ? {
            outline: await readPaperOutline('F', api as unknown as Api, signal),
          }
        : {}),
      frameFirst: true,
    },
    api as unknown as Api,
    {} as Parameters<typeof importPaperFile>[2],
  );

it('makes no file when the limit is used up before the first frame', async () => {
  api.frame.mockRejectedValue(failure('DESIGN_TOOL_LIMIT_REACHED'));
  await expect(importFile()).rejects.toMatchObject({ code: 'paper-limit' });
  expect(file.made).toBe(0);
  expect(api.frame).toHaveBeenCalledTimes(1);
});

it('makes no file when the limit is used up before the file was looked into', async () => {
  api.open.mockRejectedValueOnce(failure('DESIGN_TOOL_LIMIT_REACHED'));
  await expect(importFile(false)).rejects.toMatchObject({
    code: 'paper-limit',
  });
  expect(file.made).toBe(0);
});

it('asks once for a frame Paper refused before the file was made', async () => {
  api.frame.mockImplementation(async ({ nodeId }) => {
    if (nodeId === 'a') throw failure('DESIGN_FILE_NO_ACCESS');
    return { jsx };
  });
  await importFile();
  expect(converted.names.sort()).toEqual(['Frame b', 'Frame c']);
  expect(api.frame.mock.calls.map(([{ nodeId }]) => nodeId).sort()).toEqual([
    'a',
    'b',
    'c',
  ]);
});

it('says so when the limit ends on the way', async () => {
  api.frame.mockImplementation(async ({ nodeId }) => {
    if (nodeId === 'c') throw failure('DESIGN_TOOL_LIMIT_REACHED');
    return { jsx };
  });
  await importFile();
  expect(file.notify).toHaveBeenCalledWith(
    'Paper limit ran out. You can copy and paste the missing frames from Paper.',
    { severity: 'warning', durationMs: 0, dismissible: true },
  );
  // The first frame, read before the file was made, is not read again.
  expect(api.frame).toHaveBeenCalledTimes(3);
});

it('leaves out a frame deleted meanwhile, not the file', async () => {
  api.frame.mockImplementation(async ({ nodeId }) => {
    if (nodeId === 'b') throw failure('DESIGN_FILE_NO_ACCESS');
    return { jsx };
  });
  const { ir, limited } = await read();
  expect(limited).toBe(false);
  expect(ir.pages[0]!.nodes).toHaveLength(1);
  expect(ir.warnings).toHaveLength(1);
});

it.each([
  ['DESIGN_FILE_EDIT_ACCESS_REQUIRED', 'paper-edit-access'],
  ['DESIGN_TOOL_NOT_CONNECTED', 'paper-disconnected'],
])('fails with its own reason: %s', async (code, expected) => {
  api.frame.mockRejectedValue(failure(code));
  await expect(read()).rejects.toMatchObject({
    code: expected,
    failure: 'capture-failed',
  });
});

it('asks again while Paper is out of reach', async () => {
  const ask = vi
    .fn<() => Promise<string>>()
    .mockRejectedValueOnce(new TypeError('network'))
    .mockRejectedValueOnce(failure('DESIGN_IMPORT_BUSY'))
    .mockResolvedValue('answer');
  vi.useFakeTimers();
  try {
    const answer = askPaper(ask, signal);
    await vi.advanceTimersByTimeAsync(4_000);
    expect(await answer).toBe('answer');
    ask.mockRejectedValue(failure('DESIGN_TOOL_UNAVAILABLE'));
    const refused = expect(askPaper(ask, signal)).rejects.toMatchObject({
      code: 'paper-unavailable',
    });
    await vi.advanceTimersByTimeAsync(14_000);
    await refused;
  } finally {
    vi.useRealTimers();
  }
});

const many = Array.from({ length: 40 }, (_, at) => frame(`f${at}`));
const openMany = () =>
  api.open.mockResolvedValue({
    id: 'F',
    name: 'Trips',
    tokens: [],
    pages: [{ id: 'P1', name: 'One', frames: many }],
  });

it('asks for nothing more once the limit ended, however many frames wait', async () => {
  openMany();
  api.frame.mockImplementation(async ({ nodeId }) => {
    if (nodeId !== 'f0') throw failure('DESIGN_TOOL_LIMIT_REACHED');
    return { jsx };
  });
  const { ir, limited } = await read();
  expect(limited).toBe(true);
  expect(ir.pages[0]!.nodes).toHaveLength(1);
  expect(api.frame.mock.calls.length).toBeLessThan(15);
});

it.each(['DESIGN_FILE_EDIT_ACCESS_REQUIRED', 'DESIGN_TOOL_NOT_CONNECTED'])(
  'stops every read with the file, and keeps the frames it has: %s',
  async (code) => {
    openMany();
    const state = reading();
    api.frame.mockImplementation(async ({ nodeId }) => {
      if (nodeId !== 'f0') throw failure(code);
      return { jsx };
    });
    await expect(read(state)).rejects.toBeInstanceOf(Error);
    const asked = api.frame.mock.calls.length;
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(api.frame.mock.calls.length).toBe(asked);
    expect(asked).toBeLessThan(15);
    api.frame.mockClear();
    api.frame.mockImplementation(async () => ({ jsx }));
    await read(state);
    expect(api.frame).toHaveBeenCalledTimes(39);
  },
);
