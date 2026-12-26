import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import {
  parsePenpotFile,
  type ParsedPenpotFile,
} from '@/features/penpot-import/parsePenpotFile';
import { parsePenpotFileInBackground } from '@/features/penpot-import/background/parsePenpotFileInBackground';
import { PenpotImportError } from '@/features/penpot-import/PenpotImportError';
import { BACKGROUND_TASKS } from '@/shared/background/backgroundTaskRegistry';
import { createBackgroundTaskRunner } from '@/shared/background/runBackgroundTask';
import { startFakeBackgroundWorker } from '../../shared/background/_fakeBackgroundWorker';

const FILE_ID = '73b59a94-3ea3-8189-8007-3d36adc8c3e3';
const PAGE_ID = '260aea33-4e55-808c-8007-3d4f2efe4230';
const ROOT_ID = '00000000-0000-0000-0000-000000000000';
const FRAME_ID = '11111111-1111-8111-8111-111111111111';
const CHILD_ID = '22222222-2222-8222-8222-222222222222';

function json(value: unknown): string {
  return JSON.stringify(value);
}

async function archive(mutate?: (zip: JSZip) => void): Promise<File> {
  const zip = new JSZip();
  zip.file(
    'manifest.json',
    json({
      version: 1,
      type: 'penpot/export-files',
      generatedBy: 'penpot/2.12.0',
      files: [{ id: FILE_ID, name: 'Layout sample', features: [] }],
      relations: [],
    }),
  );
  zip.file(
    `files/${FILE_ID}.json`,
    json({ id: FILE_ID, name: 'Layout sample', revn: 1, features: [] }),
  );
  zip.file(
    `files/${FILE_ID}/pages/${PAGE_ID}.json`,
    json({ id: PAGE_ID, name: 'Page 1', index: 0 }),
  );
  zip.file(
    `files/${FILE_ID}/pages/${PAGE_ID}/${ROOT_ID}.json`,
    json({
      id: ROOT_ID,
      name: 'Root Frame',
      type: 'frame',
      parentId: ROOT_ID,
      frameId: ROOT_ID,
      shapes: [FRAME_ID],
      x: 0,
      y: 0,
      width: 0,
      height: 0,
    }),
  );
  zip.file(
    `files/${FILE_ID}/pages/${PAGE_ID}/${FRAME_ID}.json`,
    json({
      id: FRAME_ID,
      pageId: PAGE_ID,
      name: 'Row',
      type: 'frame',
      parentId: ROOT_ID,
      frameId: ROOT_ID,
      shapes: [CHILD_ID],
      x: 100,
      y: 80,
      width: 240,
      height: 80,
      layout: 'flex',
      layoutFlexDir: 'row',
      layoutWrapType: 'nowrap',
      layoutGap: { rowGap: 8, columnGap: 12 },
      layoutPadding: { p1: 10, p2: 20, p3: 30, p4: 40 },
    }),
  );
  zip.file(
    `files/${FILE_ID}/pages/${PAGE_ID}/${CHILD_ID}.json`,
    json({
      id: CHILD_ID,
      pageId: PAGE_ID,
      name: 'Child',
      type: 'rect',
      parentId: FRAME_ID,
      frameId: FRAME_ID,
      x: 140,
      y: 100,
      width: 40,
      height: 20,
      layoutItemHSizing: 'fill',
      layoutItemVSizing: 'fix',
    }),
  );
  mutate?.(zip);
  const bytes = await zip.generateAsync({
    type: 'uint8array',
    compression: 'DEFLATE',
  });
  return new File([new Uint8Array(bytes)], 'layout.penpot');
}

async function forgeAdvertisedExpandedSize(
  file: File,
  targetName: string,
  expandedSize: number,
): Promise<File> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const view = new DataView(bytes.buffer);
  const decoder = new TextDecoder();
  for (let offset = 0; offset <= bytes.length - 46; offset += 1) {
    const signature = view.getUint32(offset, true);
    const local = signature === 0x04034b50;
    const central = signature === 0x02014b50;
    if (!local && !central) continue;
    const nameLength = view.getUint16(offset + (local ? 26 : 28), true);
    const nameOffset = offset + (local ? 30 : 46);
    const name = decoder.decode(
      bytes.subarray(nameOffset, nameOffset + nameLength),
    );
    if (name === targetName) {
      view.setUint32(offset + (local ? 22 : 24), expandedSize, true);
    }
  }
  return new File([bytes], file.name);
}

