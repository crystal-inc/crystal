import { describe, expect, it } from 'vitest';
import type { AppUsageEvent, UsageSurface } from '@repo/api-contracts';
import { createUsageTracker } from '../../../src/features/app-usage/core/usageTracker';
function harness(foreground = false) {
  let time = 0;
  let id = 0;
  let surface: UsageSurface = 'account';
  const events: AppUsageEvent[] = [];
  const tracker = createUsageTracker({
    now: () => time,
    occurredAt: () => '2026-10-01T12:00:00.000Z',
    uuid: () => String(++id),
    readSurface: () => surface,
    emit: (event) => {
      events.push(event);
      return true;
    },
  });
  tracker.setForeground(foreground);
  return {
    tracker,
    events,
    advance: (ms: number) => {
      time += ms;
    },
    setSurface: (value: UsageSurface) => {
      surface = value;
    },
  };
}
describe('authenticated foreground visits', () => {
  it('waits for focus, pauses in background and gives reentry a new visit', () => {
    const h = harness();
    h.advance(60000);
    h.tracker.heartbeat();
    expect(h.events).toEqual([]);
    h.tracker.setForeground(true);
    h.tracker.interact();
    h.advance(60000);
    h.setSurface('onboarding');
    h.tracker.heartbeat();
    expect(h.events[1]).toMatchObject({
      surface: 'account',
      foregroundMsDelta: 60000,
      activeMsDelta: 60000,
    });
    expect(h.events[2]).toMatchObject({
      surface: 'onboarding',
      foregroundMsDelta: 0,
    });
    h.tracker.setForeground(false);
    h.advance(600000);
    h.tracker.setForeground(true);
    expect(h.events.map((e) => e.kind)).toEqual([
      'opened',
      'heartbeat',
      'heartbeat',
      'closed',
      'opened',
    ]);
    expect(h.events[4]?.visitId).not.toBe(h.events[0]?.visitId);
    expect(h.events[4]?.foregroundMsDelta).toBe(0);
  });
  it('flushes the old surface interval and immediately records entry into product', () => {
    const h = harness(true);
    h.setSurface('onboarding');
    h.tracker.surfaceChanged();
    h.advance(25000);
    h.setSurface('product');
    h.tracker.surfaceChanged();
    expect(h.events.slice(-2)).toMatchObject([
      { surface: 'onboarding', foregroundMsDelta: 25000 },
      { surface: 'product', foregroundMsDelta: 0 },
    ]);
    expect(h.events.at(-1)?.visitId).toBe(h.events[0]?.visitId);
  });
  it('does not count time before the first interaction as active', () => {
    const h = harness(true);
    h.advance(40000);
    h.tracker.interact();
    h.advance(20000);
    h.tracker.heartbeat();
    expect(h.events[1]).toMatchObject({
      foregroundMsDelta: 60000,
      activeMsDelta: 20000,
    });
  });
  it('retains recent interaction on reentry while excluding time spent in background', () => {
    const h = harness(true);
    h.tracker.interact();
    h.advance(10000);
    h.tracker.setForeground(false);
    h.advance(25000);
    h.tracker.setForeground(true);
    h.advance(20000);
    h.tracker.heartbeat();
    expect(h.events.at(-1)).toMatchObject({
      foregroundMsDelta: 20000,
      activeMsDelta: 20000,
    });
  });
  it('caps suspended time and counts active time only within the interaction window', () => {
    const h = harness(true);
    h.tracker.interact();
    h.advance(180000);
    h.tracker.heartbeat();
    expect(h.events[1]).toMatchObject({
      foregroundMsDelta: 90000,
      activeMsDelta: 30000,
    });
    h.tracker.stop();
    h.advance(10000);
    h.tracker.heartbeat();
    h.tracker.setForeground(true);
    expect(h.events.map((e) => e.kind)).toEqual([
      'opened',
      'heartbeat',
      'closed',
    ]);
  });
});
