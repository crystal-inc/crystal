import { runShapeCreationScenario } from './_runShapeCreationScenario.ts';
import {
  SHAPE_AND_CONTAINER_TOOL_CONTRACTS,
  SHAPE_MATRIX_CASE,
} from './creation.contracts.ts';

describe('editor shape and container click creation', () => {
  it('CMN-CREATE-006 — Section', async () => {
    await runShapeCreationScenario(SHAPE_AND_CONTAINER_TOOL_CONTRACTS.section, [
      SHAPE_MATRIX_CASE.upperClamp,
      SHAPE_MATRIX_CASE.immediatelyAboveUpperThreshold,
    ]);
  });
});
