/** Stable host step identity shared by agent dispatch and exact-turn cancellation. */
export function agentModelInputId(turnId: string, step: number): string {
  if (!turnId || !Number.isSafeInteger(step) || step < 0)
    throw new Error('Invalid agent model input identity');
  return `host:${turnId}:step:${step}`;
}

/** Recovery successors keep the original host turn; provider-native IDs have no host owner. */
export function agentTurnIdFromModelInputId(inputId: string): string | null {
  return (
    /^host:(.+):step:(?:0|[1-9]\d*)(?::recovery:[^:]+)?$/.exec(inputId)?.[1] ??
    null
  );
}
