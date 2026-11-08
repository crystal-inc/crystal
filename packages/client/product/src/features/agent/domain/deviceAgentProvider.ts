/** The runtime adapter in a device model ID identifies its provider. */
export function deviceAgentProvider(modelId: string): string | null {
  return /^device:([^:]+):/.exec(modelId)?.[1] ?? null;
}
