import { runShapeCreationScenario } from './_runShapeCreationScenario.ts';
import {
  SHAPE_AND_CONTAINER_TOOL_CONTRACTS,
  SHAPE_MATRIX_CASE,
} from './creation.contracts.ts';

describe('editor shape and container click creation', () => {
  it('CMN-CREATE-002 — Ellipse', async () => {
    await runShapeCreationScenario(SHAPE_AND_CONTAINER_TOOL_CONTRACTS.ellipse, [
      SHAPE_MATRIX_CASE.middleRangeS80,
      SHAPE_MATRIX_CASE.applicationEdge,
    ]);
  });
});
