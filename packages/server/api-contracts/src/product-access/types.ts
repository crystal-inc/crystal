import { z } from 'zod';

export const rolloutFeatures = { codeMode: 'code-mode' } as const;
export type RolloutFeature = (typeof rolloutFeatures)[keyof typeof rolloutFeatures];

export const productEditionSchema = z.enum(['free', 'pro']);
export type ProductEdition = z.infer<typeof productEditionSchema>;

export const productCapabilitySchema = z.enum([
  'cloud-projects',
  'collaboration',
  'crystal-ai',
  'server-capture',
  'cloud-account',
]);
export type ProductCapability = z.infer<typeof productCapabilitySchema>;

export const productAccessSchema = z
  .object({
    schemaVersion: z.literal(1),
    userId: z.string().min(1).max(256),
    edition: productEditionSchema,
    revision: z
      .string()
      .max(20)
      .regex(/^(0|[1-9][0-9]*)$/),
  })
  .strict();
export type ProductAccess = z.infer<typeof productAccessSchema>;

/** Product access supplements, and never replaces, a resource's own ACL. */
export function hasProductCapability(
  access: ProductAccess,
  capability: ProductCapability,
): boolean {
  return (
    access.edition === 'pro' &&
    productCapabilitySchema.safeParse(capability).success
  );
}
