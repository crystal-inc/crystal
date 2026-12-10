import { oc } from '@orpc/contract';
import { z } from 'zod';

/** A tour's track; each track numbers its own releases. */
export const TourTrackSchema = z.enum(['main']);
export type TourTrack = z.infer<typeof TourTrackSchema>;

const TourReleaseSchema = z.number().int().positive();

/** The newest release seen per track; a missing track is none seen. */
export const TourProgressSchema = z
  .object({ seen: z.partialRecord(TourTrackSchema, TourReleaseSchema) })
  .strict();
export type TourProgress = z.infer<typeof TourProgressSchema>;

/** Never lowers a track: marking an older release keeps the newer one. */
export const MarkTourSeenSchema = z
  .object({ track: TourTrackSchema, release: TourReleaseSchema })
  .strict();
export type MarkTourSeen = z.infer<typeof MarkTourSeenSchema>;

export const tourContract = {
  get: oc.output(TourProgressSchema),
  markSeen: oc.input(MarkTourSeenSchema).output(TourProgressSchema),
};
