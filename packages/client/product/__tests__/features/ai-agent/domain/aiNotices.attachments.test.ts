import { describe, expect, it } from 'vitest';
import { agentFailureMessage, agentToolCardLabel, composerNotices } from '@/features/ai-agent/domain/aiNotices';
import { AttachmentUploadError } from '@/features/agent/application/uploadAgentAttachments';

describe('attachment notices and tool labels', () => {
  it('warns when the selected model cannot see images', () => {
    expect(composerNotices({ imageAttachmentsInvisible: true })).toEqual([
      { id: 'attachments:not-visible', severity: 'info', message: 'This model cannot view images; it can only see their attachment names.' },
    ]);
    expect(composerNotices({})).toEqual([]);
  });

  it('words client and server attachment failures', () => {
    expect(agentFailureMessage(new AttachmentUploadError('too-large', 'big.png'))).toBe('The attachment is too large (10 MB limit).');
    expect(agentFailureMessage(new Error('AGENT_ATTACHMENT_REJECTED:media-type-mismatch'))).toBe('The file content does not match its type.');
  });

  it('names the placed image from its description', () => {
    expect(agentToolCardLabel({ name: 'place_image', subject: 'Sunlit studio', count: 1, status: 'completed' })).toBe('Photo: Sunlit studio');
  });
});
