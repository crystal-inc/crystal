import { describe, it, expect } from 'vitest';
import type { Export } from '@penpot/plugin-types';
import {
  runPenpotPluginRich,
  type PenpotLike,
  type PenpotSessionLike,
} from '../../../../src/frontends/facade/penpot/penpotFacade';
import { mapPenpotExportConfig } from '../../../../src/frontends/facade/penpot/node';
import { openPluginSession } from '../../../../src/frontends/session/openPluginSession';
import type { PluginModule } from '../../../../src/frontends/session/types';
import { createExport } from '../../../../src/frontends/runtime/export';
import { Unavailable, Unimplemented } from '../../../../src/errors';
import { makeFakeExportPort } from '../../runtime/_fakeSideChannels';
import { makeFakeSessionBackend, rich } from '../../../session/_fakeSessionBackend';

/**
 * Layer D — the penpot EXPORT façade: `shape.export(config)` maps onto the SAME
 * neutral `runtime.export.exportNode` the figma façade uses. `jpeg` → the neutral
 * `jpg`, `svg` → STRING, and `pdf` → BYTES.
 */

describe('mapPenpotExportConfig (host config → neutral)', () => {
  it('png stays png (scale forwarded)', () => {
    expect(mapPenpotExportConfig({ type: 'png', scale: 2 })).toEqual({ format: 'png', scale: 2 });
  });

  it('jpeg → jpg', () => {
    expect(mapPenpotExportConfig({ type: 'jpeg', scale: 3 })).toEqual({ format: 'jpg', scale: 3 });
  });

  it('svg → svg', () => {
    expect(mapPenpotExportConfig({ type: 'svg' })).toEqual({ format: 'svg' });
  });

  it('pdf maps to the public neutral PDF format', () => {
    expect(mapPenpotExportConfig({ type: 'pdf' })).toEqual({ format: 'pdf' });
  });

  it('NEVER-SILENT: an unknown type throws Unavailable', () => {
    expect(() => mapPenpotExportConfig({ type: 'tiff' } as unknown as Export)).toThrow(Unavailable);
  });
});
describe('penpot.shape.export → runtime.export (session path)', () => {
  async function runExport(body: (penpot: PenpotSessionLike) => Promise<void>, kind: 'rect' | 'slice' = 'rect'): Promise<ReturnType<typeof makeFakeExportPort>> {
    const port = makeFakeExportPort();
    const { backend } = makeFakeSessionBackend({ nodes: [rich({ id: 'n1', kind })] });
    backend.export = createExport(port);
    const plugin: PluginModule = { main: (api) => body(api as PenpotSessionLike) };
    const session = await openPluginSession(backend, 'penpot', plugin);
    session.close();
    return port;
  }

  it('{type:"jpeg"} → BYTES, mapped to the neutral jpg request on the port', async () => {
    let out: Uint8Array | string | undefined;
    const port = await runExport(async (penpot) => {
      out = await penpot.currentPage.getShapeById('n1')!.export({ type: 'jpeg', scale: 2 });
    });
    expect(out).toBeInstanceOf(Uint8Array);
    expect(port.calls).toEqual([{ id: 'n1', opts: { format: 'jpg', scale: 2 } }]);
  });

  it('{type:"svg"} → STRING', async () => {
    let out: Uint8Array | string | undefined;
    await runExport(async (penpot) => {
      out = await penpot.currentPage.getShapeById('n1')!.export({ type: 'svg' });
    });
    expect(typeof out).toBe('string');
    expect(out).toContain('<svg');
  });

  it('{type:"pdf"} reaches the same public byte capability', async () => {
    let out: Uint8Array | string | undefined;
    const port = await runExport(async (penpot) => {
      out = await penpot.currentPage.getShapeById('n1')!.export({ type: 'pdf' });
    }, 'slice');
    expect(out).toBeInstanceOf(Uint8Array);
    expect(port.calls).toEqual([{ id: 'n1', opts: { format: 'pdf' } }]);
  });

  it('keeps pdf unavailable for ordinary shapes', async () => {
    await expect(
      runExport(async (penpot) => {
        await penpot.currentPage.getShapeById('n1')!.export({ type: 'pdf' });
      }),
    ).rejects.toBeInstanceOf(Unavailable);
  });
});

describe('penpot.shape.export gating (one-shot run has no export bridge)', () => {
  it('a one-shot rich run has no export capability → export throws Unimplemented', async () => {
    const { backend } = makeFakeSessionBackend({ nodes: [rich({ id: 'n1' })], selection: ['n1'] });
    await expect(
      runPenpotPluginRich(backend, async (penpot: PenpotLike) => {
        penpot.selection[0]!.export({ type: 'png' });
      }),
    ).rejects.toBeInstanceOf(Unimplemented);
  });
});
