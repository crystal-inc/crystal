import { expect, it } from 'vitest';
import {
  attributeName,
  valueText,
} from '@/features/code-link/ui/attributeText';

it('names the attributes of a linked layer as a person does', () => {
  expect(
    ['gap', 'padding.top', 'radius', 'fill'].map((attr) => attributeName(attr)),
  ).toEqual(['gap', 'top padding', 'corner radius', 'fill']);
});

it.each([
  ['padding.left', 13.333333, '13.33'],
  ['radius', 14, '14'],
  ['radius', '8 8 0 0.5', '8 / 8 / 0 / 0.5'],
  ['text', 'Buy 2 now', 'Buy 2 now'],
  ['fill', '#5b3df5', '#5b3df5'],
  ['gap', undefined, '—'],
])('shows a %s of %s as %s', (attr, value, shown) => {
  expect(valueText(attr, value)).toBe(shown);
});
