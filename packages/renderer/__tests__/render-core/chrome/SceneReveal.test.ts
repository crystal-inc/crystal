import { expect, it, vi } from 'vitest';
import { buildChromeState } from '../../../src/render-core/chrome/ChromeStateBuilder';
import { serializeChrome } from '../../../src/render-core/chrome/encodeChrome';
import { RenderCoreGraphBinding } from '../../../src/render-core/engine/RenderCoreGraphBinding';
import {
  CHROME_HEADER_SIZE,
  CHROME_HEADER_OFFSETS,
  CHROME_CURSOR_RECORD_SIZE,
  CHROME_SCENE_REVEAL_OFFSETS,
  CHROME_SCENE_REVEAL_RECORD_SIZE,
} from '../../../src/render-core/generated/deltaLayoutV2';

it('encodes screen presentation before the UTF-8 blob without changing scene records', () => {
  const state = buildChromeState({
    selection: null,
    hover: null,
    marquee: null,
    snapLines: [],
    theme: 'light',
    selectionColor: 0,
    componentSelectionColor: 0,
  });
  state.cursors.push({ x: 10, y: 20, color: 0xff0000ff, name: 'Żółw' });
  const baseline = serializeChrome(state);
  const bytes = serializeChrome({
    ...state,
    sceneReveals: [{ id: 73, clip: 0.5, opacity: 0 }],
  });
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  expect(bytes.length).toBe(baseline.length + CHROME_SCENE_REVEAL_RECORD_SIZE);
  expect(view.getUint16(CHROME_HEADER_OFFSETS.sceneRevealCount, true)).toBe(1);
  const offset = CHROME_HEADER_SIZE + CHROME_CURSOR_RECORD_SIZE;
  expect(view.getUint32(offset + CHROME_SCENE_REVEAL_OFFSETS.id, true)).toBe(
    73,
  );
  expect(view.getFloat32(offset + CHROME_SCENE_REVEAL_OFFSETS.clip, true)).toBe(
    0.5,
  );
  expect(
    view.getFloat32(offset + CHROME_SCENE_REVEAL_OFFSETS.opacity, true),
  ).toBe(0);
  expect(
    new TextDecoder().decode(
      bytes.subarray(offset + CHROME_SCENE_REVEAL_RECORD_SIZE),
    ),
  ).toBe('Żółw');
  expect(state).not.toHaveProperty('sceneReveals');
});

it('requests a frame only when the rendered reveal values change', () => {
  const requestComposition = vi.fn();
  const markDirty = vi.fn();
  const binding = new RenderCoreGraphBinding({
    getCore: () => null,
    isDestroyed: () => false,
    isReloadRequired: () => false,
    markDirty,
    requestComposition,
    requestRender: () => {},
    markNodesDirty: () => {},
    requestSceneStreamFrame: () => {},
    resetPushMemory: () => {},
    signalReloadRequired: () => {},
    resolveAssetBytes: () => null,
  });
  const hidden = { nodeId: 'frame', clip: 1, opacity: 0 };
  binding.sceneReveal.set([hidden]);
  binding.sceneReveal.set([{ ...hidden }]);
  expect(requestComposition).toHaveBeenCalledTimes(1);

  binding.sceneReveal.set([{ ...hidden, opacity: 0.5 }]);
  binding.sceneReveal.set([]);
  binding.sceneReveal.set([]);
  expect(requestComposition).toHaveBeenCalledTimes(3);
  expect(markDirty).not.toHaveBeenCalled();
});
