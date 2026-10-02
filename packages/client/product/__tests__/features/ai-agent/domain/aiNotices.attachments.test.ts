import { describe, expect, it } from 'vitest';
import { agentFailureMessage, agentToolCardLabel, composerNotices } from '@/features/ai-agent/domain/aiNotices';
import { AttachmentUploadError } from '@/features/agent/application/uploadAgentAttachments';

describe('attachment notices and tool labels', () => {
  it('warns when the selected model cannot see images', () => {
    expect(composerNotices({ imageAttachmentsInvisible: true })).toEqual([
      { id: 'attachments:not-visible', severity: 'info', message: 'Ten model nie widzi obrazów — załączone obrazy zna tylko z nazwy.' },
    ]);
    expect(composerNotices({})).toEqual([]);
  });

  it('words client and server attachment failures', () => {
    expect(agentFailureMessage(new AttachmentUploadError('too-large', 'big.png'))).toBe('Załącznik jest za duży (limit 10 MB).');
    expect(agentFailureMessage(new Error('AGENT_ATTACHMENT_REJECTED:media-type-mismatch'))).toBe('Zawartość pliku nie zgadza się z jego typem.');
  });

  it('names the placed image from its description', () => {
    expect(agentToolCardLabel({ name: 'place_image', subject: 'Sunlit studio', count: 1, status: 'completed' })).toBe('Zdjęcie: Sunlit studio');
  });
});
