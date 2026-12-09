import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { deflate } from 'pako';
import {
  createFigImportBudgetLedger,
  decompressFigChunk,
  parseFigFile,
} from '@/features/figma-import/parseFigFile';

describe('.fig resource budgets', () => {
  it('rejects a ZIP bomb from central-directory sizes before extracting entries', async () => {
    const zip = new JSZip();
    zip.file('canvas.fig', new Uint8Array(64 * 1024));
    const bytes = await zip.generateAsync({
      type: 'uint8array',
      compression: 'DEFLATE',
      compressionOptions: { level: 9 },
    });
    const file = new File([new Uint8Array(bytes)], 'bomb.fig');
    await expect(
      parseFigFile(file, { maxEntryExpandedBytes: 1024 }),
    ).rejects.toThrow(/too large|expanded-size/i);
  });

  it('stops zlib inflation at the small configured budget', () => {
    const compressed = deflate(new Uint8Array(128 * 1024));
    expect(() =>
      decompressFigChunk(compressed, 'zlib', {
        maxEntryExpandedBytes: 2048,
        maxTotalExpandedBytes: 2048,
        maxCompressionRatio: 10_000,
      }),
    ).toThrow(/too large|expanded-size/i);
  });

  it('counts individually-small ZIP entries against one cumulative limit', async () => {
    const zip = new JSZip();
    zip.file('images/a', new Uint8Array(700));
    zip.file('canvas.fig', new Uint8Array(700));
    const bytes = await zip.generateAsync({
      type: 'uint8array',
      compression: 'STORE',
    });
    await expect(
      parseFigFile(new File([new Uint8Array(bytes)], 'sum.fig'), {
        maxEntryExpandedBytes: 1000,
        maxTotalExpandedBytes: 1200,
        maxCompressionRatio: 10_000,
      }),
    ).rejects.toThrow(/cumulative|total/i);
  });

  it('shares the cumulative ledger across multiple inflated chunks', () => {
    const ledger = createFigImportBudgetLedger();
    const limits = {
      maxEntryExpandedBytes: 2000,
      maxTotalExpandedBytes: 2500,
      maxCompressionRatio: 10_000,
    };
    const compressed = deflate(new Uint8Array(1500));
    expect(decompressFigChunk(compressed, 'zlib', limits, ledger)).toHaveLength(
      1500,
    );
    expect(() =>
      decompressFigChunk(compressed, 'zlib', limits, ledger),
    ).toThrow(/cumulative/i);
  });
});
