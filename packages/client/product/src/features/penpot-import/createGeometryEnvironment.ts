import { PenpotImportError } from './PenpotImportError';
import {
  createDefaultGeometryStages,
  type GeometryProjectionEnvironment,
} from '@repo/renderer/geometry-projection';

export function createPenpotImportGeometryEnvironment(): GeometryProjectionEnvironment {
  const context = document.createElement('canvas').getContext('2d');
  if (!context) {
    throw new PenpotImportError(
      'unsupported-environment',
      'Penpot import requires a browser text-measurement context',
    );
  }
  const segmenter =
    typeof Intl.Segmenter === 'function'
      ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
      : null;
  return {
    createMeasureContext: () => context,
    resolveFontCoverageFallback: (runs) => [...runs],
    segmentGraphemes: (text) => {
      if (!segmenter) {
        return Array.from({ length: text.length }, (_, index) => index);
      }
      return Array.from(segmenter.segment(text), (entry) => entry.index);
    },
    resolveAutoLayoutBaseline: () => undefined,
    compareCodeUnits: (left, right) =>
      left < right ? -1 : left > right ? 1 : 0,
    createStages: createDefaultGeometryStages,
  };
}
