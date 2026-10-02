import { expect, it } from 'vitest';
import {
  LocalAiConnectInputSchema,
  LocalAiConversationTurnInputSchema,
} from './contract';
import { CompleteConversationTurnInputSchema } from '../ai/contract';

it('binds conversation orchestration to an explicit device connection without changing the turn', () => {
  const turn = {
    conversationId: 'c',
    conversationTitle: 'Work',
    workspaceId: 'w',
    canvasTargetId: 'canvas',
    turnId: 't',
    selectedModel: 'device:codex:model',
    continuationReference: null,
    text: 'Hello',
  };
  const bound = LocalAiConversationTurnInputSchema.parse({
    deviceId: 'd',
    connectionId: 'conn',
    turn,
  });
  expect(CompleteConversationTurnInputSchema.parse(bound.turn)).toEqual(turn);
  expect(LocalAiConversationTurnInputSchema.safeParse({ turn }).success).toBe(
    false,
  );
});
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
