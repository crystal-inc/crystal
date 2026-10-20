import { expect, it } from 'vitest';
import { messageForCode } from '@/shared/messageForCode';

it('looks up owned nonempty messages and rejects inherited keys', () => {
  const map = { known: 'Owned copy', empty: '' };
  expect(messageForCode(map, 'known', 'Fallback')).toBe('Owned copy');
  for (const code of ['empty', 'toString', '__proto__', 'constructor'])
    expect(messageForCode(map, code, 'Fallback')).toBe('Fallback');
});