async function truncateAdvertisedCompressedSize(
  file: File,
  targetName: string,
): Promise<File> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const view = new DataView(bytes.buffer);
  const decoder = new TextDecoder();
  for (let offset = 0; offset <= bytes.length - 46; offset += 1) {
    const signature = view.getUint32(offset, true);
    const local = signature === 0x04034b50;
    const central = signature === 0x02014b50;
    if (!local && !central) continue;
    const nameLength = view.getUint16(offset + (local ? 26 : 28), true);
    const nameOffset = offset + (local ? 30 : 46);
    const name = decoder.decode(
      bytes.subarray(nameOffset, nameOffset + nameLength),
    );
    if (name !== targetName) continue;
    const sizeOffset = offset + (local ? 18 : 20);
    const compressedSize = view.getUint32(sizeOffset, true);
    view.setUint32(sizeOffset, Math.max(0, compressedSize - 1), true);
  }
  return new File([bytes], file.name);
}

describe('parsePenpotFile', () => {
  it('accepts empty ancillary files in an otherwise valid ZIP', async () => {
    const empty = await archive((zip) => {
      zip.file('optional.txt', '');
    });
    expect(await parsePenpotFile(empty)).toEqual(
      await parsePenpotFile(await archive()),
    );
  });
  it('reads the current v3 ZIP+JSON format in manifest/page/shape order', async () => {
    const parsed: ParsedPenpotFile = await parsePenpotFile(await archive());

    expect(parsed.generatedBy).toBe('penpot/2.12.0');
    expect(parsed.files).toHaveLength(1);
    expect(parsed.files[0]?.name).toBe('Layout sample');
    expect(parsed.files[0]?.pages).toHaveLength(1);
    expect(parsed.files[0]?.pages[0]?.name).toBe('Page 1');
    expect(parsed.files[0]?.pages[0]?.shapes.map((shape) => shape.id)).toEqual([
      ROOT_ID,
      FRAME_ID,
      CHILD_ID,
    ]);
    expect(parsed.files[0]?.pages[0]?.shapes[1]).toMatchObject({
      layout: 'flex',
      layoutFlexDir: 'row',
      layoutGap: { rowGap: 8, columnGap: 12 },
    });
  });

  it('rejects manifest identities that do not match their archive paths', async () => {
    const file = await archive((zip) => {
      zip.file(
        `files/${FILE_ID}/pages/${PAGE_ID}.json`,
        json({
          id: '33333333-3333-8333-8333-333333333333',
          name: 'Wrong page',
          index: 0,
        }),
      );
    });

    await expect(parsePenpotFile(file)).rejects.toThrow(/page id.*path/i);
  });

  it('rejects non-current manifests instead of guessing at legacy binaries', async () => {
    const file = await archive((zip) => {
      zip.file(
        'manifest.json',
        json({
          version: 2,
          type: 'penpot/export-files',
          files: [{ id: FILE_ID, name: 'Future', features: [] }],
        }),
      );
    });

    await expect(parsePenpotFile(file)).rejects.toThrow(/manifest version/i);
  });

  it('rejects an advertised ZIP bomb before extracting its contents', async () => {
    const file = await archive((zip) => {
      zip.file(
        'objects/44444444-4444-8444-8444-444444444444.bin',
        new Uint8Array(64 * 1024),
      );
    });

    await expect(
      parsePenpotFile(file, { maxEntryExpandedBytes: 1024 }),
    ).rejects.toThrow(/expanded-size/i);
  });

  it('stops inflation when the central directory understates expanded bytes', async () => {
    const source = await archive((zip) => {
      zip.file(
        'manifest.json',
        json({
          version: 1,
          type: 'penpot/export-files',
          generatedBy: 'penpot/2.12.0',
          files: [{ id: FILE_ID, name: 'Layout sample', features: [] }],
          relations: [],
          padding: 'x'.repeat(64 * 1024),
        }),
      );
    });
    const forged = await forgeAdvertisedExpandedSize(
      source,
      'manifest.json',
      512,
    );

    await expect(
      parsePenpotFile(forged, {
        maxEntryExpandedBytes: 1024,
        maxCompressionRatio: Number.MAX_SAFE_INTEGER,
      }),
    ).rejects.toThrow(/expanded-size/i);
  });

  it('rejects a declared expanded-size mismatch even when both sizes fit the budget', async () => {
    const forged = await forgeAdvertisedExpandedSize(
      await archive(),
      'manifest.json',
      1,
    );

    await expect(parsePenpotFile(forged)).rejects.toThrow(/size mismatch/i);
  });

  it('rejects an unfinished raw DEFLATE stream even when pako reports no error', async () => {
    const forged = await truncateAdvertisedCompressedSize(
      await archive(),
      'manifest.json',
    );

    await expect(parsePenpotFile(forged)).rejects.toThrow(/invalid deflate/i);
  });

  it('rejects a child whose parent manifest does not claim it', async () => {
    const file = await archive((zip) => {
      zip.file(
        `files/${FILE_ID}/pages/${PAGE_ID}/${FRAME_ID}.json`,
        json({
          id: FRAME_ID,
          pageId: PAGE_ID,
          name: 'Row',
          type: 'frame',
          parentId: ROOT_ID,
          frameId: FRAME_ID,
          shapes: [],
          x: 100,
          y: 80,
          width: 240,
          height: 80,
        }),
      );
    });

    await expect(parsePenpotFile(file)).rejects.toThrow(/does not list child/i);
  });

  it('rejects a shape whose containing-frame identity is missing or outside its ancestry', async () => {
    const file = await archive((zip) => {
      zip.file(
        `files/${FILE_ID}/pages/${PAGE_ID}/${CHILD_ID}.json`,
        json({
          id: CHILD_ID,
          pageId: PAGE_ID,
          name: 'Child',
          type: 'rect',
          parentId: FRAME_ID,
          frameId: '44444444-4444-8444-8444-444444444444',
          x: 140,
          y: 100,
          width: 40,
          height: 20,
        }),
      );
    });

    await expect(parsePenpotFile(file)).rejects.toThrow(/frameId.*ancestor/i);
  });
});

