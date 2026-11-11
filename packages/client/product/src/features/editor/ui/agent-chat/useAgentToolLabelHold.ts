import { useLayoutEffect, useState } from 'react';

const MINIMUM_TOOL_LABEL_MS = 2_000;

export type AgentToolStatus = Readonly<{
  key: string;
  label: string;
  completed: boolean;
}>;

/** Hold the visible label. At expiry, use the latest candidate without replaying updates. */
export function useAgentToolLabelHold(
  tool: AgentToolStatus | null,
  running: boolean,
): string | null {
  const [shown, setShown] = useState<{
    key: string;
    label: string;
    locked: boolean;
  } | null>(null);
  const [skippedKey, setSkippedKey] = useState<string | null>(null);

  const next = running ? tool : null;
  const nextLabel = next?.label ?? null;
  const skipped = next !== null && next.key === skippedKey && next.completed;
  // The activity model can keep a completed tool as the current phase.
  if (
    shown?.locked &&
    next?.completed &&
    next.key !== shown.key &&
    next.label !== shown.label &&
    !skipped
  ) {
    setSkippedKey(next.key);
  }
  if (!running && skippedKey !== null) setSkippedKey(null);

  if ((!running || !shown?.locked) && nextLabel !== (shown?.label ?? null)) {
    if (!skipped)
      setShown(
        next === null
          ? null
          : { key: next.key, label: next.label, locked: true },
      );
  }

  useLayoutEffect(() => {
    if (!shown?.locked) return;
    const timeout = window.setTimeout(
      () => setShown({ ...shown, locked: false }),
      MINIMUM_TOOL_LABEL_MS,
    );
    return () => window.clearTimeout(timeout);
  }, [shown]);

  if (!running) return null;
  if (shown?.locked && shown.label !== nextLabel) return shown.label;
  return skipped ? 'Thinking…' : null;
}
