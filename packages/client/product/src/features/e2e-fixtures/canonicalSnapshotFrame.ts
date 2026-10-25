import { z } from 'zod';

const digest = z.string().regex(/^sha256:[a-f0-9]{64}$/);
const head = z
  .object({
    documentId: z.string().min(1),
    generation: z.number().int().nonnegative(),
    currentServerSeq: z.number().int().nonnegative(),
    stateHash: digest,
  })
  .passthrough();
const snapshot = head.extend({ snapshotUpdateDigest: digest });

/** Match main's diff hello; only complete snapshots carry an integrity digest. */
export const canonicalSnapshotFrameSchema = z.discriminatedUnion('kind', [
  head.extend({
    kind: z.literal('accepted'),
    sync: z.string(),
    snapshotUpdateDigest: digest.optional(),
  }),
  snapshot.extend({
    kind: z.literal('needsFullSnapshot'),
    snapshot: z.string(),
  }),
  snapshot.extend({ kind: z.literal('snapshotPointer'), url: z.string() }),
]);
