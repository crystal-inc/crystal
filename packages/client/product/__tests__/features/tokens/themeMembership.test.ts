import { describe, expect, it } from 'vitest';
import type { TokenTheme } from '@repo/engine/tokens';
import {
  membershipOf,
  themeEntityNameError,
  withMembership,
} from '@/features/tokens/shared/domain/themeMembership';

const light: TokenTheme = {
  id: 'light',
  name: 'Light',
  groupId: 'mode',
  sets: [
    { setId: 'brand', status: 'enabled' },
    { setId: 'gone', status: 'enabled' },
    { setId: 'core', status: 'reference-only' },
  ],
};

describe('membershipOf', () => {
  it('reads a configured Set and treats an unconfigured one as Off', () => {
    expect(membershipOf(light, 'core')).toBe('reference-only');
    expect(membershipOf(light, 'new')).toBe('disabled');
  });
});

describe('withMembership', () => {
  it('writes one Set and restates every other in cascade order', () => {
    expect(
      withMembership(light, ['core', 'brand', 'new'], 'new', 'enabled'),
    ).toEqual([
      { setId: 'core', status: 'reference-only' },
      { setId: 'brand', status: 'enabled' },
      { setId: 'new', status: 'enabled' },
    ]);
  });

  it('drops Sets that no longer exist', () => {
    const written = withMembership(
      light,
      ['core', 'brand'],
      'core',
      'disabled',
    );
    expect(written.map((config) => config.setId)).toEqual(['core', 'brand']);
  });
});

describe('themeEntityNameError', () => {
  it('accepts a fresh name', () => {
    expect(themeEntityNameError('Brand', ['Mode'])).toBeNull();
  });
  it('rejects what the engine rejects', () => {
    expect(themeEntityNameError('   ', [])).toBe('Name cannot be empty');
    expect(themeEntityNameError('a/b', [])).toBe(
      'Name cannot contain { } / or \\',
    );
  });
  it('rejects a sibling’s name, after trimming', () => {
    expect(themeEntityNameError(' Mode ', ['Mode'])).toBe(
      '“Mode” already exists',
    );
  });
});
