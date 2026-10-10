export function assertVisibleNativeDocument(
  state: Readonly<{ visibilityState: string; hasFocus: boolean }>,
): void {
  if (state.visibilityState !== 'visible' || !state.hasFocus) {
    throw new Error(
      'Unlock the Mac and bring Crystal to the foreground before checking native Metal presentation. A hidden document cannot prove actual presentation.',
    );
  }
}

export interface NativePresentationState {
  readonly hostInstance: string;
  readonly sceneGeneration: string;
  readonly presentedSceneGeneration: string | null;
}

export function isCurrentScenePresented(
  state: NativePresentationState,
): boolean {
  return (
    /^[1-9][0-9]*$/.test(state.hostInstance) &&
    /^[1-9][0-9]*$/.test(state.sceneGeneration) &&
    state.presentedSceneGeneration === state.sceneGeneration
  );
}

/** A retained texture and its old receipt cannot prove this reload rendered. */
export function isNewScenePresentedAfterReload(
  before: NativePresentationState,
  after: NativePresentationState,
): boolean {
  return (
    isCurrentScenePresented(before) &&
    isCurrentScenePresented(after) &&
    (after.hostInstance !== before.hostInstance ||
      BigInt(after.sceneGeneration) > BigInt(before.sceneGeneration))
  );
}
