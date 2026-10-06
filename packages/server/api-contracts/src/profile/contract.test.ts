import { describe, expect, it } from 'vitest';
import {
  PROFILE_DISPLAY_NAME_MAX_LENGTH,
  ProfileSchema,
  ProfileUpdateSchema,
  profileContract,
} from './contract';

describe('profile contract', () => {
  it('reads the whole profile, email included', () => {
    const profile = {
      email: 'u@example.com',
      displayName: null,
      bio: null,
      locale: 'en',
      timezone: null,
      avatarUrl: null,
    };
    expect(ProfileSchema.parse(profile)).toEqual(profile);
  });

  it('accepts a partial update and keeps absent fields absent', () => {
    expect(ProfileUpdateSchema.parse({ bio: 'Designer' })).toEqual({
      bio: 'Designer',
    });
    expect(ProfileUpdateSchema.parse({ displayName: null })).toEqual({
      displayName: null,
    });
    expect(ProfileUpdateSchema.parse({})).toEqual({});
  });

  it('refuses a field the update does not own — the account, or the address, cannot ride along', () => {
    expect(
      ProfileUpdateSchema.safeParse({ bio: 'x', userId: 'someone-else' })
        .success,
    ).toBe(false);
    expect(
      ProfileUpdateSchema.safeParse({ email: 'new@example.com' }).success,
    ).toBe(false);
  });

  it('bounds the display name at the account column width', () => {
    expect(PROFILE_DISPLAY_NAME_MAX_LENGTH).toBe(255);
    expect(
      ProfileUpdateSchema.safeParse({
        displayName: 'a'.repeat(PROFILE_DISPLAY_NAME_MAX_LENGTH),
      }).success,
    ).toBe(true);
    expect(
      ProfileUpdateSchema.safeParse({
        displayName: 'a'.repeat(PROFILE_DISPLAY_NAME_MAX_LENGTH + 1),
      }).success,
    ).toBe(false);
  });

  it('bounds the bio, locale and timezone', () => {
    expect(
      ProfileUpdateSchema.safeParse({ bio: 'a'.repeat(2001) }).success,
    ).toBe(false);
    expect(ProfileUpdateSchema.safeParse({ locale: 'e' }).success).toBe(false);
    expect(
      ProfileUpdateSchema.safeParse({ locale: 'a'.repeat(36) }).success,
    ).toBe(false);
    expect(ProfileUpdateSchema.safeParse({ locale: null }).success).toBe(false);
    expect(
      ProfileUpdateSchema.safeParse({ timezone: 'a'.repeat(65) }).success,
    ).toBe(false);
  });

  it('publishes profile fields and the dedicated avatar operations', () => {
    expect(Object.keys(profileContract).sort()).toEqual([
      'avatar',
      'get',
      'update',
    ]);
  });
});
