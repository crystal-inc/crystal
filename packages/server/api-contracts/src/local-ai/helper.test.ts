import { expect, it } from 'vitest';
import { LocalAiDeviceFrameSchema, LocalAiEnvelopeSchema } from './execution';
import { LocalAiHelperEnvelopeSchema } from './helper';

it.each([
  {
    kind: 'provider-connect',
    provider: 'codex',
    request: { action: 'start', method: 'api', apiKey: 'fixture-only' },
  },
  { kind: 'provider-binaries', codex: '/owned/codex', claude: '/owned/claude' },
  { kind: 'provider-auth-startup' },
  { kind: 'provider-connection', result: { phase: 'cancelled' } },
])('keeps $kind confined to local helper transport', (payload) => {
  const frame = { version: 1, requestId: 'control', sequence: 0, payload };
  expect(LocalAiHelperEnvelopeSchema.safeParse(frame).success).toBe(true);
  expect(LocalAiEnvelopeSchema.safeParse(frame).success).toBe(false);
  expect(LocalAiDeviceFrameSchema.safeParse(payload).success).toBe(false);
});

it('keeps helper controls strict and retains execution envelope validation', () => {
  const header = { version: 1, requestId: 'control', sequence: 0 };
  expect(
    LocalAiHelperEnvelopeSchema.safeParse({
      ...header,
      payload: {
        kind: 'provider-binaries',
        codex: '/owned/codex',
        claude: '/owned/claude',
        argv: ['--unsafe'],
      },
    }).success,
  ).toBe(false);
  expect(
    LocalAiHelperEnvelopeSchema.safeParse({
      ...header,
      payload: { kind: 'canvas-response' },
    }).success,
  ).toBe(false);
  expect(
    LocalAiHelperEnvelopeSchema.safeParse({
      ...header,
      payload: { kind: 'discover' },
    }).success,
  ).toBe(true);
});