it('classifies an unsupported archive without leaking parser detail', async () => {
  const file = new File(['not a zip'], 'input.penpot');
  await expect(parsePenpotFile(file)).rejects.toMatchObject({
    code: 'unsupported-format',
    userMessage: 'This .penpot file uses an unsupported export format.',
  });
});

it('classifies a damaged ZIP through the importer instead of leaking its library exception', async () => {
  const file = new File(
    [new Uint8Array([80, 75, 0, 0, 0, 0, 0, 0])],
    'damaged.penpot',
  );
  await expect(parsePenpotFile(file)).rejects.toMatchObject({
    code: 'invalid-design',
    userMessage: 'This .penpot file contains invalid design data.',
  });
});

describe('parsing in the background', () => {
  const fakeWorkerRunner = () =>
    createBackgroundTaskRunner({
      start: () => startFakeBackgroundWorker(BACKGROUND_TASKS),
    });

  it('answers what parsing here answers, across a worker boundary', async () => {
    const runner = fakeWorkerRunner();
    const parsed = await parsePenpotFileInBackground(await archive(), {
      runner,
    });
    runner.dispose();
    expect(parsed).toStrictEqual(await parsePenpotFile(await archive()));
  });

  it('rebuilds a refusal as the error the import throws', async () => {
    const runner = fakeWorkerRunner();
    const file = new File(
      [new Uint8Array([80, 75, 0, 0, 0, 0, 0, 0])],
      'damaged.penpot',
    );
    const failure = parsePenpotFileInBackground(file, { runner });
    await expect(failure).rejects.toBeInstanceOf(PenpotImportError);
    await expect(failure).rejects.toMatchObject({
      code: 'invalid-design',
      userMessage: 'This .penpot file contains invalid design data.',
    });
    runner.dispose();
  });
});
