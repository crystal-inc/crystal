import { runLinearCreationScenario } from './_runLinearCreationScenario.ts';
import {
  LINEAR_CLICK_CASES,
  LINEAR_TOOL_CONTRACTS,
} from './creation.contracts.ts';

describe('editor linear click creation', () => {
  for (const testCase of LINEAR_CLICK_CASES) {
    it(`CMN-CREATE-002 — Arrow — ${testCase.label}`, async () => {
      await runLinearCreationScenario(LINEAR_TOOL_CONTRACTS.arrow, testCase);
    });
  }
});
