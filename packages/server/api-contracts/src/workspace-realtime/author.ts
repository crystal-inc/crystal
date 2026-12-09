import { z } from 'zod';

/**
 * Who wrote a realtime document update: a person at their own client, or a design run acting
 * for one. Both sides of the workspace socket validate this one shape.
 */
export const RealtimeAuthorSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('user') }).strict(),
  z
    .object({
      kind: z.literal('agent'),
      runId: z.string().min(1).max(512),
      /** The user the run acts for; only that user's client tracks the update in undo. */
      onBehalfOf: z.string().min(1).max(512),
    })
    .strict(),
]);
export type RealtimeAuthor = z.infer<typeof RealtimeAuthorSchema>;

export const USER_AUTHOR: Readonly<RealtimeAuthor> = { kind: 'user' };

/**
 * Carries `encodeAuthorHeader(author)`: the author's JSON as UNPADDED base64url. Unpadded is the
 * only accepted form — a value carrying `=` (or any other character outside the base64url
 * alphabet) decodes as `USER_AUTHOR`.
 */
export const REALTIME_AUTHOR_HEADER = 'X-Document-Author';

function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary)
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/u, '');
}

function fromBase64Url(value: string): string | null {
  if (!/^[A-Za-z0-9_-]+$/u.test(value)) return null;
  const padded =
    value.replaceAll('-', '+').replaceAll('_', '/') +
    '='.repeat((4 - (value.length % 4)) % 4);
  try {
    const binary = atob(padded);
    return new TextDecoder().decode(
      Uint8Array.from(binary, (c) => c.charCodeAt(0)),
    );
  } catch {
    return null;
  }
}

export function encodeAuthorHeader(author: RealtimeAuthor): string {
  return toBase64Url(JSON.stringify(RealtimeAuthorSchema.parse(author)));
}

/** Never throws: an absent or unreadable author is a user author, the safe default for undo. */
export function decodeAuthorHeader(value: string | null): RealtimeAuthor {
  if (value === null) return USER_AUTHOR;
  const text = fromBase64Url(value);
  if (text === null) return USER_AUTHOR;
  try {
    const parsed = RealtimeAuthorSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : USER_AUTHOR;
  } catch {
    return USER_AUTHOR;
  }
}
