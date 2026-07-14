import { describe, it, expect } from 'vitest';
import { createExport, ExportEmptyError, type ExportPort } from '../../../src/frontends/runtime/export';
import type { ExportNodeOptions } from '../../../src/frontends/session/types';
import { makeFakeExportPort } from './_fakeSideChannels';

/** A port that resolves whatever the test hands it — for the never-silent empty guard. */
function fixedPort(result: Uint8Array | string): ExportPort {
  return { exportNode: async () => result };
}

describe('createExport (layer D neutral capability)', () => {
  it('svg → STRING (X1 serializer output flows through untouched)', async () => {
    const port = makeFakeExportPort();
    const exp = createExport(port);

    const svg = await exp.exportNode('n1', { format: 'svg' });

    expect(typeof svg).toBe('string');
    expect(svg).toContain('<svg');
  });

  it('png / jpg → BYTES (X2 raster output flows through untouched)', async () => {
    const port = makeFakeExportPort();
    const exp = createExport(port);

    const png = await exp.exportNode('n1', { format: 'png', scale: 2 });
    const jpg = await exp.exportNode('n1', { format: 'jpg' });

    expect(png).toBeInstanceOf(Uint8Array);
    expect(jpg).toBeInstanceOf(Uint8Array);
    expect((png as Uint8Array).byteLength).toBeGreaterThan(0);
  });

  it('forwards the exact (id, opts) to the host port', async () => {
    const port = makeFakeExportPort();
    const exp = createExport(port);
    const opts: ExportNodeOptions = { format: 'png', scale: 3, contentsOnly: false };

    await exp.exportNode('node-42', opts);

    expect(port.calls).toEqual([{ id: 'node-42', opts }]);
  });

  it('NEVER-SILENT: an empty byte buffer from the port rejects with ExportEmptyError', async () => {
    const exp = createExport(fixedPort(new Uint8Array(0)));
    await expect(exp.exportNode('gone', { format: 'png' })).rejects.toBeInstanceOf(ExportEmptyError);
  });

  it('NEVER-SILENT: an empty string from the port rejects with ExportEmptyError', async () => {
    const exp = createExport(fixedPort(''));
    await expect(exp.exportNode('gone', { format: 'svg' })).rejects.toBeInstanceOf(ExportEmptyError);
  });
});
