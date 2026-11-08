import { expect, it } from 'vitest';
import { replayAttributeValue } from '@/features/observability/replayMasking';

it('keeps the attributes that draw the interface, so replays keep their styles and icons', () => {
  for (const [name, value] of [
    ['class', 'flex h-8 rounded-[8px] bg-app-control'],
    ['style', 'width: 240px'],
    ['viewBox', '0 0 24 24'],
    ['d', 'M4 4h16v16H4z'],
    ['aria-expanded', 'true'],
    ['data-state', 'open'],
  ])
    expect(replayAttributeValue(name, value)).toBe(value);
});

it('masks every attribute that can carry the user’s words', () => {
  for (const [name, value] of [
    ['title', 'Landing redesign'],
    ['aria-label', 'Close Landing redesign'],
    ['placeholder', 'maya@northwind.studio'],
    ['value', 'secret'],
    ['alt', 'Avatar of Maya'],
    ['data-crystal-name', 'Hero'],
  ])
    expect(replayAttributeValue(name, value)).toBe('*'.repeat(value.length));
});
