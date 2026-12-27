import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import {
  chmod,
  mkdir,
  mkdtemp,
  open,
  realpath,
  rm,
  symlink,
  truncate,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import {
  CallToolResultSchema,
  ListRootsRequestSchema,
  type Tool,
} from '@modelcontextprotocol/sdk/types.js';
import {
  McpToolError,
  type JsonObject,
} from '@repo/api-contracts/mcp-host/relay';
import {
  LOCAL_ASSET_LIMITS,
  LocalAssetFilesSchema,
} from '@repo/api-contracts/mcp-host/local-assets';
import {
  readLocalAssets,
  sniffAssetType,
  type LocalAssetPolicy,
} from '../src/localAssets.js';
import {
  createMcpServer,
  type DesignMcpRuntime,
} from '../src/registerServer.js';

vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof import('node:fs/promises')>();
  return { ...real, open: vi.fn(real.open) };
});

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9a0AAAAASUVORK5CYII=',
  'base64',
);
const SVG =
  '<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4"><rect width="4" height="4" fill="#123456"/></svg>';
const WOFF2 = Buffer.concat([Buffer.from('wOF2'), Buffer.alloc(60)]);

const signal = new AbortController().signal;
let home: string;
let project: string;
let outside: string;
const policy = (): LocalAssetPolicy => ({ roots: async () => [project] });
const edit = (...ops: JsonObject[]): JsonObject => ({ ops });
const filesOf = (args: JsonObject, at = 0) =>
  LocalAssetFilesSchema.parse((args.ops as JsonObject[])[at]!.files);

beforeEach(async () => {
  home = await realpath(await mkdtemp(join(tmpdir(), 'crystal-assets-')));
  project = join(home, 'project');
  outside = join(home, 'outside');
  await mkdir(join(project, 'brand'), { recursive: true });
  await mkdir(outside);
  await writeFile(join(project, 'brand', 'logo.svg'), SVG);
  await writeFile(join(project, 'brand', 'shot.webp.png'), PNG);
  await writeFile(join(project, 'brand', 'Display.woff2'), WOFF2);
  await writeFile(join(project, 'brand', 'notes.txt'), 'not an asset');
  await writeFile(join(project, 'brand', '.hidden.png'), PNG);
  await writeFile(join(project, 'brand', 'id_rsa.png'), PNG);
  await writeFile(join(outside, 'secret.png'), PNG);
});
afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

describe('sniffAssetType', () => {
  const bytes = (text: string) => new TextEncoder().encode(text);

  it('reads an SVG behind an XML declaration, comments and a doctype', () => {
    expect(
      sniffAssetType(
        bytes('<?xml version="1.0"?>\n<!-- a - b -- c --><!DOCTYPE svg><svg>'),
      ),
    ).toBe('image/svg+xml');
  });

  it('refuses a file of back-to-back comments without stalling', () => {
    // A comment ends at its first `-->`: when it could also run on through the
    // next one, 25 of them took seconds to refuse.
    expect(sniffAssetType(bytes(`<!--${'--><!--'.repeat(580)} x`))).toBeNull();
  });
});

