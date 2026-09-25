export interface DesignRunDraftV2 {
  readonly prompt: string;
  readonly destinationId: string;
  readonly autonomy: string;
  readonly latencyPriority: string;
  readonly requestedDiversity: string;
  readonly explanationDepth: string;
}

export const EMPTY_DESIGN_RUN_DRAFT: DesignRunDraftV2 = Object.freeze({
  prompt: '',
  destinationId: '',
  autonomy: '',
  latencyPriority: '',
  requestedDiversity: '',
  explanationDepth: '',
});
