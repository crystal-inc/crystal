import { it } from '@fast-check/vitest';
import fc from 'fast-check';
import { expect } from 'vitest';
import { AppUsageEventSchema, type AppUsageEvent } from '@repo/api-contracts';
import { createUsageTracker } from '../../../../src/features/app-usage/core/usageTracker';

it.prop([
  fc.array(
    fc.record({
      advance: fc.integer({ min: 0, max: 300000 }),
      foreground: fc.boolean(),
      interact: fc.boolean(),
      heartbeat: fc.boolean(),
      surface: fc.constantFrom('account', 'onboarding', 'product'),
      accept: fc.boolean(),
    }),
    { maxLength: 100 },
  ),
])(
  'never overcounts foreground time or emits an accepted visit without its opening',
  (commands) => {
    let now = 0;
    let ids = 0;
    let surface: 'account' | 'onboarding' | 'product' = 'account';
    let accept = true;
    let foreground = false;
    let observedForeground = 0;
    const events: AppUsageEvent[] = [];
    const tracker = createUsageTracker({
      now: () => now,
      occurredAt: () => new Date(now).toISOString(),
      uuid: () => `00000000-0000-4000-8000-${String(++ids).padStart(12, '0')}`,
      readSurface: () => surface,
      emit: (event) => {
        if (accept) events.push(event);
        return accept;
      },
    });
    for (const command of commands) {
      if (foreground) observedForeground += command.advance;
      now += command.advance;
      accept = command.accept;
      foreground = command.foreground;
      tracker.setForeground(foreground);
      surface = command.surface;
      tracker.surfaceChanged();
      if (command.interact) tracker.interact();
      if (command.heartbeat) tracker.heartbeat();
    }
    tracker.stop();
    const stoppedCount = events.length;
    tracker.setForeground(true);
    tracker.interact();
    tracker.surfaceChanged();
    tracker.heartbeat();
    tracker.stop();
    expect(events).toHaveLength(stoppedCount);
    const seen = new Set<string>();
    for (const event of events) {
      expect(AppUsageEventSchema.safeParse(event).success).toBe(true);
      if (!seen.has(event.visitId)) {
        expect(event.kind).toBe('opened');
        seen.add(event.visitId);
      }
    }
    expect(new Set(events.map((event) => event.eventId)).size).toBe(
      events.length,
    );
    expect(
      events.reduce((sum, event) => sum + event.foregroundMsDelta, 0),
    ).toBeLessThanOrEqual(observedForeground);
  },
);
