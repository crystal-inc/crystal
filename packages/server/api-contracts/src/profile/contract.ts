import { oc } from '@orpc/contract'
import { z } from 'zod'

/**
 * The width of the `auth_users.display_name` column. The server states the same bound as
 * `MAX_DISPLAY_NAME_LENGTH` and pins the two equal in its own tests; it is a plain number here
 * because this public package cannot import from the private server.
 */
export const PROFILE_DISPLAY_NAME_MAX_LENGTH = 255

/**
 * The signed-in account's profile. `email` is read-only through this contract: changing the address
 * that signs the account in is an identity change with its own confirmation, not a profile edit.
 */
export const ProfileSchema = z.object({
  email: z.string(),
  displayName: z.string().nullable(),
  bio: z.string().nullable(),
  locale: z.string(),
  timezone: z.string().nullable(),
  avatarUrl: z.string().nullable(),
})
export type Profile = z.infer<typeof ProfileSchema>

/**
 * A partial edit: a field left out is left alone, `null` clears it. `.strict()` so a stray key —
 * `userId`, `email` — is a validation error rather than silently dropped; the account being edited
 * comes only from the request's session, and an input that tried to name one is a bug to surface.
 * `locale` is never null because the column always holds one (it defaults to `en`). Whether a
 * locale or timezone actually EXISTS is the server's check (`Intl`), not a length.
 */
export const ProfileUpdateSchema = z
  .object({
    displayName: z.string().max(PROFILE_DISPLAY_NAME_MAX_LENGTH).nullable().optional(),
    bio: z.string().max(2000).nullable().optional(),
    locale: z.string().min(2).max(35).optional(),
    timezone: z.string().max(64).nullable().optional(),
  })
  .strict()
export type ProfileUpdate = z.infer<typeof ProfileUpdateSchema>

export const profileContract = {
  get: oc.output(ProfileSchema),
  update: oc.input(ProfileUpdateSchema).output(ProfileSchema),
}
