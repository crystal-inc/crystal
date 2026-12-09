import { describe, expect, it } from 'vitest';
import {
  AGENT_ATTACHMENT_MAX_BYTES,
  AttachAgentUrlInputSchema,
  AgentAttachmentSummarySchema,
  CompleteAgentAttachmentUploadInputSchema,
  PrepareAgentAttachmentUploadInputSchema,
} from './attachments';

const sha256 = 'a'.repeat(64);

describe('agent attachment contract', () => {
  it('prepares an upload only for an allowed type within the size limit', () => {
    const input = {
      sessionId: 's-1',
      name: 'hero.png',
      mediaType: 'image/png',
      byteLength: 1024,
      sha256,
    };
    expect(PrepareAgentAttachmentUploadInputSchema.parse(input)).toEqual(input);
    expect(
      PrepareAgentAttachmentUploadInputSchema.safeParse({
        ...input,
        mediaType: 'application/x-msdownload',
      }).success,
    ).toBe(false);
    expect(
      PrepareAgentAttachmentUploadInputSchema.safeParse({
        ...input,
        byteLength: AGENT_ATTACHMENT_MAX_BYTES + 1,
      }).success,
    ).toBe(false);
    expect(
      PrepareAgentAttachmentUploadInputSchema.safeParse({
        ...input,
        sha256: 'A'.repeat(64),
      }).success,
    ).toBe(false);
    expect(
      PrepareAgentAttachmentUploadInputSchema.safeParse({
        ...input,
        sessionId: 'a:b',
      }).success,
    ).toBe(false);
    expect(
      PrepareAgentAttachmentUploadInputSchema.safeParse({ ...input, extra: 1 })
        .success,
    ).toBe(false);
  });

  it('completes an upload by id', () => {
    expect(
      CompleteAgentAttachmentUploadInputSchema.safeParse({
        sessionId: 's-1',
        uploadId: 'u-1',
        name: 'logo.svg',
        mediaType: 'image/svg+xml',
      }).success,
    ).toBe(true);
    expect(
      CompleteAgentAttachmentUploadInputSchema.safeParse({
        sessionId: 's-1',
        uploadId: 'u-1',
        name: 'brief.pdf',
        mediaType: 'application/pdf',
      }).success,
    ).toBe(false);
  });

  it('attaches only http(s) links without credentials', () => {
    expect(
      AttachAgentUrlInputSchema.safeParse({
        sessionId: 's-1',
        url: 'https://stripe.com/pricing',
      }).success,
    ).toBe(true);
    for (const url of [
      'javascript:alert(1)',
      'file:///etc/passwd',
      'https://user:pw@example.com/',
      'not a url',
      `https://example.com/${'a'.repeat(2050)}`,
    ]) {
      expect(
        AttachAgentUrlInputSchema.safeParse({ sessionId: 's-1', url }).success,
      ).toBe(false);
    }
  });

  it('summarises an attachment without bytes', () => {
    const summary = {
      attachmentId: 'a1',
      kind: 'image',
      name: 'hero.png',
      mediaType: 'image/png',
      byteLength: 3,
      url: null,
      width: 2,
      height: 1,
    };
    expect(AgentAttachmentSummarySchema.parse(summary)).toEqual(summary);
  });
});
