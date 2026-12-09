import { expect, it, vi } from 'vitest';
import { uploadAgentAttachments } from '@/features/agent/application/uploadAgentAttachments';
import { AGENT_ATTACHMENT_MAX_BYTES } from '@repo/api-contracts';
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

it('sends a photo over the upload limit scaled down to fit it', async () => {
  // Noise does not compress: about 16 MB as a PNG.
  const side = 2048;
  const canvas = new OffscreenCanvas(side, side);
  const pixels = new ImageData(side, side);
  for (let i = 0; i < pixels.data.length; i += 4) {
    pixels.data[i] = Math.random() * 256;
    pixels.data[i + 1] = Math.random() * 256;
    pixels.data[i + 2] = Math.random() * 256;
    pixels.data[i + 3] = 255;
  }
  canvas.getContext('2d')!.putImageData(pixels, 0, 0);
  const png = await canvas.convertToBlob({ type: 'image/png' });
  expect(png.size).toBeGreaterThan(AGENT_ATTACHMENT_MAX_BYTES);
  const upload = vi.fn(async (_: { bytes: Uint8Array }) => undefined);
  await uploadAgentAttachments({
    sessionId: 's-1',
    attachments: [
      {
        id: 'a',
        name: 'noise.png',
        kind: 'image',
        file: {
          name: 'noise.png',
          mediaType: 'image/png',
          size: png.size,
          toFile: async () =>
            new File([png], 'noise.png', { type: 'image/png' }),
        },
      },
    ],
    gateway: {
      prepareAttachmentUpload: async () => ({
        uploadId: 'up-1',
        uploadUrl: '/rpc/uploads/up-1',
        maxBodyBytes: AGENT_ATTACHMENT_MAX_BYTES,
        creationWithUpload: true,
      }),
      completeAttachmentUpload: async () => ({
        attachmentId: 'att-1',
        kind: 'image',
        name: 'noise.jpg',
        mediaType: 'image/jpeg',
        byteLength: 1,
        url: null,
        width: null,
        height: null,
      }),
      attachUrl: async () => {
        throw new Error('unexpected');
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
  const sent = upload.mock.calls[0]![0].bytes;
  expect(sent.byteLength).toBeLessThanOrEqual(AGENT_ATTACHMENT_MAX_BYTES);
  expect(sniffRasterFormat(sent)).toBe('jpeg');
}, 30_000);