describe('readLocalAssets', () => {
  it('reads a named file into the op as a copy and keeps where it came from', async () => {
    const path = join(project, 'brand', 'shot.webp.png');
    const args = await readLocalAssets(
      'edit',
      edit({ op: 'asset', path, parentId: null }),
      policy(),
      signal,
    );
    const [file] = filesOf(args);
    expect(file).toEqual({
      name: 'shot.webp.png',
      mediaType: 'image/png',
      data: PNG.toString('base64'),
      source: { kind: 'path', value: path },
    });
    expect((args.ops as JsonObject[])[0]).toMatchObject({
      path,
      parentId: null,
    });
  });

  it('brings every image, SVG and font of a folder, never hidden or secret-looking ones', async () => {
    const args = await readLocalAssets(
      'edit',
      edit({ op: 'asset', path: join(project, 'brand'), parentId: null }),
      policy(),
      signal,
    );
    expect(filesOf(args).map((file) => [file.name, file.mediaType])).toEqual([
      ['Display.woff2', 'font/woff2'],
      ['logo.svg', 'image/svg+xml'],
      ['shot.webp.png', 'image/png'],
    ]);
  });

  it.each([
    ['a relative path', () => 'brand/logo.svg', /must be absolute/],
    [
      'a file outside the roots',
      () => join(outside, 'secret.png'),
      /outside the folders/,
    ],
    [
      'a file that is not an asset',
      () => join(project, 'brand', 'notes.txt'),
      /not an image, SVG or font/,
    ],
    ['a missing file', () => join(project, 'nope.png'), /No file/],
  ])('refuses %s', async (_case, path, message) => {
    await expect(
      readLocalAssets(
        'edit',
        edit({ op: 'asset', path: path() }),
        policy(),
        signal,
      ),
    ).rejects.toThrow(message);
  });

  it('skips only the op it cannot read when the tools take that, saying why', async () => {
    const logo = join(project, 'brand', 'logo.svg');
    const args = await readLocalAssets(
      'edit',
      edit(
        { op: 'asset', path: join(outside, 'secret.png'), parentId: null },
        { op: 'asset', path: join(project, 'brand', 'lgoo.svg') },
        { op: 'asset', path: logo, parentId: null },
        { op: 'set', id: 'a', text: '<Frame id="a" />' },
      ),
      policy(),
      signal,
      { unreadOps: true },
    );
    const ops = args.ops as JsonObject[];
    expect(ops[0]).not.toHaveProperty('files');
    expect(ops[0]!.unread).toMatch(
      /outside the folders this agent may read .*copy the file into one of them/,
    );
    expect(ops[1]!.unread).toMatch(/No file .*Check the path/);
    expect(filesOf(args, 2)[0]!.name).toBe('logo.svg');
    expect(ops[3]).toEqual({ op: 'set', id: 'a', text: '<Frame id="a" />' });
  });

  describe('something it cannot open or read', () => {
    /** The reason the op carries, with the edit's other op beside it untouched. */
    const reasonFor = async (
      op: JsonObject,
      fetchImpl?: typeof fetch,
    ): Promise<string> => {
      const set = { op: 'set', id: 'a', text: '<Frame id="a" />' };
      const source: LocalAssetPolicy = {
        ...policy(),
        ...(fetchImpl ? { fetch: fetchImpl } : {}),
      };
      const args = await readLocalAssets(
        'edit',
        edit({ op: 'asset', ...op }, set),
        source,
        signal,
        { unreadOps: true },
      );
      const [asset, other] = args.ops as JsonObject[];
      expect(asset).not.toHaveProperty('files');
      expect(other).toEqual(set);
      // Tools from before `unread` refuse the whole call, for the same reason.
      const refusal = await readLocalAssets(
        'edit',
        edit({ op: 'asset', ...op }, set),
        source,
        signal,
      ).catch((error: unknown) => error);
      expect(refusal).toBeInstanceOf(McpToolError);
      expect((refusal as Error).message).toBe(asset!.unread);
      return asset!.unread as string;
    };
    // Permission bits do not bind root, and Windows has neither them nor FIFOs.
    const posixUser = process.platform !== 'win32' && process.getuid?.() !== 0;

    it.runIf(posixUser)(
      'skips a file the system refuses to open, without saying where it lies',
      async () => {
        const path = join(project, 'locked.png');
        await writeFile(path, PNG);
        await chmod(path, 0o000);
        const reason = await reasonFor({ path });
        expect(reason).toMatch(/^locked\.png cannot be read: .*refused access/);
        expect(reason).not.toContain(project);
      },
    );

    it.runIf(posixUser)(
      'skips a folder the system refuses to list, and a file inside it',
      async () => {
        const folder = join(project, 'locked');
        await mkdir(folder);
        await writeFile(join(folder, 'a.png'), PNG);
        await chmod(folder, 0o000);
        try {
          for (const [path, name] of [
            [folder, 'locked'],
            [join(folder, 'a.png'), 'a.png'],
          ] as const) {
            const reason = await reasonFor({ path });
            expect(reason).toMatch(/cannot be read: .*refused access/);
            expect(reason.startsWith(`${name} `)).toBe(true);
            expect(reason).not.toContain(project);
          }
        } finally {
          await chmod(folder, 0o700);
        }
      },
    );

    it.runIf(process.platform !== 'win32')(
      'refuses a named pipe at once instead of waiting for a writer',
      async () => {
        const path = join(project, 'pipe.png');
        await promisify(execFile)('mkfifo', [path]);
        expect(await reasonFor({ path })).toBe('pipe.png is not a file.');
      },
    );

    it('skips a download that breaks off part-way', async () => {
      const url = 'https://example.com/logo.png';
      const broken = async () =>
        new Response(
          new ReadableStream({
            start: (controller) => controller.enqueue(PNG.subarray(0, 8)),
            pull: (controller) => controller.error(new TypeError('terminated')),
          }),
        );
      expect(await reasonFor({ url }, broken)).toBe(
        `Could not download ${url}.`,
      );
    });
  });

  it.each([
    ['before it answers', false, false],
    ['before it answers, skipping unread ops', false, true],
    ['during the body', true, false],
    ['during the body, skipping unread ops', true, true],
  ])(
    'ends a download with the abort when the call is aborted %s',
    async (_, answers, unreadOps) => {
      const call = new AbortController();
      const reason = new Error('the call was stopped');
      const hangs: typeof fetch = async (_url, init) => {
        const aborted = new Promise<never>((_resolve, reject) =>
          init!.signal!.addEventListener('abort', () => reject(reason)),
        );
        setTimeout(() => call.abort(reason), 0);
        if (!answers) return aborted;
        return new Response(
          new ReadableStream({
            start: (controller) => controller.enqueue(PNG.subarray(0, 8)),
            pull: () => aborted,
          }),
        );
      };
      await expect(
        readLocalAssets(
          'edit',
          edit({ op: 'asset', url: 'https://example.com/logo.png' }),
          { ...policy(), fetch: hangs },
          call.signal,
          { unreadOps },
        ),
      ).rejects.toBe(reason);
    },
  );

  it.runIf(process.platform !== 'win32')(
    'waits for a file whose open would block, as a plain open does',
    async () => {
      const path = join(project, 'brand', 'logo.svg');
      const leased = Object.assign(new Error('would block'), {
        code: 'EAGAIN',
      });
      vi.mocked(open).mockClear().mockRejectedValueOnce(leased);
      const args = await readLocalAssets(
        'edit',
        edit({ op: 'asset', path }),
        policy(),
        signal,
      );
      expect(filesOf(args)[0]!.name).toBe('logo.svg');
      expect(vi.mocked(open).mock.calls).toEqual([
        [path, constants.O_RDONLY | constants.O_NONBLOCK],
        [path, constants.O_RDONLY],
      ]);
    },
  );

  it('names a download by its url as written when a % in it encodes nothing', async () => {
    const args = await readLocalAssets(
      'edit',
      edit(
        { op: 'asset', url: 'https://example.com/100%ZZ.png' },
        { op: 'asset', url: 'https://example.com/a%20b.png' },
      ),
      { roots: async () => [], fetch: async () => new Response(PNG) },
      signal,
    );
    expect(filesOf(args, 0)[0]!.name).toBe('100%ZZ.png');
    expect(filesOf(args, 1)[0]!.name).toBe('a b.png');
  });

  it('refuses a link inside the roots that leads outside them', async () => {
    await symlink(
      join(outside, 'secret.png'),
      join(project, 'brand', 'link.png'),
    );
    await expect(
      readLocalAssets(
        'edit',
        edit({ op: 'asset', path: join(project, 'brand', 'link.png') }),
        policy(),
        signal,
      ),
    ).rejects.toThrow(/outside the folders/);
    // A folder holding such a link is refused as a whole, not read around it.
    await expect(
      readLocalAssets(
        'edit',
        edit({ op: 'asset', path: join(project, 'brand') }),
        policy(),
        signal,
      ),
    ).rejects.toThrow(/outside the folders/);
  });

  it('refuses bytes that are not what the name says, and files over the size limit', async () => {
    await writeFile(join(project, 'fake.png'), 'PASSWORD=hunter2');
    await expect(
      readLocalAssets(
        'edit',
        edit({ op: 'asset', path: join(project, 'fake.png') }),
        policy(),
        signal,
      ),
    ).rejects.toThrow(/does not hold what its name says/);
    await writeFile(join(project, 'huge.png'), PNG);
    await truncate(
      join(project, 'huge.png'),
      LOCAL_ASSET_LIMITS.maxFileBytes + 1,
    );
    await expect(
      readLocalAssets(
        'edit',
        edit({ op: 'asset', path: join(project, 'huge.png') }),
        policy(),
        signal,
      ),
    ).rejects.toThrow(/over the/);
  });

  it('brings any number of files when they fit in one edit', async () => {
    const many = join(project, 'many');
    await mkdir(many);
    for (let index = 0; index < 60; index += 1)
      await writeFile(join(many, `${String(index).padStart(2, '0')}.png`), PNG);
    const args = await readLocalAssets(
      'edit',
      edit({ op: 'asset', path: many }),
      policy(),
      signal,
    );
    expect(filesOf(args)).toHaveLength(60);
  });

  it('refuses files that would not fit in one edit, saying how much is left', async () => {
    const big = join(project, 'big');
    await mkdir(big);
    for (const name of ['a.png', 'b.png']) {
      await writeFile(join(big, name), PNG);
      // 7 MiB each: under the per-file limit, two of them over one edit.
      await truncate(join(big, name), 7 * 1024 * 1024);
    }
    const refusal = await readLocalAssets(
      'edit',
      edit({ op: 'asset', path: big }),
      policy(),
      signal,
    ).catch((error: unknown) => error as Error);
    expect(refusal).toBeInstanceOf(Error);
    expect(refusal.message).toMatch(
      /^Split this import across several edits: one edit carries at most 15\.9 MiB of files \(as sent\), this one has 6\.6 MiB left, and b\.png needs 9\.3 MiB\./,
    );
    // Each file alone fits.
    const one = await readLocalAssets(
      'edit',
      edit({ op: 'asset', path: join(big, 'b.png') }),
      policy(),
      signal,
    );
    expect(filesOf(one)).toHaveLength(1);
  });

  it('downloads a url into the op, typed by its bytes', async () => {
    const args = await readLocalAssets(
      'edit',
      edit({
        op: 'asset',
        url: 'http://localhost:5173/brand/logo.svg',
        id: 'card',
      }),
      {
        roots: async () => [],
        fetch: async () => new Response(SVG),
      },
      signal,
    );
    expect(filesOf(args)).toEqual([
      expect.objectContaining({
        name: 'logo.svg',
        mediaType: 'image/svg+xml',
        source: { kind: 'url', value: 'http://localhost:5173/brand/logo.svg' },
      }),
    ]);
  });

  it('passes every other call, and ops that need no reading, through untouched', async () => {
    const read = { ops: [{ op: 'set', id: 'a', text: '<Frame id="a" />' }] };
    for (const [name, args] of [
      ['read', { ids: ['a'] }],
      ['edit', read],
      ['edit', { ops: [{ op: 'asset', path: '/x.png', files: [] }] }],
    ] as const)
      expect(
        await readLocalAssets(name, args as JsonObject, policy(), signal),
      ).toBe(args);
  });
});

