import type { BaseNode } from '@repo/engine/nodes';
import { describe, expect, it, vi } from 'vitest';
import type {
  GeometryProjectionEnvironment,
  GeometryStage,
  TextMeasureContext,
} from '../../../src/geometry-projection';
import { layoutTextDoc } from '../../../src/shapes/text/layout';
import type { UnwrappedRun } from '../../../src/shapes/text/wrap';
import { makeFragmentFromPlainText, makeFragmentFromSpec } from './_fixtures';

function environment(calls: string[]): GeometryProjectionEnvironment {
  return Object.freeze({
    createMeasureContext: (): TextMeasureContext => {
      calls.push('measure');
      return {
        font: '',
        measureText: (text) => ({ width: text.length * 10 }),
      };
    },
    resolveFontCoverageFallback: (runs: readonly UnwrappedRun[]) => {
      calls.push('coverage');
      return [...runs];
    },
    segmentGraphemes: (text: string) => {
      calls.push(`segment:${text}`);
      return [...text].map((_, index) => index);
    },
    resolveAutoLayoutBaseline: (_node: BaseNode) => undefined,
    compareCodeUnits: (left: string, right: string) =>
      left < right ? -1 : left > right ? 1 : 0,
    createStages: (_explicit: GeometryProjectionEnvironment) =>
      [] as readonly GeometryStage[],
  });
}

describe('layoutTextDoc explicit environment', () => {
  it('threads its fresh metrics and segmentation through wrapping and ending truncation', () => {
    const calls: string[] = [];
    const fragment = makeFragmentFromSpec([
      {
        type: 'paragraph',
        runs: [{ text: 'ABCDE' }],
      },
    ]);
    const createElement = vi.fn(() => {
      throw new Error('ambient canvas reached');
    });
    vi.stubGlobal('document', { createElement });

    const result = layoutTextDoc(
      fragment,
      {
        boxWidth: 25,
        boxHeight: 20,
        autoResize: 'fixed',
        verticalAlign: 'top',
        textTruncation: 'ending',
        maxLines: 1,
      },
      environment(calls),
    );

    expect(result.truncated).toBe(true);
    expect(result.lines).toHaveLength(1);
    expect(result.lines[0]?.runs.at(-1)?.text.endsWith('…')).toBe(true);
    expect(calls.filter((call) => call === 'measure').length).toBeGreaterThan(
      2,
    );
    expect(calls).toContain('coverage');
    expect(calls.some((call) => call.startsWith('segment:'))).toBe(true);
    expect(createElement).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('derives the first-line baseline from measured mixed-run font metrics', () => {
    const explicit = environment([]);
    const result = layoutTextDoc(
      makeFragmentFromSpec([
        {
          type: 'paragraph',
          runs: [
            {
              text: 'small',
              marks: {
                fontSize: 10,
                lineHeight: { unit: 'px', value: 20 },
              },
            },
            {
              text: 'large',
              marks: {
                fontSize: 20,
                lineHeight: { unit: 'px', value: 40 },
              },
            },
          ],
        },
      ]),
      {
        boxWidth: 1_000,
        boxHeight: 100,
        autoResize: 'fixed',
        verticalAlign: 'top',
        textTruncation: 'none',
        maxLines: null,
      },
      {
        ...explicit,
        createMeasureContext: () => ({
          font: '',
          measureText(text) {
            const size = Number(/(\d+)px/u.exec(this.font)?.[1] ?? 16);
            return {
              width: text.length * size,
              fontBoundingBoxAscent: size * 0.7,
              fontBoundingBoxDescent: size * 0.2,
            };
          },
        }),
      },
    );

    expect(result.lines[0]?.blockSize).toBe(40);
    expect(result.lines[0]?.baseline).toBe(25);
  });

  it('measures vertical metrics once per distinct font across wrapped lines', () => {
    let verticalMetricReads = 0;
    const explicit = environment([]);
    const result = layoutTextDoc(
      makeFragmentFromSpec([
        {
          type: 'paragraph',
          runs: [{ text: 'A'.repeat(80) }],
        },
      ]),
      {
        boxWidth: 25,
        boxHeight: 1_000,
        autoResize: 'auto-height',
        verticalAlign: 'top',
        textTruncation: 'none',
        maxLines: null,
      },
      {
        ...explicit,
        createMeasureContext: () => ({
          font: '',
          measureText(text) {
            if (text === 'Hg') verticalMetricReads += 1;
            return {
              width: text.length * 10,
              fontBoundingBoxAscent: 12,
              fontBoundingBoxDescent: 4,
            };
          },
        }),
      },
    );

    expect(result.lines.length).toBeGreaterThan(10);
    expect(verticalMetricReads).toBe(1);
  });

  it.each([
    ['empty', ''],
    ['whitespace', '   \t'],
    ['newline', 'first\nsecond'],
    ['unbreakable', 'x'.repeat(80)],
    ['rtl', 'שלום مرحبا'],
    ['combining', 'Cafe\u0301'],
    ['emoji ZWJ', '👨‍👩‍👧'],
  ])(
    'measures the %s corpus without losing bounded geometry',
    (_name, text) => {
      const result = layoutTextDoc(
        makeFragmentFromPlainText(text),
        {
          boxWidth: 25,
          boxHeight: 1_000,
          autoResize: 'auto-height',
          verticalAlign: 'top',
          textTruncation: 'none',
          maxLines: null,
        },
        environment([]),
      );

      expect(result.lines.length).toBeGreaterThan(0);
      expect(Number.isFinite(result.inlineSize)).toBe(true);
      expect(Number.isFinite(result.blockSize)).toBe(true);
      expect(result.blockSize).toBeGreaterThan(0);
    },
  );
});
