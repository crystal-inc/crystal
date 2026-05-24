import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../../src/shapes/text/canvaskit/loader', () => ({
  loadCanvasKit: vi.fn(async () => ({
    Typeface: { MakeTypefaceFromData: () => ({ delete: vi.fn() }) },
  })),
}));

import {
  registerFont,
  onFontRegistered,
  clearFontRegistry,
} from '../../../../src/shapes/text/canvaskit/fontRegistry';

beforeEach(() => clearFontRegistry());

describe('onFontRegistered listener hook', () => {
  it('fires after each successful registerFont call with the new entry', async () => {
    const listener = vi.fn();
    onFontRegistered(listener);
    const buf = new Uint8Array([1, 2, 3]).buffer;
    await registerFont('Inter', buf as ArrayBuffer, { weight: 400, italic: false });
    expect(listener).toHaveBeenCalledTimes(1);
    const callArg = listener.mock.calls[0]![0];
    expect(callArg.family).toBe('Inter');
    expect(callArg.weight).toBe(400);
    expect(callArg.italic).toBe(false);
  });
  it('unsubscribe() removes the listener', async () => {
    const listener = vi.fn();
    const unsub = onFontRegistered(listener);
    unsub();
    await registerFont('Roboto', new Uint8Array([4]).buffer as ArrayBuffer);
    expect(listener).not.toHaveBeenCalled();
  });
});
