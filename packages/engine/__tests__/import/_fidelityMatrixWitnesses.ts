import { expect } from 'vitest';
import type { ExportDegradationCode } from '../../src/export';
import {
  fidelityCell,
  type FidelityFeature,
} from '../../src/import/fidelityMatrix';

/** Link an observed serializer loss to the exported fidelity table. */
export function expectSvgExportMatrixLoss(
  feature: FidelityFeature,
  code: ExportDegradationCode,
): void {
  const cell = fidelityCell(feature, 'svg-export');
  expect(
    cell.status === 'degraded' || cell.status === 'unsupported',
    feature,
  ).toBe(true);
  if (cell.status !== 'supported') expect(cell.reason, feature).toContain(code);
}
