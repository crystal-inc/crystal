import { oc } from '@orpc/contract';
import { z } from 'zod';

/** One attachment's byte limit; the server's `agent_attachments` table checks the same number. */
export const AGENT_ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;

/** Uploadable types whose contents can be delivered to the agent. */
export const AGENT_ATTACHMENT_MEDIA_TYPES = [
  'image/png',
  'image/jpeg',
  'image/svg+xml',
  'text/plain',
  'text/markdown',
  'text/csv',
  'text/html',
  'application/json',
] as const;
export type AgentAttachmentMediaType =
  (typeof AGENT_ATTACHMENT_MEDIA_TYPES)[number];

/** Why the server refused an attachment; the `message` of its error ends in one of these. */
export const AGENT_ATTACHMENT_REJECTION_REASONS = [
  'unsupported-media-type',
  'too-large',
  'media-type-mismatch',
  'upload-unavailable',
  'invalid-url',
  'too-many',
  'unknown-attachment',
] as const;
export type AgentAttachmentRejectionReason =
  (typeof AGENT_ATTACHMENT_REJECTION_REASONS)[number];

const SessionId = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const Name = z.string().min(1).max(255);
const MediaType = z.enum(AGENT_ATTACHMENT_MEDIA_TYPES);

const isHttpUrl = (value: string): boolean => {
  try {
    const url = new URL(value);
    return (
      (url.protocol === 'https:' || url.protocol === 'http:') &&
      url.username === '' &&
      url.password === ''
    );
  } catch {
    return false;
  }
};

export const AgentAttachmentSummarySchema = z
  .object({
    attachmentId: z.string().min(1).max(128),
    kind: z.enum(['image', 'file', 'url']),
    name: Name,
    mediaType: z.string().max(255).nullable(),
    byteLength: z.number().int().min(0),
    url: z.string().max(2048).nullable(),
    width: z.number().int().positive().nullable(),
    height: z.number().int().positive().nullable(),
  })
  .strict();

export const PrepareAgentAttachmentUploadInputSchema = z
  .object({
    sessionId: SessionId,
    name: Name,
    mediaType: MediaType,
    byteLength: z.number().int().min(1).max(AGENT_ATTACHMENT_MAX_BYTES),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict();

/** A staged-upload ticket: the client PATCHes the bytes to `uploadUrl` with tus, then completes. */
export const AgentAttachmentUploadGrantSchema = z
  .object({
    uploadId: z.string().min(1).max(512),
    uploadUrl: z.string().min(1).max(2048),
    maxBodyBytes: z.number().int().positive(),
    creationWithUpload: z.boolean(),
  })
  .strict();

export const CompleteAgentAttachmentUploadInputSchema = z
  .object({
    sessionId: SessionId,
    uploadId: z.string().min(1).max(512),
    name: Name,
    mediaType: MediaType,
  })
  .strict();

export const AttachAgentUrlInputSchema = z
  .object({
    sessionId: SessionId,
    url: z
      .string()
      .max(2048)
      .refine(isHttpUrl, 'an http(s) URL without credentials'),
  })
  .strict();

export type AgentAttachmentSummary = z.infer<
  typeof AgentAttachmentSummarySchema
>;
export type PrepareAgentAttachmentUploadInput = z.infer<
  typeof PrepareAgentAttachmentUploadInputSchema
>;
export type AgentAttachmentUploadGrant = z.infer<
  typeof AgentAttachmentUploadGrantSchema
>;
export type CompleteAgentAttachmentUploadInput = z.infer<
  typeof CompleteAgentAttachmentUploadInputSchema
>;
export type AttachAgentUrlInput = z.infer<typeof AttachAgentUrlInputSchema>;

export const AgentAttachmentContentSchema = z
  .object({
    name: Name,
    mediaType: z.string().min(1).max(128),
    base64: z
      .string()
      .min(1)
      .max(14 * 1024 * 1024),
  })
  .strict();
export type AgentAttachmentContent = z.infer<
  typeof AgentAttachmentContentSchema
>;

export const agentAttachmentProcedures = {
  readAttachment: oc
    .input(z.object({ sessionId: SessionId, attachmentId: SessionId }).strict())
    .output(AgentAttachmentContentSchema),
  prepareAttachmentUpload: oc
    .input(PrepareAgentAttachmentUploadInputSchema)
    .output(AgentAttachmentUploadGrantSchema),
  completeAttachmentUpload: oc
    .input(CompleteAgentAttachmentUploadInputSchema)
    .output(AgentAttachmentSummarySchema),
  attachUrl: oc
    .input(AttachAgentUrlInputSchema)
    .output(AgentAttachmentSummarySchema),
};
