import { fc, it } from '@fast-check/vitest';
import { afterEach, expect, vi } from 'vitest';
import type { WebImportLayerNode } from '@repo/api-contracts';
import type { CaptureHost } from '../src';
import { rekeyLocalComponent } from '../src/pipeline/local-component-keys';

afterEach(() => vi.unstubAllGlobals());
const frame = (
  key: number,
): Extract<WebImportLayerNode, { kind: 'frame' }> => ({
  kind: 'frame',
  name: 'Local component',
  rect: { x: 0, y: 0, width: 400, height: 200 },
  fills: [],
  opacity: 1,
  cornerRadius: 0,
  clipsContent: true,
  children: [],
  interaction: { sourceKey: key },
});
const host: CaptureHost = {
  newStateKey: () => '__keys',
  evaluate: (fn, arg) => Promise.resolve(fn(arg)),
  readLoadedAsset: async () => null,
  readStyleSheets: async () => [],
  normalizeFont: async () => null,
  imageSize: async () => null,
  captureVisualRegion: async () => null,
};

it.prop([
  fc.uniqueArray(fc.integer({ min: 0, max: 1000 }), {
    minLength: 3,
    maxLength: 8,
  }),
  fc.integer({ min: 1001, max: 100000 }),
])(
  'preserves every local reference and source identity in disjoint reserved key spaces',
  async (sourceKeys, first) => {
    const identity = { next: first };
    vi.stubGlobal('__keys_identity', identity);
    const root = frame(sourceKeys[0]!);
    root.children = sourceKeys.slice(1).map(frame);
    root.children[0]!.interaction!.originSourceKey = 42;
    root.interaction = {
      ...root.interaction,
      position: { kind: 'sticky', top: 0, containerSourceKey: sourceKeys[1]! },
      scrollContainer: {
        left: 0,
        top: 0,
        width: 800,
        height: 200,
        initialIndex: 0,
        loop: false,
        stops: [{ left: 0, top: 0 }],
        controls: [{ sourceKey: sourceKeys[1]!, action: 'next' }],
        selectionStyles: [
          { sourceKey: sourceKeys[2]!, states: [{ index: 0, opacity: 1 }] },
        ],
      },
      scrollScene: {
        start: 0,
        end: 1000,
        activeEnd: 800,
        top: 0,
        initialIndex: 0,
        states: [{ sourceKey: sourceKeys[2]!, from: 0 }],
        controls: [
          { sourceKey: sourceKeys[1]!, action: 'select', index: 0 },
          { sourceKey: 1000000, action: 'exit' },
        ],
      },
    };
    const keys = await rekeyLocalComponent(host, root, '__keys_identity');
    expect([...keys.values()]).toEqual(
      sourceKeys.map((_, index) => first + index),
    );
    expect(root.interaction.position?.containerSourceKey).toBe(
      keys.get(sourceKeys[1]!),
    );
    expect(root.interaction.scrollContainer?.controls[0]?.sourceKey).toBe(
      keys.get(sourceKeys[1]!),
    );
    expect(
      root.interaction.scrollContainer?.selectionStyles?.[0]?.sourceKey,
    ).toBe(keys.get(sourceKeys[2]!));
    expect(root.interaction.scrollScene?.states[0]?.sourceKey).toBe(
      keys.get(sourceKeys[2]!),
    );
    expect(
      root.interaction.scrollScene?.controls.map(
        (control) => control.sourceKey,
      ),
    ).toEqual([keys.get(sourceKeys[1]!), 1000000]);
    expect(root.interaction.originSourceKey).toBe(sourceKeys[0]);
    expect(root.children[0]!.interaction!.originSourceKey).toBe(42);
    expect(identity.next).toBe(first + sourceKeys.length);
    const later = frame(identity.next++); // A DOM remount receives the next unreserved identity.
    const laterSource = later.interaction!.sourceKey!;
    const laterKeys = await rekeyLocalComponent(host, later, '__keys_identity');
    expect(
      new Set([...keys.values(), laterSource, ...laterKeys.values()]).size,
    ).toBe(sourceKeys.length + 2);
  },
);
