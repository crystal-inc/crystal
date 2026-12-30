import { afterEach, describe, expect, it } from 'vitest';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { createNode, buildTextDocFragment } from '@repo/engine/nodes';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { MAX_ENTRY_BYTES, pack, unpack } from '../../src/container/container';
import { collectAssets, restoreAssets } from '../../src/scene/assets';
import { fromWorkspace } from '../../src/scene/fromWorkspace';

let doc: WorkspaceDoc;
afterEach(async () => {
  await doc?.destroy();
});

describe('container', () => {
  it('collects and restores multiple subsets, variable axes and fallback identity without loss', async () => {
    doc = await WorkspaceTesting.open({ workspaceId: 'font-metadata-source' });
    const fonts = [
      {
        id: 'face-latin',
        family: 'Face',
        weight: 400,
        italic: false,
        bytes: new Uint8Array([1]),
        subsetTag: 'latin',
        unicodeRanges: [[0, 127]] as const,
        axes: { wght: 400, wdth: 95 },
        bundled: true,
        isFallback: false,
      },
      {
        id: 'face-arabic',
        family: 'Face',
        weight: 400,
        italic: false,
        bytes: new Uint8Array([2]),
        subsetTag: 'arabic',
        unicodeRanges: [[0x600, 0x6ff]] as const,
        axes: { wght: 400, wdth: 95 },
        bundled: false,
        isFallback: false,
      },
      {
        id: 'fallback',
        family: 'Fallback',
        weight: 400,
        italic: false,
        bytes: new Uint8Array([3]),
        subsetTag: 'symbols',
        unicodeRanges: [[0x2600, 0x26ff]] as const,
        isFallback: true,
      },
    ];
    for (const font of fonts) doc.addFont(font);
    const assets = await collectAssets(doc, fromWorkspace(doc));
    const parsed = unpack(pack({ text: 'x', ...assets }));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) throw Error(parsed.error);
    const fresh = await WorkspaceTesting.open({
      workspaceId: 'font-metadata-destination',
    });
    try {
      restoreAssets(fresh, parsed.bundle);
      expect(fresh.getFonts()).toEqual(fonts);
    } finally {
      await fresh.destroy();
    }
  });

  it('rejects invalid optional font metadata', () => {
    const invalidMetadata = [
      ['subsetTag', 10],
      ['unicodeRanges', null],
      ['unicodeRanges', [[0]]],
      ['unicodeRanges', [[-1, 127]]],
      ['unicodeRanges', [[128, 127]]],
      ['unicodeRanges', [[0, 0x110000]]],
      ['axes', null],
      ['axes', { wght: '400' }],
      ['axes', { wght: null }],
      ['bundled', 'yes'],
      ['isFallback', 1],
    ] as const;
    const bytes = pack({
      text: 'x',
      images: new Map(),
      fonts: [
        {
          id: 'font',
          family: 'Face',
          weight: 400,
          italic: false,
          bytes: new Uint8Array([1]),
        },
      ],
    });
    const entries = unzipSync(bytes);
    const parsed = unpack(bytes);
    if (!parsed.ok) throw Error(parsed.error);

    for (const [key, value] of invalidMetadata) {
      const manifest = {
        ...parsed.manifest,
        fonts: parsed.manifest.fonts.map((font) => ({ ...font, [key]: value })),
      };
      const invalid = zipSync({
        ...entries,
        'manifest.json': strToU8(JSON.stringify(manifest)),
      });
      expect(unpack(invalid), `${key}=${JSON.stringify(value)}`).toMatchObject({
        ok: false,
      });
    }
  });

  it('packs and unpacks text, images and fonts with verified hashes', () => {
    const bundle = {
      text: '<Crystal version="1" baseFontSize={16}>\n</Crystal>\n',
      images: new Map([['img-1', new Uint8Array([1, 2, 3])]]),
      fonts: [
        {
          id: 'inter-400',
          family: 'Inter',
          weight: 400,
          italic: false,
          bytes: new Uint8Array([9, 9]),
        },
      ],
    };
    const bytes = pack(bundle);
    const entries = unzipSync(bytes);
    expect(Object.keys(entries).sort()).toEqual([
      'assets/fonts/inter-400',
      'assets/images/img-1',
      'design.crystal',
      'manifest.json',
    ]);
    const result = unpack(bytes);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.bundle.text).toBe(bundle.text);
    expect([...result.bundle.images.get('img-1')!]).toEqual([1, 2, 3]);
    expect(result.bundle.fonts).toEqual(bundle.fonts);
    expect(result.manifest.images[0]?.byteLength).toBe(3);
  });

  it('stores a picture that is already compressed as it is, and deflates the rest', () => {
    const noise = Uint8Array.from({ length: 4096 }, (_, i) => i % 7);
    const starting = (...head: number[]) => {
      const bytes = noise.slice();
      bytes.set(head);
      return bytes;
    };
    const text = (value: string) =>
      [...value].map((char) => char.charCodeAt(0));
    const images = new Map([
      ['jpeg', starting(0xff, 0xd8, 0xff)],
      ['png', starting(0x89, ...text('PNG'))],
      ['webp', starting(...text('RIFF'), 0, 0, 0, 0, ...text('WEBP'))],
      ['avif', starting(0, 0, 0, 28, ...text('ftypavif'))],
      ['bitmap', starting(...text('BM'))],
    ]);
    const file = pack({ text: 'design '.repeat(500), images, fonts: [] });

    const stored: string[] = [];
    unzipSync(file, {
      filter: ({ name, compression }) => {
        if (compression === 0) stored.push(name);
        return false;
      },
    });
    expect(stored).toEqual(
      ['jpeg', 'png', 'webp', 'avif'].map((key) => `assets/images/${key}`),
    );
    const read = unpack(file);
    expect(read.ok && read.bundle.images).toEqual(images);
  });

  it('rejects a tampered asset, a missing manifest and a foreign entry', () => {
    const good = pack({
      text: 'x',
      images: new Map([['k', new Uint8Array([1])]]),
      fonts: [],
    });
    const entries = unzipSync(good);
    entries['assets/images/k'] = new Uint8Array([2]);
    expect(unpack(zipSync(entries))).toMatchObject({
      ok: false,
      error: expect.stringContaining('k'),
    });
    const noManifest = { ...unzipSync(good) };
    delete noManifest['manifest.json'];
    expect(unpack(zipSync(noManifest))).toMatchObject({
      ok: false,
      error: expect.stringContaining('manifest'),
    });
    const foreign = { ...unzipSync(good), 'evil/../x': strToU8('boo') };
    expect(unpack(zipSync(foreign))).toMatchObject({
      ok: false,
      error: expect.stringContaining('evil'),
    });
    expect(unpack(new Uint8Array([0, 1, 2]))).toMatchObject({
      ok: false,
      reason: 'invalid',
    });
    expect(strFromU8(unzipSync(good)['design.crystal']!)).toBe('x');
  });

  it('collects only referenced images plus every font, and restores them', async () => {
    doc = await WorkspaceTesting.open({ workspaceId: 'assets-1' });
    doc.addImage('used', new Uint8Array([1]));
    doc.addImage('text-used', new Uint8Array([4]));
    doc.addImage('unused', new Uint8Array([2]));
    doc.addFont({
      id: 'inter-700',
      family: 'Inter',
      weight: 700,
      italic: false,
      bytes: new Uint8Array([3]),
    });
    await doc.atomic('img', () => {
      const image = createNode('image', {
        transform: { x: 0, y: 0, width: 10, height: 10 },
        image: { src: 'used', fit: 'fill' },
      });
      image.id = 'i';
      image.name = 'I';
      doc.getPages()[0]!.sceneGraph.addNode(image, null);
      const text = createNode('text');
      text.components.text!.doc = buildTextDocFragment([
        {
          runs: [
            {
              text: 'Image',
              marks: [
                {
                  type: 'fills',
                  attrs: {
                    value: [
                      {
                        paint: {
                          type: 'image',
                          imageHash: 'text-used',
                          scaleMode: 'fill',
                        },
                        opacity: 1,
                        visible: true,
                      },
                    ],
                  },
                },
              ],
            },
          ],
        },
      ]);
      doc.getPages()[0]!.sceneGraph.addNode(text, null);
    });
    const assets = await collectAssets(doc, fromWorkspace(doc));
    expect([...assets.images.keys()]).toEqual(['used', 'text-used']);
    expect(assets.fonts.map((f) => f.id)).toEqual(['inter-700']);

    const fresh = await WorkspaceTesting.open({ workspaceId: 'assets-2' });
    restoreAssets(fresh, {
      text: '',
      images: assets.images,
      fonts: assets.fonts,
    });
    expect([...fresh.getImage('used')!]).toEqual([1]);
    expect(fresh.getFont('inter-700')?.weight).toBe(700);
    await fresh.destroy();
  });

  it('rejects a hostile manifest structurally instead of throwing', () => {
    const design = strToU8('x');
    const zipOf = (manifestJson: string): Uint8Array =>
      zipSync({
        'design.crystal': design,
        'manifest.json': strToU8(manifestJson),
      });

    expect(() => unpack(zipOf('null'))).not.toThrow();
    expect(unpack(zipOf('null'))).toMatchObject({ ok: false });

    const withImages = (images: unknown): string =>
      JSON.stringify({
        formatVersion: 1,
        design: { sha256: 'x', byteLength: 1 },
        images,
        fonts: [],
      });
    expect(() => unpack(zipOf(withImages([null])))).not.toThrow();
    expect(unpack(zipOf(withImages([null])))).toMatchObject({ ok: false });

    const withFonts = (fonts: unknown): string =>
      JSON.stringify({
        formatVersion: 1,
        design: { sha256: 'x', byteLength: 1 },
        images: [],
        fonts,
      });
    expect(() => unpack(zipOf(withFonts([{}])))).not.toThrow();
    expect(unpack(zipOf(withFonts([{}])))).toMatchObject({ ok: false });

    const wrongVersion = JSON.stringify({
      formatVersion: 2,
      design: { sha256: 'x', byteLength: 1 },
      images: [],
      fonts: [],
    });
    expect(() => unpack(zipOf(wrongVersion))).not.toThrow();
    expect(unpack(zipOf(wrongVersion))).toMatchObject({ ok: false });
  });

  it('fails the export before saving an image that exceeds the v1 reader limit', () => {
    const bytes = new Uint8Array(MAX_ENTRY_BYTES + 1);
    expect(() =>
      pack({ text: 'x', images: new Map([['photo', bytes]]), fonts: [] }),
    ).toThrow(/assets\/images\/photo.*size/i);
  });

  it('rejects a container entry over the decompressed-size cap without inflating it', () => {
    const bytes = pack({
      text: 'x'.repeat(5000),
      images: new Map(),
      fonts: [],
    });
    // The full zip is well under MAX_CONTAINER_BYTES; a tiny per-entry cap is what exercises
    // the bound cheaply, standing in for the production MAX_ENTRY_BYTES default.
    const result = unpack(bytes, { maxEntryBytes: 1000 });
    expect(result).toMatchObject({
      ok: false,
      reason: 'too-large',
      error: expect.stringContaining('design.crystal'),
    });
  });

  it('rejects an asset entry the manifest does not list', () => {
    const good = pack({
      text: 'x',
      images: new Map([['k', new Uint8Array([1])]]),
      fonts: [],
    });
    const entries = unzipSync(good);
    entries['assets/images/extra'] = new Uint8Array([9]);
    expect(unpack(zipSync(entries))).toMatchObject({
      ok: false,
      error: expect.stringContaining('extra'),
    });
  });
});