describe('createMcpServer', () => {
  async function connect(
    roots: readonly string[] | null,
    reading = true,
    tools: Tool[] = [],
  ) {
    const calls: JsonObject[] = [];
    const runtime: DesignMcpRuntime = {
      describe: async () => ({ tools, instructions: '' }),
      async call(_name, input) {
        calls.push(input);
        return { content: [{ type: 'text', text: 'ok' }] };
      },
    };
    const server = await createMcpServer(
      runtime,
      'connection',
      signal,
      { tools, instructions: '' },
      reading ? { localAssets: 'client-roots' } : {},
    );
    const client = new Client(
      { name: 'agent', version: '1' },
      { capabilities: roots ? { roots: {} } : {} },
    );
    if (roots)
      client.setRequestHandler(ListRootsRequestSchema, async () => ({
        roots: roots.map((root) => ({ uri: pathToFileURL(root).href })),
      }));
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), client.connect(b)]);
    const call = (args: JsonObject) =>
      client.callTool({ name: 'edit', arguments: args }, CallToolResultSchema);
    return { calls, call };
  }

  it('reads only inside the roots the agent client declares', async () => {
    const { calls, call } = await connect([project]);
    const inside = await call(
      edit({ op: 'asset', path: join(project, 'brand', 'logo.svg') }),
    );
    expect(inside.isError).toBeFalsy();
    expect(filesOf(calls[0]!)[0]!.mediaType).toBe('image/svg+xml');
    const refused = await call(
      edit({ op: 'asset', path: join(outside, 'secret.png') }),
    );
    expect(refused.isError).toBe(true);
    expect(JSON.stringify(refused.content)).toContain('outside the folders');
    expect(calls).toHaveLength(1);
  });

  it('lets the rest of the edit through when its tools skip an unreadable asset op', async () => {
    const editTool = (assetProperties: Record<string, unknown>): Tool => ({
      name: 'edit',
      inputSchema: {
        type: 'object',
        properties: {
          ops: {
            type: 'array',
            items: {
              anyOf: [
                { type: 'object', properties: { op: { const: 'set' } } },
                {
                  type: 'object',
                  properties: { op: { const: 'asset' }, ...assetProperties },
                },
              ],
            },
          },
        },
      },
    });
    const ops = edit(
      { op: 'asset', path: join(outside, 'secret.png') },
      { op: 'set', id: 'a', text: '<Frame id="a" />' },
    );
    const current = await connect([project], true, [
      editTool({ files: {}, unread: { type: 'string' } }),
    ]);
    expect((await current.call(ops)).isError).toBeFalsy();
    expect((current.calls[0]!.ops as JsonObject[])[0]!.unread).toMatch(
      /outside the folders/,
    );
    // Tools from before the field still refuse the whole call.
    const older = await connect([project], true, [editTool({ files: {} })]);
    expect((await older.call(ops)).isError).toBe(true);
    expect(older.calls).toHaveLength(0);
  });

  it('reads nothing unless the connection opts in (a server never reads its own disk)', async () => {
    const { calls, call } = await connect([project], false);
    const op = { op: 'asset', path: join(project, 'brand', 'logo.svg') };
    expect((await call(edit(op))).isError).toBeFalsy();
    expect(calls).toEqual([edit(op)]);
  });
});
