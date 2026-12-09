import { type BaseNode } from '@repo/engine/nodes';
import { createTestNode as createNode } from '@repo/engine/testing';
import { describe, expect, it, vi } from 'vitest';
import {
  createDefaultGeometryStages,
  resolveTextFirstLineBaseline,
  type GeometryProjectionEnvironment,
  type TextMeasureContext,
} from '../../src/geometry-projection';
import * as activeTextLayout from '../../src/render-core/readback/activeTextLayoutSource';
import * as coverageCheck from '../../src/shapes/text/harfbuzzjs/coverageCheck';
import * as fontRegistry from '../../src/shapes/text/harfbuzzjs/fontRegistry';
import type { UnwrappedRun } from '../../src/shapes/text/wrap';
import { makeFragmentFromSpec } from '../shapes/text/_fixtures';

function forbiddenAmbientRead(): never {
  throw new Error('ambient facility reached');
}

function codePointBoundaries(text: string): readonly number[] {
  const boundaries: number[] = [];
  let offset = 0;
  for (const value of text) {
    boundaries.push(offset);
    offset += value.length;
  }
  return boundaries;
}

function environment(calls: string[] = []): GeometryProjectionEnvironment {
  return Object.freeze({
    createMeasureContext: (): TextMeasureContext => {
      calls.push('measure');
      return {
        font: '',
        measureText: (text: string) => ({ width: text.length * 10 }),
      };
    },
    resolveFontCoverageFallback: (runs: readonly UnwrappedRun[]) => {
      calls.push('coverage');
      return runs.map((run) => ({ ...run }));
    },
    segmentGraphemes: (text: string) => {
      calls.push(`segment:${text}`);
      return codePointBoundaries(text);
    },
    resolveAutoLayoutBaseline: forbiddenAmbientRead,
    compareCodeUnits: (left: string, right: string) =>
      left < right ? -1 : left > right ? 1 : 0,
    createStages: createDefaultGeometryStages,
  });
}

function markedTextNode(): BaseNode {
  const node = createNode('text', {
    transform: { x: 0, y: 0, width: 200, height: 100 },
  });
  const text = node.components.text;
  if (!text) throw new Error('Expected text component');
  text.autoResize = 'fixed';
  text.verticalAlign = 'middle';
  text.doc = makeFragmentFromSpec([
    {
      type: 'paragraph',
      runs: [
        {
          text: 'small',
          marks: {
            fontSize: 10,
            lineHeight: { unit: 'px', value: 30 },
          },
        },
        {
          text: 'large',
          marks: {
            fontSize: 20,
            lineHeight: { unit: 'px', value: 50 },
          },
        },
      ],
    },
  ]);
  return node;
}

const ambientPerturbations: readonly {
  readonly name: string;
  readonly perturb: () => void;
}[] = [
  {
    name: 'OffscreenCanvas',
    perturb: () => {
      vi.stubGlobal(
        'OffscreenCanvas',
        class {
          constructor() {
            forbiddenAmbientRead();
          }
        },
      );
    },
  },
  {
    name: 'DOM canvas discovery',
    perturb: () => {
      vi.stubGlobal('OffscreenCanvas', undefined);
      vi.stubGlobal('document', { createElement: forbiddenAmbientRead });
    },
  },
  {
    name: 'Canvas measurement',
    perturb: () => {
      vi.stubGlobal('OffscreenCanvas', undefined);
      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
        forbiddenAmbientRead,
      );
    },
  },
  {
    name: 'Intl segmentation',
    perturb: () => {
      vi.stubGlobal('Intl', {
        Segmenter: class {
          constructor() {
            forbiddenAmbientRead();
          }
        },
      });
    },
  },
  {
    name: 'font registry',
    perturb: () => {
      vi.spyOn(fontRegistry, 'getRegistered').mockImplementation(
        forbiddenAmbientRead as never,
      );
      vi.spyOn(fontRegistry, 'getRegisteredAllSubsets').mockImplementation(
        forbiddenAmbientRead as never,
      );
    },
  },
  {
    name: 'HarfBuzz coverage',
    perturb: () => {
      const face = { font: { injected: true } };
      vi.spyOn(fontRegistry, 'getRegistered').mockReturnValue(face as never);
      vi.spyOn(fontRegistry, 'getRegisteredAllSubsets').mockReturnValue([
        face,
      ] as never);
      vi.spyOn(coverageCheck, 'checkCodepointsCovered').mockImplementation(
        forbiddenAmbientRead as never,
      );
    },
  },
  {
    name: 'active text layout source',
    perturb: () => {
      vi.spyOn(
        activeTextLayout,
        'getActiveTextLayoutSource',
      ).mockImplementation(forbiddenAmbientRead);
    },
  },
  {
    name: 'locale collation',
    perturb: () => {
      vi.spyOn(String.prototype, 'localeCompare').mockImplementation(
        forbiddenAmbientRead,
      );
    },
  },
];

describe('resolveTextFirstLineBaseline', () => {
  it('uses explicit layout line-height across multiple marked runs', () => {
    const calls: string[] = [];

    const baseline = resolveTextFirstLineBaseline(
      markedTextNode(),
      environment(calls),
    );

    expect(baseline).toBe(65);
    expect(calls).toContain('coverage');
    expect(calls).toContain('measure');
    expect(calls.some((call) => call.startsWith('segment:'))).toBe(true);
  });

  it('uses the explicit environment on each projection despite independently trapped ambient APIs', () => {
    const node = markedTextNode();
    const calls: string[] = [];
    const explicit = environment(calls);

    for (const { name, perturb } of ambientPerturbations) {
      expect(resolveTextFirstLineBaseline(node, explicit), name).toBe(65);
      calls.length = 0;
      let baseline: ReturnType<typeof resolveTextFirstLineBaseline> = undefined;
      try {
        perturb();
        baseline = resolveTextFirstLineBaseline(node, explicit);
      } finally {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
      }
      expect(baseline, name).toBe(65);
      expect(calls, name).toContain('measure');
      expect(calls, name).toContain('coverage');
      expect(
        calls.some((call) => call.startsWith('segment:')),
        name,
      ).toBe(true);
    }
  });

  it('returns undefined for a non-text node', () => {
    expect(
      resolveTextFirstLineBaseline(createNode('rect'), environment()),
    ).toBeUndefined();
  });
});
