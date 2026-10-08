import { z } from 'zod';

export const ProfileSchema = z.object({
  email: z.string(),
  displayName: z.string().nullable(),
  bio: z.string().nullable(),
  locale: z.string(),
  timezone: z.string().nullable(),
  avatarUrl: z.string().nullable(),
  managedAvatarId: z.string().uuid().nullable().optional(),
});
export type Profile = z.infer<typeof ProfileSchema>;
