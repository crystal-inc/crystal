import { describe, expect, it } from 'vitest';
import {
  capturedPayloadBytes,
  utf8Bytes,
} from '@/features/editor/core/browser/capturedPayload';

const tree = (layerTree: unknown) => ({
  ok: true as const,
  layerTree,
  warnings: [],
});

describe('capturedPayloadBytes', () => {
  it('is the UTF-8 size of the layer tree as JSON', () => {
    for (const layerTree of [
      { root: { kind: 'frame', children: [{ text: 'Grüße, 世界 🎉' }] } },
      { assets: [{ id: 'a', dataUrl: 'data:image/png;base64,AAAA' }] },
      [1, 2.5, true, null, 'x'],
    ])
      expect(capturedPayloadBytes(tree(layerTree))).toBe(
        new TextEncoder().encode(JSON.stringify(layerTree)).length,
      );
  });

  it('counts bytes, not UTF-16 code units', () => {
    expect(utf8Bytes('é')).toBe(2);
    expect(utf8Bytes('世')).toBe(3);
    expect(utf8Bytes('🎉')).toBe(4);
    expect(utf8Bytes('ascii')).toBe(5);
  });
});
