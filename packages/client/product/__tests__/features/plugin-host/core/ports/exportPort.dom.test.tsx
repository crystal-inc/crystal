import { describe, expect, it } from 'vitest';
import { createExportReportBuilder, exportOk } from '@repo/engine/export';
import { createExportPort } from '@/features/plugin-host/core/ports/exportPort';

describe('createExportPort', () => {
  it('routes raster exports through the active render channel with normalized quality', async () => {
    const calls: unknown[] = [];
    const port = createExportPort({} as never, {
      getGraph: () => ({}) as never,
      serializeSvg: () => ({ svg: '<svg/>', report: { outcomes: [] } }),
      createText: () => ({ getPositionedText: () => null }),
      getRasterChannel: () => ({
        exportNode: async (id, opts) => {
          calls.push({ id, opts });
          return exportOk(
            new Uint8Array([1, 2, 3]),
            createExportReportBuilder().build(),
          );
        },
      }),
    });

    await expect(
      port.exportNode('n1', {
        format: 'jpg',
        scale: 2,
        quality: 0.8,
        contentsOnly: false,
      }),
    ).resolves.toEqual(new Uint8Array([1, 2, 3]));
    expect(calls).toEqual([
      {
        id: 'n1',
        opts: { format: 'jpg', scale: 2, quality: 80, contentsOnly: false },
      },
    ]);
  });
});
