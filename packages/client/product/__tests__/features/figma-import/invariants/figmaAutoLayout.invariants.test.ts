import { fc, it } from '@fast-check/vitest';
import { expect } from 'vitest';
import {
  decodeFigmaPrimaryAxisAlignment,
  type FigmaLayoutSurface,
} from '@/features/figma-import/convertLayout';
import { normalizeFigmaAutoLayout } from '@/features/figma-import/normalizeAutoLayout';
import type { FigmaNodeChange } from '@/features/figma-import/parseFigFile';

const currentSurface = fc.constantFrom<FigmaLayoutSurface>(
  'fig-current',
  'plugin-current',
  'rest-current',
);
const currentDistribution = fc.constantFrom(
  ['SPACE_BETWEEN', 'between'] as const,
  ['SPACE_AROUND', 'around'] as const,
  ['SPACE_EVENLY', 'evenly'] as const,
);
const finiteLength = fc.oneof(
  fc.constantFrom(0, 0.009, 0.01, 1_000_000),
  fc.double({
    min: -1_000_000,
    max: 1_000_000,
    noNaN: true,
    noDefaultInfinity: true,
  }),
);
const dimension = fc.oneof(
  fc.constantFrom(0, 0.009, 0.01, 1_000_000),
  fc.double({ min: 0, max: 1_000_000, noNaN: true, noDefaultInfinity: true }),
);

const provenanceCase = fc.oneof(
  fc
    .tuple(currentSurface, currentDistribution)
    .map(([surface, [rawValue, expected]]) => ({
      kind: 'known' as const,
      surface,
      rawValue,
      expected,
    })),
  fc.string().map((value) => ({
    kind: 'future' as const,
    surface: 'rest-current' as const,
    rawValue: `FUTURE_${value}`,
  })),
  fc.constant({
    kind: 'ambiguous' as const,
    surface: 'unknown' as const,
    rawValue: 'SPACE_EVENLY',
  }),
);

it.prop([provenanceCase])(
  '[AL-E2E-IMPORT-008][AL-PROPERTY-019] maps known source provenance and diagnoses ambiguous or future tokens without coercion',
  (scenario) => {
    const decoded = decodeFigmaPrimaryAxisAlignment({
      surface: scenario.surface,
      revision: 'generated',
      rawValue: scenario.rawValue,
    });
    if (scenario.kind === 'known') {
      expect(decoded).toEqual({ value: scenario.expected, diagnostics: [] });
      return;
    }
    expect(decoded.value).toBeNull();
    expect(decoded.diagnostics).toEqual([
      expect.objectContaining({
        code:
          scenario.kind === 'ambiguous'
            ? 'ambiguous-token'
            : 'unknown-token',
      }),
    ]);
  },
);

it.prop(
  [
    dimension,
    dimension,
    finiteLength,
    finiteLength,
    finiteLength,
    finiteLength,
  ],
  {
    numRuns: 200,
  },
)(
  '[AL-E2E-IMPORT-007] makes legacy padding current-legal and is byte-idempotent on its own output',
  (width, height, left, right, top, bottom) => {
    const source = {
      stackMode: 'HORIZONTAL',
      stackJustify: 'MIN',
      stackHorizontalPadding: left,
      stackVerticalPadding: top,
      stackPaddingRight: right,
      stackPaddingBottom: bottom,
      size: { x: width, y: height },
      transform: { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 },
    } as FigmaNodeChange;
    const first = normalizeFigmaAutoLayout({
      kind: 'figma-source',
      nodeChange: source,
      children: [],
    })!;
    const report: string[] = [];
    const second = normalizeFigmaAutoLayout(
      {
        kind: 'current-authored',
        flexLayout: first.flexLayout,
      },
      (feature, reason) => report.push(`${feature}: ${reason}`),
    )!;

    const padding = first.flexLayout.padding;
    expect(Math.max(0, padding.left + padding.right)).toBeLessThanOrEqual(
      width + 1e-7,
    );
    expect(Math.max(0, padding.top + padding.bottom)).toBeLessThanOrEqual(
      height + 1e-7,
    );
    expect(JSON.stringify(second.flexLayout)).toBe(
      JSON.stringify(first.flexLayout),
    );
    expect(report).toEqual([]);
  },
);
