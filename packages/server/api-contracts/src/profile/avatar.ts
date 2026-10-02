import { oc } from '@orpc/contract';
import { z } from 'zod';
import { ProfileSchema } from './profile-schema';

export const AVATAR_IMAGE_POLICY = Object.freeze({
  maxSourceBytes: 10 * 1024 * 1024,
  maxInputPixels: 64_000_000,
  maxDimension: 256,
  quality: 80,
  maxOutputBytes: 256 * 1024,
});
export const ImageCropSchema = z
  .object({
    x: z.number().finite().min(0).max(100),
    y: z.number().finite().min(0).max(100),
    width: z.number().finite().positive().max(100),
    height: z.number().finite().positive().max(100),
  })
  .strict()
  .refine((crop) => crop.x + crop.width <= 100 && crop.y + crop.height <= 100);
export type ImageCrop = z.infer<typeof ImageCropSchema>;

const AvatarOperationIdSchema = z.string().uuid().toLowerCase();

export const PrepareAvatarInputSchema = z
  .object({
    operationId: AvatarOperationIdSchema,
    byteLength: z
      .number()
      .int()
      .positive()
      .max(AVATAR_IMAGE_POLICY.maxSourceBytes),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict();
export type PrepareAvatarInput = z.infer<typeof PrepareAvatarInputSchema>;
export const AvatarUploadTicketSchema = z.object({
  operationId: AvatarOperationIdSchema,
  uploadId: z.string(),
  url: z.string(),
  capabilities: z.object({
    maxBodyBytes: z.number().int().positive(),
    creationWithUpload: z.boolean(),
    maxImageBytes: z.number().int().positive(),
  }),
});
export type AvatarUploadTicket = z.infer<typeof AvatarUploadTicketSchema>;
export const AvatarOperationStatusSchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('pending') }),
  z.object({ state: z.literal('published'), profile: ProfileSchema }),
  z.object({ state: z.enum(['cancelled', 'expired', 'rejected']) }),
]);
export type AvatarOperationStatus = z.infer<typeof AvatarOperationStatusSchema>;
const operationInput = z
  .object({ operationId: AvatarOperationIdSchema })
  .strict();
export const avatarContract = {
  prepare: oc.input(PrepareAvatarInputSchema).output(AvatarUploadTicketSchema),
  finalize: oc
    .input(operationInput.extend({ crop: ImageCropSchema }))
    .output(AvatarOperationStatusSchema),
  status: oc.input(operationInput).output(AvatarOperationStatusSchema),
  cancel: oc.input(operationInput).output(AvatarOperationStatusSchema),
};
