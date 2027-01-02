import { afterEach, expect, it, vi } from 'vitest';
import type { BackgroundTask } from '@/shared/background/backgroundTask';
import { convertFigmaClipboardTask } from '@/features/figma-import/background/convertFigmaClipboard';
import { figmaPaste } from '@/features/figma-import/clipboard/figmaPaste';
import { readFigmaClipboard } from '@/features/figma-import/clipboard/readFigmaClipboard';
import { recognizeFigmaPaste } from '@/features/figma-import/clipboard/recognizeFigmaPaste';
import { currentLayoutFigArchive } from './_currentLayoutFigFile';

const PICTURE = 'https://blobs.figma.com/picture';
const copied = (meta: unknown, archive = currentLayoutFigArchive()) =>
  `<meta charset="utf-8"><span data-metadata="&lt;!--(figmeta)${btoa(
    JSON.stringify(meta),
  )}(/figmeta)--&gt;"></span><span data-buffer="<!--(figma)${btoa(
    String.fromCharCode(...archive),
  )}(/figma)-->"></span><span>Words of the layers</span>`;

/** Runs a task here, as the worker would. */
function runner() {
  const inputs: unknown[] = [];
  return {
    inputs,
    run: async (
      task: BackgroundTask<never, unknown, unknown>,
      input: unknown,
      { onPart = () => {} }: { onPart?: (part: never) => void } = {},
    ) => {
      inputs.push(input);
      const { output } = await task.run(
        input as never,
        {
          emit: onPart,
        } as never,
      );
      return output;
    },
  };
}
const paste = (html: string, here = runner()) =>
  figmaPaste(readFigmaClipboard(html)!, here as never);

afterEach(() => vi.unstubAllGlobals());

it('knows layers copied in Figma from any other paste', () => {
  expect(readFigmaClipboard(copied({}))).not.toBeNull();
  // Without its description, or with one of another shape, the layers still read.
  expect(
    readFigmaClipboard('<i data-buffer="<!--(figma)Zm9v(/figma)-->"></i>'),
  ).toEqual({
    archive: 'Zm9v',
    pictures: new Map(),
  });
  expect(readFigmaClipboard(copied({ imageHashes: 7 }))).not.toBeNull();
  for (const other of [
    '',
    '<p>figma</p>',
    '<p>(figma)Zm9v(/figma)</p>',
    '<i data-buffer="<!--(figma)Zm9v"></i>',
    '<i data-buffer="<!--(figma)(/figma)-->"></i>',
    copied({ dataType: 'text' }),
  ])
    expect(readFigmaClipboard(other), other.slice(0, 20)).toBeNull();
});

it('says what a paste is before anything of it is read', () => {
  expect(recognizeFigmaPaste(copied({}))).toMatchObject({
    source: 'figma',
    name: 'Figma design',
  });
  expect(recognizeFigmaPaste('<p>figma</p>')).toBeNull();
});

it('asks nobody but Figma for pictures', () => {
  const { pictures } = readFigmaClipboard(
    copied({
      imageHashes: {
        a: PICTURE,
        b: 'https://figma.com.example.test/x',
        c: 'http://blobs.figma.com/x',
        d: 'https://notfigma.com/x',
        e: 'not an address',
        f: 7,
      },
    }),
  )!;
  expect([...pictures]).toEqual([['a', PICTURE]]);
});

it('knows its first layer early and lands the page only, without an account', async () => {
  const design = paste(copied({}));
  expect(await design.lead).toEqual({
    name: 'Wrapped frame',
    size: { width: 100, height: 80 },
  });
  const ir = await design.convert(new AbortController().signal);
  expect(ir.pages.map(({ nodes }) => nodes.length)).toEqual([4]);
});

it('lands each of two copies read at once as itself', async () => {
  const name = 'Another frame';
  const other = currentLayoutFigArchive();
  other.set(
    new TextEncoder().encode(name),
    String.fromCharCode(...other).indexOf('Wrapped frame'),
  );
  const pastes = [paste(copied({})), paste(copied({}, other))];
  const names = ['Wrapped frame', name];
  const leads = await Promise.all(pastes.map(({ lead }) => lead));
  expect(leads.map((lead) => lead?.name)).toEqual(names);
  for (const at of [1, 0, 1]) {
    const { pages } = await pastes[at]!.convert(new AbortController().signal);
    expect(pages[0]!.nodes[0]!.name).toBe(names[at]);
  }
});

it('converts with the pictures it could fetch', async () => {
  const fetched = vi.fn(async (address: string) => {
    if (address.endsWith('/gone')) return new Response(null, { status: 403 });
    if (address.endsWith('/offline')) throw new TypeError('offline');
    return new Response('bytes');
  });
  vi.stubGlobal('fetch', fetched);
  const here = runner();
  const design = paste(
    copied({
      imageHashes: {
        a: PICTURE,
        b: `${PICTURE}/gone`,
        c: `${PICTURE}/offline`,
      },
    }),
    here,
  );
  await design.convert(new AbortController().signal);
  expect(fetched).toHaveBeenCalledTimes(3);
  const { pictures } = here.inputs.at(-1) as Parameters<
    typeof convertFigmaClipboardTask.run
  >[0];
  expect([...pictures.keys()]).toEqual(['a']);
});

it('stops with the paste, and says when the layers do not read', async () => {
  const gone = new AbortController();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      gone.abort();
      throw new DOMException('', 'AbortError');
    }),
  );
  const design = paste(copied({ imageHashes: { a: PICTURE } }));
  await expect(design.convert(gone.signal)).rejects.toThrow('abort');

  const broken = paste(copied({}, new Uint8Array([1, 2, 3])));
  expect(await broken.lead).toBeNull();
  await expect(
    broken.convert(new AbortController().signal),
  ).rejects.toMatchObject({ code: 'figma-copy-unreadable' });
});
