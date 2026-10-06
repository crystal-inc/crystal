import { z } from 'zod';

const count = z.number().int().min(0).max(256);
/** Measured requirements and model inspection of authored scopes, never a quality score. */
export const DesignRunVerificationSchema = z
  .object({
    checkpointHash: z.string().regex(/^sha256:[a-f0-9]{64}$/u),
    requirements: z
      .object({
        measured: count,
        satisfied: count,
        unverified: count,
        missing: z.array(z.string().min(1).max(80)).max(256),
      })
      .strict(),
    visual: z
      .object({
        required: count,
        inspected: count,
        unavailableReasons: z.array(z.string().min(1).max(128)).max(32),
      })
      .strict(),
  })
  .strict()
  .superRefine((value, ctx) => {
    const r = value.requirements,
      v = value.visual;
    if (
      r.satisfied + r.missing.length !== r.measured ||
      r.measured + r.unverified > 256 ||
      new Set(r.missing).size !== r.missing.length ||
      v.inspected > v.required
    )
      ctx.addIssue({
        code: 'custom',
        message: 'Inconsistent verification counts',
      });
  });
export type DesignRunVerificationV1 = z.infer<
  typeof DesignRunVerificationSchema
>;
export function isDesignRunVerified(value: DesignRunVerificationV1): boolean {
  const r = value.requirements,
    v = value.visual;
  return (
    r.measured > 0 &&
    r.satisfied === r.measured &&
    r.unverified === 0 &&
    v.required > 0 &&
    v.inspected === v.required &&
    v.unavailableReasons.length === 0
  );
}
