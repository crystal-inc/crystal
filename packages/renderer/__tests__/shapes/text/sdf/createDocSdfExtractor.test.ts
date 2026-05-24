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
});

describe('createDocSdfExtractor', () => {
  it('returns an async callable shaped for initSdfPrewarmHost', () => {
    scanMock.mockReturnValueOnce(new Map());
    const extract = createDocSdfExtractor({ getAllNodes: () => new Map() });
    expect(typeof extract).toBe('function');
  });

  it('scans the doc exactly once even across many onFontRegistered fires', async () => {
    scanMock.mockReturnValueOnce(new Map<string, Set<number>>());
    shapeMock.mockResolvedValue(new Set<number>());

    const extract = createDocSdfExtractor({ getAllNodes: () => new Map() });
    await extract(fakeEntry('Inter', 400, false));
    await extract(fakeEntry('Roboto', 700, true));
    await extract(fakeEntry('Inter', 400, false));

    expect(scanMock).toHaveBeenCalledTimes(1);
  });

  it('returns an empty set for a tuple absent from the codepoint map (no shape call)', async () => {
    scanMock.mockReturnValueOnce(new Map<string, Set<number>>());
    const extract = createDocSdfExtractor({ getAllNodes: () => new Map() });
    const result = await extract(fakeEntry('Inter', 400, false));
    expect(result).toEqual(new Set());
    expect(shapeMock).not.toHaveBeenCalled();
  });

  it('forwards the matching codepoint set to shapeCodepointsToGlyphs for a present tuple', async () => {
    const map = new Map<string, Set<number>>();
    const robotoCps = new Set([0x61, 0x62, 0x63]);
    map.set(fontTupleKey('Roboto', 700, true), robotoCps);
    scanMock.mockReturnValueOnce(map);
    shapeMock.mockResolvedValueOnce(new Set([11, 22, 33]));

    const extract = createDocSdfExtractor({ getAllNodes: () => new Map() });
    const entry = fakeEntry('Roboto', 700, true);
    const result = await extract(entry);

    expect(shapeMock).toHaveBeenCalledTimes(1);
    const [calledEntry, calledCps] = shapeMock.mock.calls[0]!;
    expect(calledEntry).toBe(entry);
    expect(calledCps).toBe(robotoCps);
    expect(result).toEqual(new Set([11, 22, 33]));
  });

  it('skips the shape call when the matching tuple has an empty codepoint set', async () => {
    const map = new Map<string, Set<number>>();
    map.set(fontTupleKey('Inter', 400, false), new Set());
    scanMock.mockReturnValueOnce(map);

    const extract = createDocSdfExtractor({ getAllNodes: () => new Map() });
    const result = await extract(fakeEntry('Inter', 400, false));
    expect(result).toEqual(new Set());
    expect(shapeMock).not.toHaveBeenCalled();
  });
});
