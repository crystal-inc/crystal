import { expect, it } from 'vitest';
import { LocalAiBoundedEventSchema } from '../src/local-ai/execution';

const activity = {
  kind: 'native-tool.activity',
  provider: 'claude',
  callId: 'call-1',
  name: 'Bash',
  status: 'running',
};

it('carries only bounded native progress across the device boundary', () => {
  expect(LocalAiBoundedEventSchema.parse(activity)).toEqual(activity);
  for (const extra of [
    { arguments: { command: 'private command' } },
    { output: 'private output' },
  ]) {
    expect(
      LocalAiBoundedEventSchema.safeParse({ ...activity, ...extra }).success,
    ).toBe(false);
  }
  for (const change of [
    { callId: '' },
    { callId: 'x'.repeat(257) },
    { name: 'x'.repeat(49) },
    { status: 'unknown' },
    { provider: 'unknown' },
  ]) {
    expect(
      LocalAiBoundedEventSchema.safeParse({ ...activity, ...change }).success,
    ).toBe(false);
  }
});
