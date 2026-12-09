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
import { SVG_MIME, isImageMime, sha256Async } from '@repo/shared';
import type { RequestAuthorization } from '@/features/auth/authSession';
import type { AiAttachmentRef } from '@/features/editor/core/types/aiAttachment';
import { uploadStagedBytes } from '@/features/uploads/uploadStagedBytes';
import {
  ImageConversionError,
  convertImage,
  type ConvertedImage,
} from '@/shared/images/convertImage';
import {
  CHAT_IMAGE_FORMATS,
  DOCUMENT_IMAGE_FIT,
} from '@/shared/images/imageConversionRules';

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

/** A raster image (not SVG, which travels as text): by its kind or declared type. */
function isRasterImageAttachment(
  attachment: AiAttachmentRef,
  declaredType: string | undefined,
): boolean {
  if (declaredType === SVG_MIME || /\.svg$/i.test(attachment.name))
    return false;
  return attachment.kind === 'image' || isImageMime(declaredType);
}

const CHAT_IMAGE_EXTENSION: Readonly<
  Record<'image/png' | 'image/jpeg', string>
> = { 'image/png': 'png', 'image/jpeg': 'jpg' };

/**
 * An image attachment as the agent contract takes it: a PNG or JPEG within
 * the upload limit kept as it is, anything else converted (`convertImage`),
 * scaled down until it fits that limit, and renamed to match.
 */
async function prepareImageAttachment(
  file: File,
  name: string,
  signal: AbortSignal | undefined,
): Promise<{
  bytes: Uint8Array<ArrayBuffer>;
  mediaType: AgentAttachmentMediaType;
  name: string;
}> {
  let image: ConvertedImage;
  try {
    image = await convertImage(file, {
      keep: CHAT_IMAGE_FORMATS,
      fit: { ...DOCUMENT_IMAGE_FIT, maxBytes: AGENT_ATTACHMENT_MAX_BYTES },
      ...(signal ? { signal } : {}),
    });
  } catch (cause) {
    if (cause instanceof ImageConversionError)
      throw new AttachmentUploadError(
        cause.kind === 'too-large' ? 'too-large' : 'unsupported',
        name,
        { cause },
      );
    throw cause;
  }
  const { mimeType } = image;
  if (mimeType !== 'image/png' && mimeType !== 'image/jpeg')
    throw new AttachmentUploadError('unsupported', name);
  return {
    bytes: image.bytes,
    mediaType: mimeType,
    name: image.converted
      ? `${name.replace(/\.[^./\\]*$/, '')}.${CHAT_IMAGE_EXTENSION[mimeType]}`
      : name,
  };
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
    // An image over the limit is scaled down to fit it; any other file is
    // refused before it is read.
    if (
      !isRasterImageAttachment(attachment, attachment.file.mediaType) &&
      (attachment.file.size ?? 0) > AGENT_ATTACHMENT_MAX_BYTES
    )
      throw new AttachmentUploadError('too-large', attachment.name);
    let file: File;
    try {
      file = await attachment.file.toFile();
    } catch (cause) {
      throw new AttachmentUploadError('unreadable', attachment.name, { cause });
    }
    assertActive();
    const declaredType = file.type || attachment.file.mediaType;
    const image = isRasterImageAttachment(attachment, declaredType);
    const declaredMediaType = image
      ? null
      : attachmentMediaType(attachment.name, declaredType);
    if (!image && !declaredMediaType)
      throw new AttachmentUploadError('unsupported', attachment.name);
    if (file.size === 0)
      throw new AttachmentUploadError('unreadable', attachment.name);
    if (!image && file.size > AGENT_ATTACHMENT_MAX_BYTES)
      throw new AttachmentUploadError('too-large', attachment.name);
    const prepared = image
      ? await prepareImageAttachment(file, attachment.name, input.signal)
      : {
          bytes: new Uint8Array(await file.arrayBuffer()),
          mediaType: declaredMediaType!,
          name: attachment.name,
        };
    const { bytes, mediaType } = prepared;
    assertActive();
    if (bytes.byteLength > AGENT_ATTACHMENT_MAX_BYTES)
      throw new AttachmentUploadError('too-large', attachment.name);
    const sha256 = await sha256Async(bytes);
    assertActive();
    const name = prepared.name.slice(0, 255);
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
