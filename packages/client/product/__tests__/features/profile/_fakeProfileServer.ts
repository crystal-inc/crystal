import { ORPCError } from '@orpc/client';
import type { Profile, ProfileUpdate } from '@repo/api-contracts';

/**
 * The profile procedures as the server answers them, held in memory: a locale is stored in its
 * canonical spelling, `UTC` is a timezone like any IANA zone, and a value that names nothing real
 * is refused with the server's own `PROFILE_INVALID` code and the field in its message. Tests read
 * the stored profile back as state.
 */
export function createFakeProfileServer(initial: Profile) {
  let stored: Profile = initial;
  const zones = new Set([...Intl.supportedValuesOf('timeZone'), 'UTC']);

  const client = {
    profile: {
      get: async (): Promise<Profile> => stored,
      update: async (update: ProfileUpdate): Promise<Profile> => {
        let locale = stored.locale;
        if (update.locale !== undefined) {
          try {
            locale = Intl.getCanonicalLocales(update.locale)[0]!;
          } catch {
            throw new ORPCError('PROFILE_INVALID', {
              status: 400,
              message: 'PROFILE_LOCALE_INVALID',
            });
          }
        }
        if (
          update.timezone !== undefined &&
          update.timezone !== null &&
          !zones.has(update.timezone)
        ) {
          throw new ORPCError('PROFILE_INVALID', {
            status: 400,
            message: 'PROFILE_TIMEZONE_INVALID',
          });
        }
        stored = {
          ...stored,
          ...(update.displayName !== undefined && {
            displayName: update.displayName,
          }),
          ...(update.bio !== undefined && { bio: update.bio }),
          ...(update.timezone !== undefined && { timezone: update.timezone }),
          locale,
        };
        return stored;
      },
    },
  };

  return { client, stored: () => stored };
}
