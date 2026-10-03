import type { AppUsageEvent, UsageSurface } from '@repo/api-contracts';

export interface UsageTrackerDependencies {
  now(): number;
  occurredAt(): string;
  uuid(): string;
  readSurface(): UsageSurface;
  emit(event: AppUsageEvent): boolean;
}

/** Foreground presence is an estimate, not proof of meaningful work. No browser globals. */
export function createUsageTracker(deps: UsageTrackerDependencies) {
  let foreground = false;
  let stopped = false;
  let visitId: string | undefined;
  let previous = deps.now();
  let sampledSurface = deps.readSurface();
  let activeWindows: Array<{ start: number; end: number }> = [];

  function emit(kind: AppUsageEvent['kind']): void {
    if (!visitId) return;
    const now = deps.now();
    // Only the latest 90 seconds count after a suspended timer. Never replay omitted time.
    const start = Math.max(previous, now - 90000);
    const foregroundMsDelta = Math.max(0, Math.floor(now - start));
    const activeMsDelta = Math.floor(
      activeWindows.reduce(
        (sum, window) =>
          sum +
          Math.max(
            0,
            Math.min(now, window.end) - Math.max(start, window.start),
          ),
        0,
      ),
    );
    activeWindows = activeWindows.filter((window) => window.end > now);
    previous = now;
    const accepted = deps.emit({
      eventId: deps.uuid(),
      visitId,
      kind,
      occurredAt: deps.occurredAt(),
      surface: sampledSurface,
      foregroundMsDelta,
      activeMsDelta: Math.min(foregroundMsDelta, activeMsDelta),
    });
    // Queue overflow loses this interval and ends the visit. A later sample starts a fresh visit.
    if (!accepted) visitId = undefined;
  }
  function open(): void {
    sampledSurface = deps.readSurface();
    visitId = deps.uuid();
    previous = deps.now();
    // Activity is a rolling window across focus changes; only foreground intervals accrue time.
    emit('opened');
  }
  function surfaceChanged(): boolean {
    if (stopped || !foreground || !visitId) return false;
    const next = deps.readSurface();
    if (next === sampledSurface) return false;
    // Finish elapsed time on its prior surface, then record presence on the new one immediately.
    emit('heartbeat');
    sampledSurface = next;
    if (visitId) emit('heartbeat');
    return true;
  }
  return {
    surfaceChanged,
    setForeground(value: boolean) {
      if (stopped || value === foreground) return;
      foreground = value;
      if (value) open();
      else {
        emit('closed');
        visitId = undefined;
      }
    },
    interact() {
      if (stopped || !foreground) return;
      const now = deps.now();
      activeWindows = activeWindows.filter(
        (window) => window.end > now - 90000,
      );
      const latest = activeWindows.at(-1);
      if (latest && latest.end >= now) latest.end = now + 120000;
      else activeWindows.push({ start: now, end: now + 120000 });
    },
    heartbeat() {
      if (stopped || !foreground) return;
      if (!visitId) open();
      else if (!surfaceChanged()) emit('heartbeat');
    },
    stop() {
      if (stopped) return;
      emit('closed');
      visitId = undefined;
      foreground = false;
      stopped = true;
    },
  };
}
