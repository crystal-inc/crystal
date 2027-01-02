import { expect, it } from 'vitest';
import { orderedAccessModes, parseAccessModeHeader } from './access-modes';

it('orders modes in menu order, unique, dropping unknown values', () => {
  expect(orderedAccessModes(['full-access', 'ask', 'x', 'ask'])).toEqual([
    'ask',
    'full-access',
  ]);
});

it('parses the access header', () => {
  expect(parseAccessModeHeader('accept-edits')).toBe('accept-edits');
  expect(parseAccessModeHeader('workspace')).toBeUndefined();
  expect(parseAccessModeHeader(null)).toBeUndefined();
  expect(parseAccessModeHeader(undefined)).toBeUndefined();
});
