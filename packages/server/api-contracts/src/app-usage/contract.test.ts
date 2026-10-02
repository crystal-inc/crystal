import { describe, expect, it } from 'vitest';
import { AppUsageRecordSchema } from './contract';
const event = {
  eventId: '11111111-1111-4111-8111-111111111111',
  visitId: '22222222-2222-4222-8222-222222222222',
  kind: 'opened',
  occurredAt: '2026-10-01T12:00:00.000Z',
  surface: 'account',
  foregroundMsDelta: 0,
  activeMsDelta: 0,
};
describe('app usage record boundary', () => {
  it('admits bounded content-free events', () => {
    expect(AppUsageRecordSchema.parse({ events: [event] }).events).toHaveLength(
      1,
    );
  });
  it('refuses ownership keys, oversized batches and impossible durations', () => {
    for (const input of [
      { events: [event], userId: 'other' },
      { events: Array(21).fill(event) },
      { events: [{ ...event, activeMsDelta: 1 }] },
      { events: [{ ...event, foregroundMsDelta: 90001 }] },
      { events: [{ ...event, text: 'private' }] },
    ])
      expect(AppUsageRecordSchema.safeParse(input).success).toBe(false);
  });
});
