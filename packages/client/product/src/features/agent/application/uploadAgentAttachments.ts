import {
  AGENT_ATTACHMENT_MAX_BYTES,
  AGENT_ATTACHMENT_MEDIA_TYPES,
  type AgentAttachmentMediaType,
  type AgentAttachmentSummary,
  type AgentAttachmentUploadGrant,
  type AttachAgentUrlInput,
  type CompleteAgentAttachmentUploadInput,
  type PrepareAgentAttachmentUploadInput,
} from '@repo/api-contracts';
import { sha256Async } from '@repo/shared';
import type { RequestAuthorization } from '@/features/auth/authSession';
import type { AiAttachmentRef } from '@/features/editor/core/types/aiAttachment';
import { uploadStagedBytes } from '@/features/uploads/uploadStagedBytes';

export type AgentAttachmentGateway = Readonly<{
  prepareAttachmentUpload(
    input: PrepareAgentAttachmentUploadInput,
  ): Promise<AgentAttachmentUploadGrant>;
  completeAttachmentUpload(
    input: CompleteAgentAttachmentUploadInput,
  ): Promise<AgentAttachmentSummary>;
  attachUrl(input: AttachAgentUrlInput): Promise<AgentAttachmentSummary>;
}>;

export type AttachmentUploadFailure =
  | 'unreadable'
  | 'too-large'
  | 'unsupported';
const FAILURE_MESSAGES: Readonly<Record<AttachmentUploadFailure, string>> = {
  unreadable: 'ATTACHMENT_UPLOAD_UNREADABLE',
  'too-large': 'ATTACHMENT_UPLOAD_TOO_LARGE',
  unsupported: 'ATTACHMENT_UPLOAD_UNSUPPORTED',
};

export class AttachmentUploadError extends Error {
  readonly code: AttachmentUploadFailure;
  readonly attachmentName: string;
  constructor(
    code: AttachmentUploadFailure,
    attachmentName: string,
    options?: { cause?: unknown },
  ) {
    super(FAILURE_MESSAGES[code], options);
    this.name = 'AttachmentUploadError';
    this.code = code;
    this.attachmentName = attachmentName;
  }
}

const BY_EXTENSION: Readonly<Record<string, AgentAttachmentMediaType>> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  svg: 'image/svg+xml',
  txt: 'text/plain',
  md: 'text/markdown',
  markdown: 'text/markdown',
  csv: 'text/csv',
  html: 'text/html',
  htm: 'text/html',
  json: 'application/json',
};

export function attachmentMediaType(
  name: string,
  declared?: string,
): AgentAttachmentMediaType | null {
  if (
    declared &&
    (AGENT_ATTACHMENT_MEDIA_TYPES as readonly string[]).includes(declared)
  )
    return declared as AgentAttachmentMediaType;
  const extension = name.includes('.')
    ? name.toLowerCase().split('.').pop()!
    : '';
  return BY_EXTENSION[extension] ?? null;
}

export async function uploadAgentAttachments(
  input: Readonly<{
    sessionId: string;
    attachments: readonly AiAttachmentRef[];
    gateway: AgentAttachmentGateway;
    baseUrl: string;
    getAuthorization(): Promise<RequestAuthorization>;
    signal?: AbortSignal;
    assertActive?(): void;
    upload?: typeof uploadStagedBytes;
  }>,
): Promise<readonly string[]> {
  const upload = input.upload ?? uploadStagedBytes;
  const ids: string[] = [];
  const assertActive = () => {
    input.signal?.throwIfAborted();
    input.assertActive?.();
  };
  for (const attachment of input.attachments) {
    assertActive();
    if (attachment.kind === 'folder')
      throw new AttachmentUploadError('unsupported', attachment.name);
    if (attachment.kind === 'link') {
      if (!attachment.url)
        throw new AttachmentUploadError('unreadable', attachment.name);
      const attached = await input.gateway.attachUrl({
        sessionId: input.sessionId,
        url: attachment.url,
      });
      assertActive();
      ids.push(attached.attachmentId);
      continue;
    }
    if (!attachment.file)
      throw new AttachmentUploadError('unreadable', attachment.name);
    if ((attachment.file.size ?? 0) > AGENT_ATTACHMENT_MAX_BYTES)
      throw new AttachmentUploadError('too-large', attachment.name);
    let file: File;
    try {
      file = await attachment.file.toFile();
    } catch (cause) {
      throw new AttachmentUploadError('unreadable', attachment.name, { cause });
    }
    assertActive();
    const mediaType = attachmentMediaType(
      attachment.name,
      file.type || attachment.file.mediaType,
    );
    if (!mediaType)
      throw new AttachmentUploadError('unsupported', attachment.name);
    if (file.size === 0)
      throw new AttachmentUploadError('unreadable', attachment.name);
    if (file.size > AGENT_ATTACHMENT_MAX_BYTES)
      throw new AttachmentUploadError('too-large', attachment.name);
    const bytes = new Uint8Array(await file.arrayBuffer());
    assertActive();
    const sha256 = await sha256Async(bytes);
    assertActive();
    const name = attachment.name.slice(0, 255);
    const grant = await input.gateway.prepareAttachmentUpload({
      sessionId: input.sessionId,
      name,
      mediaType,
      byteLength: bytes.byteLength,
      sha256,
    });
    assertActive();
    await upload({
      url: new URL(grant.uploadUrl, input.baseUrl).href,
      bytes,
      maxBodyBytes: grant.maxBodyBytes,
      creationWithUpload: grant.creationWithUpload,
      getAuthorization: input.getAuthorization,
      ...(input.signal ? { signal: input.signal } : {}),
    });
    assertActive();
    const completed = await input.gateway.completeAttachmentUpload({
      sessionId: input.sessionId,
      uploadId: grant.uploadId,
      name,
      mediaType,
    });
    assertActive();
    ids.push(completed.attachmentId);
  }
  return ids;
}
