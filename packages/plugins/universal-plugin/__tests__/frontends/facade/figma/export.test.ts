import { describe, it, expect } from 'vitest';
import {
  runFigmaPluginRich,
  type FigmaLike,
  type FigmaSessionLike,
} from '../../../../src/frontends/facade/figma/figmaFacade';
import { mapFigmaExportSettings, type FigmaExportSettings } from '../../../../src/frontends/facade/figma/node';
import { openPluginSession } from '../../../../src/frontends/session/openPluginSession';
import type { PluginModule } from '../../../../src/frontends/session/types';
import { createExport } from '../../../../src/frontends/runtime/export';
import { Unavailable, Unimplemented } from '../../../../src/errors';
import { makeFakeExportPort } from '../../runtime/_fakeSideChannels';
import { makeFakeSessionBackend, rich } from '../../../session/_fakeSessionBackend';

/**
 * Layer D — the figma EXPORT façade: `node.exportAsync(settings?)` maps onto the
 * neutral `runtime.export.exportNode(id, mapFigmaExportSettings(settings))`. SVG →
 * STRING, PNG/JPG/PDF → BYTES. Two levels: the pure
 * settings mapper, and the whole node → capability → port path over a fake port.
 */

describe('mapFigmaExportSettings (host settings → neutral)', () => {
  it('PNG carries its SCALE constraint + contentsOnly (default true)', () => {
    expect(mapFigmaExportSettings({ format: 'PNG', constraint: { type: 'SCALE', value: 2 } })).toEqual({
      format: 'png',
      scale: 2,
      contentsOnly: true,
    });
  });

  it('JPG maps + honors an explicit contentsOnly:false', () => {
    expect(mapFigmaExportSettings({ format: 'JPG', contentsOnly: false })).toEqual({
      format: 'jpg',
      scale: 1,
      contentsOnly: false,
    });
  });

  it('SVG and SVG_STRING both reduce to the neutral svg format', () => {
    expect(mapFigmaExportSettings({ format: 'SVG' }).format).toBe('svg');
    expect(mapFigmaExportSettings({ format: 'SVG_STRING' }).format).toBe('svg');
  });

  it('omitted settings default to figma’s PNG @1x, contentsOnly true', () => {
    expect(mapFigmaExportSettings()).toEqual({ format: 'png', scale: 1, contentsOnly: true });
  });

  it('PDF maps to the public neutral PDF format', () => {
    expect(mapFigmaExportSettings({ format: 'PDF' })).toEqual({
      format: 'pdf',
      contentsOnly: true,
    });
  });

  it('NEVER-SILENT: an unknown host format (JSON_REST_V1) throws Unavailable', () => {
    expect(() => mapFigmaExportSettings({ format: 'JSON_REST_V1' } as unknown as FigmaExportSettings)).toThrow(
      Unavailable,
    );
  });
});
describe('figma.node.exportAsync → runtime.export (session path)', () => {
  async function runExport(body: (figma: FigmaSessionLike) => Promise<void>, kind: 'rect' | 'slice' = 'rect'): Promise<ReturnType<typeof makeFakeExportPort>> {
    const port = makeFakeExportPort();
    const { backend } = makeFakeSessionBackend({ nodes: [rich({ id: 'n1', name: 'Hero', kind })] });
    backend.export = createExport(port);
    const plugin: PluginModule = { main: (api) => body(api as FigmaSessionLike) };
    const session = await openPluginSession(backend, 'figma', plugin);
    session.close();
    return port;
  }

  it('{format:"PNG"} → BYTES, and the port sees the mapped neutral png request', async () => {
    let out: Uint8Array | string | undefined;
    const port = await runExport(async (figma) => {
      out = await figma.getNodeById('n1')!.exportAsync({ format: 'PNG', constraint: { type: 'SCALE', value: 2 } });
    });
    expect(out).toBeInstanceOf(Uint8Array);
    expect(port.calls).toEqual([{ id: 'n1', opts: { format: 'png', scale: 2, contentsOnly: true } }]);
  });

  it('{format:"SVG"} → STRING containing <svg', async () => {
    let out: Uint8Array | string | undefined;
    await runExport(async (figma) => {
      out = await figma.getNodeById('n1')!.exportAsync({ format: 'SVG' });
    });
    expect(typeof out).toBe('string');
    expect(out).toContain('<svg');
  });

  it('{format:"PDF"} reaches the same public byte capability', async () => {
    let out: Uint8Array | string | undefined;
    const port = await runExport(async (figma) => {
      out = await figma.getNodeById('n1')!.exportAsync({ format: 'PDF' });
    }, 'slice');
    expect(out).toBeInstanceOf(Uint8Array);
    expect(port.calls).toEqual([
      { id: 'n1', opts: { format: 'pdf', contentsOnly: true } },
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
    const { backend } = makeFakeSessionBackend({ nodes: [rich({ id: 'n1' })], selection: ['n1'] });
    await expect(
      runFigmaPluginRich(backend, async (figma: FigmaLike) => {
        // No FacadeContext.export on the one-shot path → the strict proxy throws.
        figma.currentPage.selection[0]!.exportAsync({ format: 'PNG' });
      }),
    ).rejects.toBeInstanceOf(Unimplemented);
  });
});
