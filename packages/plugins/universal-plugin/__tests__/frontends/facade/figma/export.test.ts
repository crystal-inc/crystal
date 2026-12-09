import { describe, it, expect } from 'vitest';
import {
  runFigmaPluginRich,
  type FigmaLike,
  type FigmaSessionLike,
} from '../../../../src/frontends/facade/figma/figmaFacade';
import {
  mapFigmaExportSettings,
  type FigmaExportSettings,
} from '../../../../src/frontends/facade/figma/node';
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
 * Layer D — the figma EXPORT façade: `node.exportAsync(settings?)` maps onto the
 * neutral `runtime.export.exportNode(id, mapFigmaExportSettings(settings))`. SVG →
 * STRING, PNG/JPG/PDF → BYTES. The session path observes the mapped options at
 * the host port, alongside the unsupported-settings and unavailable-bridge cases.
 */

describe('mapFigmaExportSettings (host settings → neutral)', () => {
  it('NEVER-SILENT: an unknown host format (JSON_REST_V1) throws Unavailable', () => {
    expect(() =>
      mapFigmaExportSettings({
        format: 'JSON_REST_V1',
      } as unknown as FigmaExportSettings),
    ).toThrow(Unavailable);
  });
});
describe('figma.node.exportAsync → runtime.export (session path)', () => {
  async function runExport(
    body: (figma: FigmaSessionLike) => Promise<void>,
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
      main: (api) => body(api as FigmaSessionLike),
    };
    const session = await openPluginSession(backend, 'figma', plugin);
    session.close();
    return port;
  }

  it('exports bytes and SVG text with the exact settings for each format', async () => {
    const port = await runExport(async (figma) => {
      const node = figma.getNodeById('n1')!;
      expect(await node.exportAsync()).toEqual(
        new Uint8Array([0x50, 10, 0xff]),
      );
      expect(
        await node.exportAsync({
          format: 'PNG',
          constraint: { type: 'SCALE', value: 2 },
        }),
      ).toEqual(new Uint8Array([0x50, 20, 0xff]));
      expect(
        await node.exportAsync({ format: 'JPG', contentsOnly: false }),
      ).toEqual(new Uint8Array([0x4a, 10, 0xff]));
      expect(await node.exportAsync({ format: 'SVG' })).toBe(
        '<svg data-id="n1" data-scale=""></svg>',
      );
      expect(await node.exportAsync({ format: 'SVG_STRING' })).toBe(
        '<svg data-id="n1" data-scale=""></svg>',
      );
      expect(
        await figma.getNodeById('slice')!.exportAsync({ format: 'PDF' }),
      ).toEqual(new Uint8Array([0x44, 10, 0xff]));
    });
    expect(port.calls).toEqual([
      { id: 'n1', opts: { format: 'png', scale: 1, contentsOnly: true } },
      { id: 'n1', opts: { format: 'png', scale: 2, contentsOnly: true } },
      { id: 'n1', opts: { format: 'jpg', scale: 1, contentsOnly: false } },
      { id: 'n1', opts: { format: 'svg', contentsOnly: true } },
      { id: 'n1', opts: { format: 'svg', contentsOnly: true } },
      { id: 'slice', opts: { format: 'pdf', contentsOnly: true } },
    ]);
  });

  it('keeps PDF unavailable for ordinary nodes', async () => {
    await expect(
      runExport(async (figma) => {
        await figma.getNodeById('n1')!.exportAsync({ format: 'PDF' });
      }),
    ).rejects.toBeInstanceOf(Unavailable);
  });
});

describe('figma.node.exportAsync gating (one-shot run has no export bridge)', () => {
  it('a one-shot rich run has no export capability → exportAsync throws Unimplemented', async () => {
    const { backend } = makeFakeSessionBackend({
      nodes: [rich({ id: 'n1' })],
      selection: ['n1'],
    });
    await expect(
      runFigmaPluginRich(backend, async (figma: FigmaLike) => {
        // No FacadeContext.export on the one-shot path → the strict proxy throws.
        figma.currentPage.selection[0]!.exportAsync({ format: 'PNG' });
      }),
    ).rejects.toBeInstanceOf(Unimplemented);
  });
});
