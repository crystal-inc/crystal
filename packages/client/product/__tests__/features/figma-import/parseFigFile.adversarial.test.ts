import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import {
  parseFigFile,
  decompressFigChunk,
  DEFAULT_FIG_IMPORT_LIMITS,
  createFigImportBudgetLedger,
} from '@/features/figma-import/parseFigFile';

/**
 * Adversarial / malformed `.fig` archives. Every case must FAIL GRACEFULLY —
 * a clean typed rejection, never a crash, hang, or unbounded decompression.
 * The oversized / zip-bomb budget rejections proper live in
 * `parseFigFile.budgets.test.ts`; this file guards the malformed-input paths
 * (garbage bytes, truncated / undecodable kiwi chunks) plus one zip-bomb-shape
 * regression so the adversarial suite is self-contained.
 */

const FIG_KIWI_PRELUDE = 'fig-kiwi';

/** Assemble a raw fig-kiwi archive: prelude + version + `[u32 size][bytes]` chunks. */
function figKiwiArchive(chunks: Uint8Array[]): Uint8Array {
  const prelude = new TextEncoder().encode(FIG_KIWI_PRELUDE);
  const headerLen = prelude.length + 4; // + version u32
  let total = headerLen;
  for (const c of chunks) total += 4 + c.length;
  // Trailing padding: the reader loops while `offset + 4 < length`, so a final
  // chunk needs a few bytes after it to be read fully.
  total += 4;
  const out = new Uint8Array(total);
  out.set(prelude, 0);
  const view = new DataView(out.buffer);
  view.setUint32(prelude.length, 1, true); // version
  let off = headerLen;
  for (const c of chunks) {
    view.setUint32(off, c.length, true);
    off += 4;
    out.set(c, off);
    off += c.length;
  }
  return out;
}

function fileOf(bytes: Uint8Array, name = 'input.fig'): File {
  // Copy into an ArrayBuffer-backed view: BlobPart excludes SharedArrayBuffer-
  // backed arrays, which is what the wide Uint8Array type admits.
  return new File([new Uint8Array(bytes)], name);
}

describe('parseFigFile — adversarial inputs', () => {
  it('rejects unrecognized garbage bytes with a clean typed error', async () => {
    // Not a ZIP (no "PK") and not a fig-kiwi prelude — pure noise.
    const garbage = new Uint8Array(4096);
    for (let i = 0; i < garbage.length; i++) garbage[i] = (i * 37 + 11) & 0xff;
    await expect(parseFigFile(fileOf(garbage))).rejects.toMatchObject({
      code: 'invalid-format',
      userMessage: 'This .fig file uses an unsupported format.',
    });
  });

  it('rejects a fig-kiwi archive truncated to a single chunk', async () => {
    // A valid prelude + one chunk: the parser needs BOTH a schema and a data
    // chunk. A truncated archive (only one) is rejected, not silently accepted.
    const archive = figKiwiArchive([new Uint8Array(16)]);
    await expect(parseFigFile(fileOf(archive))).rejects.toMatchObject({
      code: 'invalid-archive',
      userMessage: 'This .fig file is incomplete or damaged.',
    });
  });

  it('rejects a fig-kiwi archive whose chunks are undecodable garbage without hanging', async () => {
    // Valid framing, two chunks — but the "schema" bytes are noise, so the kiwi
    // schema decode fails. It must throw cleanly (bounded read), never hang.
    const schema = new Uint8Array(256);
    for (let i = 0; i < schema.length; i++) schema[i] = (i * 53 + 7) & 0xff;
    const data = new Uint8Array(256).fill(0xab);
    const archive = figKiwiArchive([schema, data]);
    await expect(parseFigFile(fileOf(archive))).rejects.toThrow();
  });

  it('rejects a ZIP bomb by its declared expanded size before decompressing', async () => {
    // A highly-compressible entry whose advertised uncompressed size dwarfs a
    // tiny budget is rejected up-front — the bytes are never expanded. Zip-bomb
    // shape; the budget system is exercised in depth in the budgets suite.
    const zip = new JSZip();
    zip.file('canvas.fig', new Uint8Array(4 * 1024 * 1024));
    const bytes = await zip.generateAsync({
      type: 'uint8array',
      compression: 'DEFLATE',
      compressionOptions: { level: 9 },
    });
    await expect(
      parseFigFile(fileOf(bytes, 'bomb.fig'), { maxEntryExpandedBytes: 4096 }),
    ).rejects.toThrow(/too large|expanded-size/i);
  });
});

it('rejects a ZIP canvas with a bad kiwi prelude through an owned error code', async () => {
  const zip = new JSZip();
  zip.file('canvas.fig', new Uint8Array(20).fill(42));
  const bytes = await zip.generateAsync({ type: 'uint8array' });
  await expect(parseFigFile(fileOf(bytes))).rejects.toMatchObject({
    code: 'invalid-archive',
    userMessage: 'This .fig file is incomplete or damaged.',
  });
});

it('gives damaged compressed data a stable error code', () => {
  try {
    decompressFigChunk(
      new Uint8Array([120, 156, 255, 255]),
      'zlib',
      DEFAULT_FIG_IMPORT_LIMITS,
      createFigImportBudgetLedger(),
    );
    expect.fail('Damaged input must be refused');
  } catch (error) {
    expect(error).toMatchObject({
      code: 'invalid-compression',
      userMessage: 'This .fig file contains damaged compressed data.',
    });
  }
});

it('classifies a damaged ZIP and undecodable chunks without exposing library exceptions', async () => {
  await expect(
    parseFigFile(fileOf(new Uint8Array([80, 75, 0, 0, 0, 0, 0, 0]))),
  ).rejects.toMatchObject({ code: 'invalid-archive' });
  const archive = figKiwiArchive([
    new Uint8Array(256).fill(255),
    new Uint8Array(256).fill(255),
  ]);
  await expect(parseFigFile(fileOf(archive))).rejects.toMatchObject({
    code: 'invalid-archive',
  });
});
