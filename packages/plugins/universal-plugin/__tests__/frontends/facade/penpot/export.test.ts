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
import {
  makeFakeSessionBackend,
  rich,
} from '../../../session/_fakeSessionBackend';

/**
 * Layer D — the penpot EXPORT façade: `shape.export(config)` maps onto the SAME
 * neutral `runtime.export.exportNode` the figma façade uses. `jpeg` → the neutral
 * `jpg`, `svg` → STRING, and `pdf` → BYTES.
 */

describe('mapPenpotExportConfig (host config → neutral)', () => {
  it('NEVER-SILENT: an unknown type throws Unavailable', () => {
    expect(() =>
      mapPenpotExportConfig({ type: 'tiff' } as unknown as Export),
    ).toThrow(Unavailable);
  });
});
describe('penpot.shape.export → runtime.export (session path)', () => {
  async function runExport(
    body: (penpot: PenpotSessionLike) => Promise<void>,
  ): Promise<ReturnType<typeof makeFakeExportPort>> {
    const port = makeFakeExportPort();
    const { backend } = makeFakeSessionBackend({
      nodes: [
        rich({ id: 'n1', kind: 'rect' }),
        rich({ id: 'slice', kind: 'slice' }),
      ],
    });
    backend.export = createExport(port);
    const plugin: PluginModule = {
      main: (api) => body(api as PenpotSessionLike),
    };
    const session = await openPluginSession(backend, 'penpot', plugin);
    session.close();
    return port;
  }

  it('exports pixels, SVG text and slice PDF with the matching neutral formats and scale', async () => {
    const port = await runExport(async (penpot) => {
      const shape = penpot.currentPage.getShapeById('n1')!;
      expect(await shape.export({ type: 'jpeg', scale: 2 })).toEqual(
        new Uint8Array([0x4a, 20, 0xff]),
      );
      expect(await shape.export({ type: 'jpeg', scale: 3 })).toEqual(
        new Uint8Array([0x4a, 30, 0xff]),
      );
      expect(await shape.export({ type: 'png', scale: 2 })).toEqual(
        new Uint8Array([0x50, 20, 0xff]),
      );
      expect(await shape.export({ type: 'svg' })).toBe(
        '<svg data-id="n1" data-scale=""></svg>',
      );
      expect(
        await penpot.currentPage.getShapeById('slice')!.export({ type: 'pdf' }),
      ).toEqual(new Uint8Array([0x44, 10, 0xff]));
    });
    expect(port.calls).toEqual([
      { id: 'n1', opts: { format: 'jpg', scale: 2 } },
      { id: 'n1', opts: { format: 'jpg', scale: 3 } },
      { id: 'n1', opts: { format: 'png', scale: 2 } },
      { id: 'n1', opts: { format: 'svg' } },
      { id: 'slice', opts: { format: 'pdf' } },
    ]);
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
    const { backend } = makeFakeSessionBackend({
      nodes: [rich({ id: 'n1' })],
      selection: ['n1'],
    });
    await expect(
      runPenpotPluginRich(backend, async (penpot: PenpotLike) => {
        penpot.selection[0]!.export({ type: 'png' });
      }),
    ).rejects.toBeInstanceOf(Unimplemented);
  });
});
