import { describe, it, expect } from 'vitest';
import { convertLayoutGrids } from '@/features/figma-import/convertLayoutGrids';
import type {
  FigmaLayoutGrid,
  FigmaNodeChange,
} from '@/features/figma-import/parseFigFile';
import type {
  ImportWarning,
  PushWarning,
} from '@/features/figma-import/importWarnings';

const nc = (grids?: FigmaLayoutGrid[]): FigmaNodeChange =>
  ({ layoutGrids: grids }) as FigmaNodeChange;

function collector(): { push: PushWarning; warnings: ImportWarning[] } {
  const warnings: ImportWarning[] = [];
  return {
    warnings,
    push: (feature, reason, nodeId) =>
      warnings.push({ feature, reason, nodeId }),
  };
}

describe('convertLayoutGrids', () => {
  it('maps a columns grid (sectionSize→size, gutterSize→gutter, offset→margin, enums lowercased)', () => {
    const out = convertLayoutGrids(
      nc([
        {
          pattern: 'COLUMNS',
          alignment: 'STRETCH',
          count: 12,
          sectionSize: 80,
          gutterSize: 20,
          offset: 16,
          visible: true,
          color: { r: 1, g: 0, b: 0, a: 0.1 },
        },
      ]),
    );
    expect(out).toEqual({
      grids: [
        {
          pattern: 'columns',
          alignment: 'stretch',
          count: 12,
          size: 80,
          gutter: 20,
          margin: 16,
          visible: true,
          color: { r: 1, g: 0, b: 0, a: 0.1 },
        },
      ],
    });
  });

  it('maps a GRID pattern (alignment defaults to stretch, count/gutter/margin default to 0)', () => {
    const out = convertLayoutGrids(nc([{ pattern: 'GRID', sectionSize: 24 }]));
    expect(out?.grids[0]).toEqual({
      pattern: 'grid',
      size: 24,
      alignment: 'stretch',
      count: 0,
      gutter: 0,
      margin: 0,
      visible: true,
      color: { r: 1, g: 0, b: 0, a: 0.1 },
    });
  });

  it('maps ROWS + MIN/MAX/CENTER alignments', () => {
    const out = convertLayoutGrids(
      nc([
        { pattern: 'ROWS', alignment: 'MIN' },
        { pattern: 'ROWS', alignment: 'MAX' },
        { pattern: 'COLUMNS', alignment: 'CENTER' },
      ]),
    );
    expect(
      out?.grids.map(({ pattern, alignment }) => [pattern, alignment]),
    ).toEqual([
      ['rows', 'min'],
      ['rows', 'max'],
      ['columns', 'center'],
    ]);
  });

  it('honors an explicit visible=false', () => {
    expect(
      convertLayoutGrids(
        nc([{ pattern: 'GRID', sectionSize: 8, visible: false }]),
      )!.grids[0]!.visible,
    ).toBe(false);
  });

  it('returns null for an empty or absent grid list', () => {
    expect(convertLayoutGrids(nc([]))).toBeNull();
    expect(convertLayoutGrids(nc(undefined))).toBeNull();
  });

  it('drops an unknown pattern AND pushes a lossy-report entry', () => {
    const { push, warnings } = collector();
    const out = convertLayoutGrids(
      nc([{ pattern: 'HEXAGON', sectionSize: 10 }]),
      push,
    );
    expect(out).toBeNull(); // the only grid was unmappable → no component
    expect(warnings).toHaveLength(1);
    expect(warnings[0]!.feature).toBe('Layout grid');
    expect(warnings[0]!.reason).toContain('HEXAGON');
  });

  it('keeps the mappable grids and reports only the dropped one (mixed list)', () => {
    const { push, warnings } = collector();
    const out = convertLayoutGrids(
      nc([{ pattern: 'COLUMNS', count: 6 }, { pattern: 'DIAGONAL' }]),
      push,
    );
    expect(out!.grids).toHaveLength(1);
    expect(out!.grids[0]!.pattern).toBe('columns');
    expect(warnings).toHaveLength(1);
  });

  it('reports an unknown alignment but keeps the grid (falls back to stretch)', () => {
    const { push, warnings } = collector();
    const g = convertLayoutGrids(
      nc([{ pattern: 'COLUMNS', alignment: 'DIAGONAL' }]),
      push,
    )!.grids[0]!;
    expect(g.alignment).toBe('stretch');
    expect(warnings).toHaveLength(1);
    expect(warnings[0]!.reason).toContain('DIAGONAL');
  });
});
