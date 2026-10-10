import { expect, it } from 'vitest';
import { LocalAiConnectInputSchema } from './contract';
it('requires device proof and an explicit protocol version', () => {
  const connect = {
    version: 1,
    deviceId: 'd',
    publicKey: 'key',
    challengeId: 'nonce',
    signature: 'signature',
    discovery: { models: [], diagnostics: [] },
    lastAcknowledgedCursor: 0,
  };
  expect(LocalAiConnectInputSchema.parse(connect)).toEqual(connect);
  expect(
    LocalAiConnectInputSchema.safeParse({ ...connect, signature: undefined })
      .success,
  ).toBe(false);
  expect(
    LocalAiConnectInputSchema.safeParse({ ...connect, version: 2 }).success,
  ).toBe(false);
});
