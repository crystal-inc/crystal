import { runShapeCreationScenario } from './_runShapeCreationScenario.ts';
import {
  SHAPE_AND_CONTAINER_TOOL_CONTRACTS,
  SHAPE_MATRIX_CASE,
} from './creation.contracts.ts';

describe('editor shape and container click creation', () => {
  it('CMN-CREATE-003 — Polygon', async () => {
    await runShapeCreationScenario(SHAPE_AND_CONTAINER_TOOL_CONTRACTS.polygon, [
      SHAPE_MATRIX_CASE.middleRangeS16,
    ]);
  });
});
