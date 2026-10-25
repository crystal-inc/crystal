import { describe, expect, it } from 'vitest';
import { avatarColor } from '@/features/profile/avatar/avatarColor';

describe('avatarColor', () => {
  it('gives a person the same palette colour every time, whatever the case', () => {
    expect(avatarColor('Ada@Example.com')).toBe(avatarColor(' ada@example.com'));
    expect(avatarColor('ada@example.com')).toMatch(
      /^var\(--avatar-color-[1-8]\)$/,
    );
  });

  it('spreads different people across the palette', () => {
    const colors = new Set(
      Array.from({ length: 40 }, (_, index) =>
        avatarColor(`person${index}@example.com`),
      ),
    );

    expect(colors.size).toBeGreaterThan(4);
  });
});
