const NATIVE_PROVIDER = /^device:(codex-cli|claude-code-cli):/;

/** Only switching native providers opens a new transcript for the existing chat. */
export function modelSwitchNeedsHandoff(from: string, to: string): boolean {
  const previous = NATIVE_PROVIDER.exec(from)?.[1];
  const next = NATIVE_PROVIDER.exec(to)?.[1];
  return previous !== undefined && next !== undefined && previous !== next;
}
