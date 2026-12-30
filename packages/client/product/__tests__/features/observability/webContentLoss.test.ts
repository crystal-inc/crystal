import { expect, it } from 'vitest';
import {
  describeWebContentLoss,
  readWebContentLoss,
} from '@/features/observability/webContentLoss';

const incident = {
  eventId: 'a'.repeat(32),
  timestamp: 1,
  reason: 'crash',
  platform: 'windows',
  windowState: null,
  memoryPressure: null,
  recovery: 'start-screen',
  appAgeMs: 0,
  pageAgeMs: null,
  pageMemoryMb: null,
  losses: 7,
  recoveredAfterMs: 60_000,
};

it('leaves out what the shell could not observe', () => {
  expect(describeWebContentLoss(incident)).toEqual({
    termination_reason: 'crash',
    shell_platform: 'windows',
    recovery: 'start-screen',
    app_age: 'under-10s',
    losses: '3-or-more',
    recovered_after: 'under-10m',
  });
});

it('keeps a report whose reason it does not know', () => {
  expect(
    describeWebContentLoss({ ...incident, reason: 'CUSTOMER_SECRET' }),
  ).toMatchObject({ termination_reason: 'unknown', losses: '3-or-more' });
});

it('refuses tags that name no loss', () => {
  expect(
    readWebContentLoss({ termination_reason: 'secret', losses: '1' }),
  ).toBeUndefined();
});
