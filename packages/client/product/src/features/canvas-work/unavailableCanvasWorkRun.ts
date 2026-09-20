import type { CanvasWorkRun } from './canvasWorkRun';

/** Local editing remains available when no authenticated design runtime exists. */
export function createUnavailableCanvasWorkRun(): CanvasWorkRun {
  return {
    execute: async () => ({
      kind: 'failed',
      failure: {
        runId: null,
        code: 'DESIGN_RUNTIME_UNAVAILABLE',
        canonicalChange: 'none',
        report: {
          completion: 'unverified',
          requirementCoverage: 'unavailable',
          missingRequirements: null,
          visualVerification: 'unavailable',
          resultIds: [],
          diagnosticIds: ['DESIGN_RUNTIME_UNAVAILABLE'],
          humanReviewRequirementIds: [],
        },
      },
    }),
    terminate: () => false,
    reset: async () => {},
    dispose: async () => {},
  };
}
