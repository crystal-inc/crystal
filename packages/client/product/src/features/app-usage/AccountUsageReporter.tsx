import { useMountEffect } from '@repo/shared/react';
import type {
  AppUsageAcknowledgement,
  AppUsageRecord,
  UsageSurface,
  AppUsageEvent,
} from '@repo/api-contracts';
import { ORPCError } from '@orpc/client';
import { apiClient } from '@/shared/api/client';
import { createUsageQueue } from './core/usageQueue';
import { createUsageTracker } from './core/usageTracker';
import { addActiveTime } from '@/shared/usage-milestones/usageMilestones';

/** Mount once per authenticated account, outside the onboarding gate. */
export function AccountUsageReporter({
  getSurface,
  emit,
  isCurrentAccount,
  record = apiClient.appUsage.record,
  subscribeSurfaceChanges,
}: {
  /** Stable external-state readers for this account's mounted lifetime. */
  getSurface: () => UsageSurface;
  emit?: (event: AppUsageEvent) => boolean;
  isCurrentAccount: () => boolean;
  record?: (input: AppUsageRecord) => Promise<AppUsageAcknowledgement>;
  subscribeSurfaceChanges?: (listener: () => void) => () => void;
}) {
  useMountEffect(() => {
    const queue = createUsageQueue({
      send: (events) => {
        if (!isCurrentAccount())
          return Promise.reject(new ORPCError('UNAUTHORIZED'));
        return record({ events });
      },
      schedule: (callback, delay) => window.setTimeout(callback, delay),
      cancel: (timer) => window.clearTimeout(timer),
    });
    const tracker = createUsageTracker({
      now: () => performance.now(),
      occurredAt: () => new Date().toISOString(),
      uuid: () => crypto.randomUUID(),
      readSurface: getSurface,
      emit: (event) => {
        addActiveTime(event.activeMsDelta);
        return emit ? emit(event) : queue.push(event);
      },
    });
    const foreground = () =>
      document.visibilityState === 'visible' && document.hasFocus();
    const reconcile = () => tracker.setForeground(foreground());
    const close = () => tracker.setForeground(false);
    const interact = () => tracker.interact();
    let heartbeat: number;
    const tick = () => {
      reconcile();
      tracker.heartbeat();
      heartbeat = window.setTimeout(tick, 60000);
    };
    document.addEventListener('visibilitychange', reconcile);
    window.addEventListener('focus', reconcile);
    window.addEventListener('blur', close);
    window.addEventListener('pagehide', close);
    window.addEventListener('pageshow', reconcile);
    document.addEventListener('pointerdown', interact, { passive: true });
    document.addEventListener('pointermove', interact, { passive: true });
    document.addEventListener('keydown', interact);
    reconcile();
    const unsubscribeSurface = subscribeSurfaceChanges?.(() => {
      tracker.surfaceChanged();
    });
    heartbeat = window.setTimeout(tick, 60000);
    return () => {
      document.removeEventListener('visibilitychange', reconcile);
      window.removeEventListener('focus', reconcile);
      window.removeEventListener('blur', close);
      window.removeEventListener('pagehide', close);
      window.removeEventListener('pageshow', reconcile);
      document.removeEventListener('pointerdown', interact);
      document.removeEventListener('pointermove', interact);
      document.removeEventListener('keydown', interact);
      unsubscribeSurface?.();
      window.clearTimeout(heartbeat);
      tracker.stop();
      queue.dispose();
    };
  });
  return null;
}
