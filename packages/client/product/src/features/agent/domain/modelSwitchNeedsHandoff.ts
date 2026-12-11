/**
 * A device offering id is `device:<adapterId>:<value>`. An ACP adapter id is
 * `acp:<registryId>` and carries its own colon; a native one has none.
 */
const DEVICE_ADAPTER = /^device:((?:acp:)?[^:]+):/;

/** Switching between two different device agents opens a new transcript for the existing chat. */
export function modelSwitchNeedsHandoff(from: string, to: string): boolean {
  const previous = DEVICE_ADAPTER.exec(from)?.[1];
  const next = DEVICE_ADAPTER.exec(to)?.[1];
  return previous !== undefined && next !== undefined && previous !== next;
}
