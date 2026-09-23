export interface LiveConversationEvidence {
  readonly timingLabel: string;
  readonly stopAvailable: boolean;
  readonly activeActivityCount: number;
  readonly alertCount: number;
  readonly noticeCount: number;
  readonly errorDiagnosticCount: number;
  readonly assistantFinalPresent: boolean;
}

/** Uses explicit product status surfaces, never success claims in assistant prose. */
export function isLiveConversationCompleted(
  state: LiveConversationEvidence,
): boolean {
  return (
    /^Worked for [0-9]+s$/.test(state.timingLabel) &&
    !state.stopAvailable &&
    state.activeActivityCount === 0 &&
    state.alertCount === 0 &&
    state.noticeCount === 0 &&
    state.errorDiagnosticCount === 0 &&
    state.assistantFinalPresent
  );
}
