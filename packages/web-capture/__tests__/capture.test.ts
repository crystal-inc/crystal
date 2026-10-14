// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCapture } from '../src/bridge/capture';
import type { CaptureResponse } from '../src/bridge/protocol';
import type { extractPageLayers } from '../src/extract-page-layers';
import { createPicker, type Picker } from '../src/picker/picker';

const overlayHost = () =>
  document.querySelector<HTMLElement>('[data-crystal-capture-ignore]')!;

let picker: Picker | null = null;
afterEach(() => picker?.setPicking(false));

function setup(extract: typeof extractPageLayers) {
  document.body.innerHTML = `<main><canvas id="c"></canvas></main>`;
  picker = createPicker(() => {});
  picker.setPicking(true);
  picker.clearSelection();
  return createCapture({ picker, request: async () => null, extract });
}

describe('capture', () => {
  it('hides the picker overlay while extracting and restores it after', async () => {
    let visibilityDuring: string | null = null;
    const capture = setup(async () => {
      visibilityDuring = overlayHost().style.visibility;
      return { layerTree: {}, warnings: [] } as unknown as Awaited<ReturnType<typeof extractPageLayers>>;
    });
    const response = JSON.parse(await capture('page')) as CaptureResponse;
    expect(response.ok).toBe(true);
    expect(visibilityDuring).toBe('hidden');
    expect(overlayHost().style.visibility).toBe('');
  });

  it('restores the overlay when extraction fails', async () => {
    let visibilityDuring: string | null = null;
    const capture = setup(async () => {
      visibilityDuring = overlayHost().style.visibility;
      throw new Error('boom');
    });
    const response = JSON.parse(await capture('page')) as CaptureResponse;
    expect(response).toEqual({ ok: false, error: 'failed', message: 'boom' });
    expect(visibilityDuring).toBe('hidden');
    expect(overlayHost().style.visibility).toBe('');
  });

  it('marks the picker busy for exactly as long as a capture runs', async () => {
    setup(async () => ({}) as never);
    const markBusy = vi.spyOn(picker!, 'markBusy');
    let busyDuring = 0;
    let released = 0;
    markBusy.mockImplementation(() => {
      busyDuring += 1;
      return () => {
        released += 1;
      };
    });
    const capture = createCapture({
      picker: picker!,
      request: async () => null,
      extract: async () => {
        expect(busyDuring).toBe(1);
        expect(released).toBe(0);
        throw new Error('boom');
      },
    });
    await capture('page');
    expect(released).toBe(1);
  });

  it('captures without an overlay when picking is off', async () => {
    const capture = setup(async () => {
      expect(document.querySelector('[data-crystal-capture-ignore]')).toBeNull();
      return { layerTree: {}, warnings: [] } as unknown as Awaited<ReturnType<typeof extractPageLayers>>;
    });
    picker!.setPicking(false);
    expect(JSON.parse(await capture('page')).ok).toBe(true);
    picker!.setPicking(true);
    expect(overlayHost().style.visibility).toBe('');
  });
});
