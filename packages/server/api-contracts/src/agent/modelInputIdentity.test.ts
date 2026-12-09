import { expect, it } from 'vitest';
import {
  agentModelInputId,
  agentTurnIdFromModelInputId,
} from './modelInputIdentity';

it('keeps the existing wire identity and recovers the exact turn from normal and recovered steps', () => {
  expect(agentModelInputId('turn-1', 2)).toBe('host:turn-1:step:2');
  expect(agentTurnIdFromModelInputId('host:turn-1:step:2')).toBe('turn-1');
  expect(
    agentTurnIdFromModelInputId('host:turn-1:step:2:recovery:assignment-1'),
  ).toBe('turn-1');
  expect(
    agentTurnIdFromModelInputId(agentModelInputId('turn:with:colon', 3)),
  ).toBe('turn:with:colon');
});

it.each([
  'provider-native-id',
  'host::step:1',
  'host:turn:step:-1',
  'host:turn:step:1:unexpected',
])('does not assign unrelated inputs to a host turn: %s', (input) => {
  expect(agentTurnIdFromModelInputId(input)).toBeNull();
});
