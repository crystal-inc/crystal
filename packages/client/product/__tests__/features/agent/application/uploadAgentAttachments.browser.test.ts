import { expect, it, vi } from 'vitest';
import { uploadAgentAttachments } from '@/features/agent/application/uploadAgentAttachments';
import { sniffRasterFormat } from '@repo/shared';

it('sends a WebP image as a JPEG named to match, the bytes it hashed', async () => {
  const canvas = new OffscreenCanvas(20, 10);
  const context = canvas.getContext('2d')!;
  context.fillStyle = '#336699';
  context.fillRect(0, 0, 20, 10);
  const webp = await canvas.convertToBlob({ type: 'image/webp' });
  const prepared: { name: string; mediaType: string }[] = [];
  const upload = vi.fn(async (_: { bytes: Uint8Array }) => undefined);
  await uploadAgentAttachments({
    sessionId: 's-1',
    attachments: [
      {
        id: 'a',
        name: 'banner.webp',
        kind: 'image',
        file: {
          name: 'banner.webp',
          mediaType: 'image/webp',
          toFile: async () =>
            new File([webp], 'banner.webp', { type: 'image/webp' }),
        },
      },
    ],
    gateway: {
      prepareAttachmentUpload: async (input) => {
        prepared.push({ name: input.name, mediaType: input.mediaType });
        return {
          uploadId: 'up-1',
          uploadUrl: '/rpc/uploads/up-1',
          maxBodyBytes: 1 << 20,
          creationWithUpload: true,
        };
      },
      completeAttachmentUpload: async () => ({
        attachmentId: 'att-1',
        kind: 'image',
        name: 'banner.jpg',
        mediaType: 'image/jpeg',
        byteLength: 1,
        url: null,
        width: 20,
        height: 10,
      }),
      attachUrl: async () => {
        throw new Error('no links here');
      },
    },
    baseUrl: 'https://api.crystal.design',
    getAuthorization: async () => ({
      credential: 'c',
      credentials: 'include' as const,
      headers: {},
    }),
    upload,
  });
  expect(prepared).toEqual([{ name: 'banner.jpg', mediaType: 'image/jpeg' }]);
  expect(sniffRasterFormat(upload.mock.calls[0]![0].bytes)).toBe('jpeg');
});
