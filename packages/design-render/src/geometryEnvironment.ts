import {
  createDefaultGeometryStages,
  createFontTableMeasureContextFactory,
  resolveTextFirstLineBaseline,
  type GeometryProjectionEnvironment,
  type MeasurableFontFace,
} from '@repo/renderer/geometry-projection';

function codePointBoundaries(text: string): readonly number[] {
  const boundaries: number[] = [];
  let offset = 0;
  for (const value of text) {
    boundaries.push(offset);
    offset += value.length;
  }
  return boundaries;
}

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

/**
 * The geometry environment every server-side projection runs in: font-table shaping over `faces`,
 * no fallback substitution, code-point graphemes and code-unit id order. The agent's lint, the
 * design rasterizer and font coverage all lay text out through this one environment.
 */
export function createRendererGeometryEnvironment(
  faces: readonly MeasurableFontFace[],
): GeometryProjectionEnvironment {
  const environment: GeometryProjectionEnvironment = Object.freeze({
    createMeasureContext: createFontTableMeasureContextFactory(faces),
    resolveFontCoverageFallback: (
      runs: Parameters<
        GeometryProjectionEnvironment['resolveFontCoverageFallback']
      >[0],
    ) => runs.map((run) => ({ ...run })),
    segmentGraphemes: codePointBoundaries,
    resolveAutoLayoutBaseline: (
      node: Parameters<
        GeometryProjectionEnvironment['resolveAutoLayoutBaseline']
      >[0],
    ) => resolveTextFirstLineBaseline(node, environment),
    compareCodeUnits,
    createStages: createDefaultGeometryStages,
  });
  return environment;
}
