import { describe, expect, it } from 'vitest';
import {
  profileContract,
  ProfileSchema,
  ProfileUpdateSchema,
} from './contract';
import {
  PrepareAvatarInputSchema,
  ImageCropSchema,
  AVATAR_IMAGE_POLICY,
} from './avatar';

const operationId = 'ae7b0213-4f27-45d1-b77e-c7b8c421e120';
const sha256 = 'a'.repeat(64);
describe('avatar contract', () => {
  it('accepts the source limit and rejects larger, invalid or actor-supplied requests', () => {
    expect(
      PrepareAvatarInputSchema.safeParse({
        operationId,
        sha256,
        byteLength: 10 * 1024 * 1024,
      }).success,
    ).toBe(true);
    for (const byteLength of [0, -1, 0.5, 10 * 1024 * 1024 + 1])
      expect(
        PrepareAvatarInputSchema.safeParse({ operationId, sha256, byteLength })
          .success,
      ).toBe(false);
    expect(
      PrepareAvatarInputSchema.safeParse({
        operationId,
        sha256: 'not-a-digest',
        byteLength: 1,
      }).success,
    ).toBe(false);
    expect(
      PrepareAvatarInputSchema.safeParse({
        operationId,
        sha256,
        byteLength: 1,
        actorId: 'other',
      }).success,
    ).toBe(false);
    expect(profileContract.avatar.prepare).toBeDefined();
  });
  it('accepts contained finite percentages only', () => {
    expect(
      ImageCropSchema.safeParse({ x: 0, y: 0, width: 100, height: 100 })
        .success,
    ).toBe(true);
    for (const crop of [
      { x: 80, y: 0, width: 21, height: 20 },
      { x: -1, y: 0, width: 10, height: 10 },
      { x: 0, y: NaN, width: 10, height: 10 },
      { x: 0, y: 0, width: 0, height: 10 },
    ])
      expect(ImageCropSchema.safeParse(crop).success).toBe(false);
  });
  it('keeps managed identity optional and not writable as a profile patch', () => {
    const profile = {
      email: 'a@example.test',
      displayName: null,
      bio: null,
      locale: 'en',
      timezone: null,
      avatarUrl: null,
    };
    expect(ProfileSchema.safeParse(profile).success).toBe(true);
    expect(
      ProfileSchema.parse({ ...profile, managedAvatarId: operationId })
        .managedAvatarId,
    ).toBe(operationId);
    expect(
      ProfileUpdateSchema.safeParse({ managedAvatarId: operationId }).success,
    ).toBe(false);
    expect(
      ProfileUpdateSchema.safeParse({ avatarUrl: 'https://example.test' })
        .success,
    ).toBe(false);
  });
  it('pins the approved resource policy', () => {
    expect(AVATAR_IMAGE_POLICY).toEqual({
      maxSourceBytes: 10 * 1024 * 1024,
      maxInputPixels: 64_000_000,
      maxDimension: 256,
      quality: 80,
      maxOutputBytes: 256 * 1024,
    });
  });
});
