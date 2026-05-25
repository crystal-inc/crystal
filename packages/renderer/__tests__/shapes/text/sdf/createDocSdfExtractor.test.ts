import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { RegisteredFont } from '../../../../src/shapes/text/canvaskit/fontRegistry';

// Mock the two inner modules so we can assert the composer wires them
// together as advertised — codepoint scan once per doc, shape per font fire.
// `vi.hoisted` is required because `vi.mock` factories are lifted to the top
// of the file ahead of the surrounding `const`s.
const { scanMock, shapeMock } = vi.hoisted(() => ({
  scanMock: vi.fn(),
  shapeMock: vi.fn(),
}));

vi.mock('../../../../src/shapes/text/fonts/scanDocCodepoints', async () => {
  const actual = await vi.importActual<
    typeof import('../../../../src/shapes/text/fonts/scanDocCodepoints')
  >('../../../../src/shapes/text/fonts/scanDocCodepoints');
  return {
    ...actual,
    scanDocCodepoints: scanMock,
  };
});

vi.mock('../../../../src/shapes/text/canvaskit/shapeCodepointsToGlyphs', () => ({
  shapeCodepointsToGlyphs: shapeMock,
}));

import { createDocSdfExtractor } from '../../../../src/shapes/text/sdf/createDocSdfExtractor';
import { fontTupleKey } from '../../../../src/shapes/text/fonts/scanDocCodepoints';
import { registerMsdfFont, clearMsdfRegistry } from '../../../../src/shapes/text/msdf/msdfFontRegistry';

function fakeEntry(family: string, weight: number, italic: boolean): RegisteredFont {
  return {
    family,
    weight,
    italic,
    hash: 'h',
    typeface: {} as RegisteredFont['typeface'],
    fontFace: {} as RegisteredFont['fontFace'],
    buffer: new Uint8Array().buffer,
  };
}

beforeEach(() => {
  scanMock.mockReset();
  shapeMock.mockReset();
  clearMsdfRegistry();
});

describe('createDocSdfExtractor', () => {
  it('returns an async callable shaped for initSdfPrewarmHost', () => {
    const extract = createDocSdfExtractor({ getAllNodes: () => new Map() });
    expect(typeof extract).toBe('function');
    // No scan happens at factory time — scan is per-call.
    expect(scanMock).not.toHaveBeenCalled();
  });

  it('rescans the doc on every onFontRegistered fire so picker-added fonts find their codepoints', async () => {
    // Simulate: doc-open scan sees only Inter; later, after the user picks
    // Roboto and the typeface registers, a fresh scan picks up the Roboto
    // tuple that was just added by the mark change.
    const initialMap = new Map<string, Set<number>>();
    initialMap.set(fontTupleKey('Inter', 400, false), new Set([0x41]));
    const afterPickerMap = new Map<string, Set<number>>();
    afterPickerMap.set(fontTupleKey('Inter', 400, false), new Set([0x41]));
    afterPickerMap.set(fontTupleKey('Roboto', 400, false), new Set([0x42]));
    scanMock.mockReturnValueOnce(initialMap).mockReturnValueOnce(afterPickerMap);
    // shapeCodepointsToGlyphs now returns Map<codepoint, glyphId> — fixture
    // pairs the codepoint with a fake glyph id.
    shapeMock.mockResolvedValue(new Map([[0x42, 99]]));

    const extract = createDocSdfExtractor({ getAllNodes: () => new Map() });
    // First fire: Inter — present in both scans, works.
    await extract(fakeEntry('Inter', 400, false));
    // Second fire: Roboto — present only in the SECOND scan; without
    // per-call rescan this would resolve to empty and prewarm would skip.
    const result = await extract(fakeEntry('Roboto', 400, false));

    expect(scanMock).toHaveBeenCalledTimes(2);
    expect(shapeMock).toHaveBeenCalledTimes(2);
    expect(result).toEqual(new Map([[0x42, 99]]));
  });

  it('returns an empty set for a tuple absent from the codepoint map (no shape call)', async () => {
    scanMock.mockReturnValueOnce(new Map<string, Set<number>>());
    const extract = createDocSdfExtractor({ getAllNodes: () => new Map() });
    const result = await extract(fakeEntry('Inter', 400, false));
    expect(result).toEqual(new Map());
    expect(shapeMock).not.toHaveBeenCalled();
  });

  it('forwards the matching codepoint set to shapeCodepointsToGlyphs for a present tuple', async () => {
    const map = new Map<string, Set<number>>();
    const robotoCps = new Set([0x61, 0x62, 0x63]);
    map.set(fontTupleKey('Roboto', 700, true), robotoCps);
    scanMock.mockReturnValueOnce(map);
    shapeMock.mockResolvedValueOnce(new Map([[0x61, 11], [0x62, 22], [0x63, 33]]));

    const extract = createDocSdfExtractor({ getAllNodes: () => new Map() });
    const entry = fakeEntry('Roboto', 700, true);
    const result = await extract(entry);

    expect(shapeMock).toHaveBeenCalledTimes(1);
    const [calledEntry, calledCps] = shapeMock.mock.calls[0]!;
    expect(calledEntry).toBe(entry);
    expect(calledCps).toBe(robotoCps);
    expect(result).toEqual(new Map([[0x61, 11], [0x62, 22], [0x63, 33]]));
  });

  it('skips the shape call when the matching tuple has an empty codepoint set', async () => {
    const map = new Map<string, Set<number>>();
    map.set(fontTupleKey('Inter', 400, false), new Set());
    scanMock.mockReturnValueOnce(map);

    const extract = createDocSdfExtractor({ getAllNodes: () => new Map() });
    const result = await extract(fakeEntry('Inter', 400, false));
    expect(result).toEqual(new Map());
    expect(shapeMock).not.toHaveBeenCalled();
  });

  it('skips scan + shape entirely when static MSDF already covers the tuple', async () => {
    // Stage A bundled MSDF (e.g. Inter Regular) is registered at boot. When
    // the Inter TTF subsequently lands in CanvasKit and onFontRegistered fires
    // for it, we must NOT also dynamic-bake Inter — the static atlas is
    // higher quality and the dynamic run would overwrite the registry entry.
    registerMsdfFont({ family: 'Inter', weight: 400, italic: false, bitmapFontFamily: 'Inter-Regular' });

    const extract = createDocSdfExtractor({ getAllNodes: () => new Map() });
    const result = await extract(fakeEntry('Inter', 400, false));

    expect(result).toEqual(new Map());
    expect(scanMock).not.toHaveBeenCalled();
    expect(shapeMock).not.toHaveBeenCalled();
  });

  it('still bakes dynamically for variants NOT covered by static MSDF', async () => {
    // Inter Regular is bundled, but Inter ExtraBold (800) is not — its picker
    // selection must still trigger the dynamic SDF path.
    registerMsdfFont({ family: 'Inter', weight: 400, italic: false, bitmapFontFamily: 'Inter-Regular' });
    const map = new Map<string, Set<number>>();
    map.set(fontTupleKey('Inter', 800, false), new Set([0x41]));
    scanMock.mockReturnValueOnce(map);
    shapeMock.mockResolvedValueOnce(new Map([[0x41, 42]]));

    const extract = createDocSdfExtractor({ getAllNodes: () => new Map() });
    const result = await extract(fakeEntry('Inter', 800, false));

    expect(scanMock).toHaveBeenCalledTimes(1);
    expect(shapeMock).toHaveBeenCalledTimes(1);
    expect(result).toEqual(new Map([[0x41, 42]]));
  });
});
