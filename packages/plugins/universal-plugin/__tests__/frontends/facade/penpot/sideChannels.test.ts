import { describe, it, expect } from 'vitest';
import { penpotSessionFacade, type PenpotSessionLike } from '../../../../src/frontends/facade/penpot/penpotFacade';
import { Unimplemented } from '../../../../src/errors';
import { makeSideChannelRuntime } from '../_fakeSideChannelRuntime';
import { stubActionRunner } from '../_fakeUi';

/**
 * R5 layer D — the penpot side-channel façade. Penpot has no native notify /
 * clientStorage, a different media-upload shape, and an ill-fitting font model, so
 * these map onto `runtime.*` as DEGRADES (and clientStorage is UNAVAILABLE — never
 * constructed). These assert the degrade behavior + the never-silent clientStorage.
 */
function setup(): { penpot: PenpotSessionLike; ports: ReturnType<typeof makeSideChannelRuntime>['ports'] } {
  const { runtime, ports } = makeSideChannelRuntime();
  const penpot = penpotSessionFacade(runtime, stubActionRunner());
  return { penpot, ports };
}

describe('penpot.viewport → runtime.viewport (map)', () => {
  it('reads/writes center + zoom and frames node ids', () => {
    const { penpot, ports } = setup();

    expect(penpot.viewport.center).toEqual({ x: 10, y: 20 });
    penpot.viewport.zoom = 2;
    expect(ports.viewport.state.zoom).toBe(2);

    penpot.viewport.scrollAndZoomIntoView(['s1']);
    expect(ports.viewport.focused).toEqual([['s1']]);
  });
});

describe('penpot.notify → runtime.notify (DEGRADE — buttonless toast)', () => {
  it('shows a message with the non-button opts and NO button reaches the port', () => {
    const { penpot, ports } = setup();

    penpot.notify('Done', { timeout: 1500, error: true });

    expect(ports.notify.calls[0]).toEqual({
      message: 'Done',
      opts: { timeoutMs: 1500, error: true, button: undefined },
    });
    // structurally buttonless: PenpotNotifyOptions has no `button` field to pass.
    expect(ports.notify.calls[0]!.opts!.button).toBeUndefined();
  });
});

describe('penpot.uploadMediaData → runtime.image (DEGRADE — shape divergence)', () => {
  it('uploads bytes and returns { id: hash, name, mtype, data() } with the bytes round-tripping', async () => {
    const { penpot, ports } = setup();
    const bytes = new Uint8Array([7, 7, 7, 7]);

    const media = await penpot.uploadMediaData('hero', bytes, 'image/png');

    expect(ports.image.store.get(media.id)).toBe(bytes);
    expect(media.name).toBe('hero');
    expect(media.mtype).toBe('image/png');
    expect(await media.data()).toEqual(bytes);
    // recorded divergence: penpot's ImageData carries width/height — the crystal
    // registry doesn't decode them, so they are absent (not a silent 0).
    expect('width' in media).toBe(false);
    expect('height' in media).toBe(false);
  });
});

describe('penpot.fonts → runtime.fonts (DEGRADE — family listing only)', () => {
  it('all() returns the available families as { family, style }', async () => {
    const { penpot } = setup();
    expect(await penpot.fonts.all()).toEqual([
      { family: 'Inter', style: 'Regular' },
      { family: 'Inter', style: 'Bold' },
    ]);
  });
});

describe('penpot.clientStorage → UNAVAILABLE (never-silent)', () => {
  it('throws Unimplemented("penpot.clientStorage") — the capability is never constructed', () => {
    const { penpot } = setup();
    expect(() => (penpot as unknown as { clientStorage: unknown }).clientStorage).toThrow(Unimplemented);
    expect(() => (penpot as unknown as { clientStorage: unknown }).clientStorage).toThrow('penpot.clientStorage');
  });
});
