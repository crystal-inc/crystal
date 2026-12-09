import { describe, expect, it, vi } from 'vitest';
import { sha256Async } from '@repo/shared';
import type { PickedFile } from '@/platform';
import {
  AttachmentUploadError,
  attachmentMediaType,
  uploadAgentAttachments,
  type AgentAttachmentGateway,
} from '@/features/agent/application/uploadAgentAttachments';
import type { AiAttachmentRef } from '@/features/editor/core/types/aiAttachment';
import { HEIC_BYTES, jpegHeader } from '@test/shared/images/_imageBytes';

const picked = (
  name: string,
  bytes: Uint8Array,
  mediaType?: string,
): PickedFile => ({
  name,
  ...(mediaType ? { mediaType } : {}),
  toFile: async () =>
    new File(
      [bytes as Uint8Array<ArrayBuffer>],
      name,
      mediaType ? { type: mediaType } : {},
    ),
});
const summary = (attachmentId: string) => ({
  attachmentId,
  kind: 'file' as const,
  name: 'x',
  mediaType: null,
  byteLength: 1,
  url: null,
  width: null,
  height: null,
});
function gateway(): AgentAttachmentGateway & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    prepareAttachmentUpload: vi.fn(async (input) => {
      calls.push(
        `prepare ${input.name} ${input.mediaType} ${input.byteLength} ${input.sha256}`,
      );
      return {
        uploadId: `up-${calls.length}`,
        uploadUrl: `/rpc/uploads/up-${calls.length}`,
        maxBodyBytes: 8 * 1024 * 1024,
        creationWithUpload: true,
      };
    }),
    completeAttachmentUpload: vi.fn(async (input) => {
      calls.push(`complete ${input.uploadId}`);
      return summary(`att-${input.uploadId}`);
    }),
    attachUrl: vi.fn(async (input) => {
      calls.push(`link ${input.url}`);
      return summary('att-link');
    }),
  };
}
const getAuthorization = async () => ({
  credential: 'c',
  credentials: 'include' as const,
  headers: {},
});

describe('uploadAgentAttachments', () => {
  it('hashes, tickets, uploads and completes files before attaching links in order', async () => {
    const bytes = new TextEncoder().encode('# Brief');
    const attachments: AiAttachmentRef[] = [
      {
        id: 'a',
        name: 'brief.md',
        kind: 'file',
        file: picked('brief.md', bytes),
      },
      {
        id: 'b',
        name: 'stripe.com/pricing',
        kind: 'link',
        url: 'https://stripe.com/pricing',
      },
    ];
    const g = gateway();
    const upload = vi.fn(async () => undefined);
    const ids = await uploadAgentAttachments({
      sessionId: 's-1',
      attachments,
      gateway: g,
      baseUrl: 'https://api.crystal.design',
      getAuthorization,
      upload,
    });
    expect(ids).toEqual(['att-up-1', 'att-link']);
    expect(g.calls).toEqual([
      `prepare brief.md text/markdown 7 ${await sha256Async(bytes)}`,
      'complete up-1',
      'link https://stripe.com/pricing',
    ]);
    expect(upload).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'https://api.crystal.design/rpc/uploads/up-1',
        bytes,
        maxBodyBytes: 8 * 1024 * 1024,
        creationWithUpload: true,
      }),
    );
  });

  it('rejects missing, oversized and unsupported files before any request', async () => {
    const g = gateway();
    const run = (attachment: AiAttachmentRef) =>
      uploadAgentAttachments({
        sessionId: 's-1',
        attachments: [attachment],
        gateway: g,
        baseUrl: 'https://api.crystal.design',
        getAuthorization,
        upload: vi.fn(),
      });
    await expect(
      run({
        id: 'a',
        name: 'huge.csv',
        kind: 'file',
        file: picked(
          'huge.csv',
          new Uint8Array(10 * 1024 * 1024 + 1),
          'text/csv',
        ),
      }),
    ).rejects.toMatchObject({ code: 'too-large' });
    await expect(
      run({
        id: 'b',
        name: 'tool.exe',
        kind: 'file',
        file: picked('tool.exe', new Uint8Array([1])),
      }),
    ).rejects.toMatchObject({ code: 'unsupported' });
    await expect(
      run({ id: 'c', name: 'gone.png', kind: 'image' }),
    ).rejects.toBeInstanceOf(AttachmentUploadError);
    expect(g.calls).toEqual([]);
  });

  it('rejects a known oversized file before loading its bytes', async () => {
    const g = gateway();
    const toFile = vi.fn(
      async () => new File(['bytes'], 'huge.csv', { type: 'text/csv' }),
    );
    await expect(
      uploadAgentAttachments({
        sessionId: 's-1',
        attachments: [
          {
            id: 'huge',
            name: 'huge.csv',
            kind: 'file',
            path: '/tmp/huge.csv',
            file: { name: 'huge.csv', size: 10 * 1024 * 1024 + 1, toFile },
          },
        ],
        gateway: g,
        baseUrl: 'https://api.crystal.design',
        getAuthorization,
        upload: vi.fn(),
      }),
    ).rejects.toMatchObject({ code: 'too-large' });
    expect(toFile).not.toHaveBeenCalled();
    expect(g.calls).toEqual([]);
  });

  it('sends a PNG or JPEG image as it is, typed by its bytes', async () => {
    const g = gateway();
    const jpeg = jpegHeader(800, 600);
    await uploadAgentAttachments({
      sessionId: 's-1',
      attachments: [
        // Named and declared as a PNG, but a JPEG.
        {
          id: 'a',
          name: 'shot.png',
          kind: 'image',
          file: picked('shot.png', jpeg, 'image/png'),
        },
      ],
      gateway: g,
      baseUrl: 'https://api.crystal.design',
      getAuthorization,
      upload: vi.fn(),
    });
    expect(g.calls[0]).toBe(
      `prepare shot.png image/jpeg ${jpeg.byteLength} ${await sha256Async(jpeg)}`,
    );
  });

  it('refuses an image it cannot convert to PNG or JPEG before any request', async () => {
    const g = gateway();
    await expect(
      uploadAgentAttachments({
        sessionId: 's-1',
        attachments: [
          {
            id: 'a',
            name: 'IMG_0001.HEIC',
            kind: 'image',
            file: picked('IMG_0001.HEIC', HEIC_BYTES),
          },
        ],
        gateway: g,
        baseUrl: 'https://api.crystal.design',
        getAuthorization,
        upload: vi.fn(),
      }),
    ).rejects.toMatchObject({
      code: 'unsupported',
      attachmentName: 'IMG_0001.HEIC',
    });
    expect(g.calls).toEqual([]);
  });

  it('derives supported media types from declaration or extension', () => {
    expect(attachmentMediaType('photo.JPG')).toBe('image/jpeg');
    expect(attachmentMediaType('logo.svg')).toBe('image/svg+xml');
    expect(attachmentMediaType('slides.pdf')).toBeNull();
    expect(attachmentMediaType('animation.gif')).toBeNull();
    expect(attachmentMediaType('notes', 'text/plain')).toBe('text/plain');
    expect(attachmentMediaType('notes', 'application/octet-stream')).toBeNull();
  });
});

it.each(['toFile', 'bytes', 'prepare', 'put', 'complete'] as const)(
  'stops an attachment retired during %s before the next async stage',
  async (stage) => {
    const controller = new AbortController();
    const g = gateway();
    const upload = vi.fn(async () => {
      if (stage === 'put') controller.abort();
    });
    const file = new File(['hello'], 'brief.txt', { type: 'text/plain' });
    const read = file.arrayBuffer.bind(file);
    vi.spyOn(file, 'arrayBuffer').mockImplementation(async () => {
      const bytes = await read();
      if (stage === 'bytes') controller.abort();
      return bytes;
    });
    const prepare = vi
      .mocked(g.prepareAttachmentUpload)
      .getMockImplementation()!;
    vi.mocked(g.prepareAttachmentUpload).mockImplementation(async (input) => {
      const grant = await prepare(input);
      if (stage === 'prepare') controller.abort();
      return grant;
    });
    const complete = vi
      .mocked(g.completeAttachmentUpload)
      .getMockImplementation()!;
    vi.mocked(g.completeAttachmentUpload).mockImplementation(async (input) => {
      const result = await complete(input);
      if (stage === 'complete') controller.abort();
      return result;
    });
    const fileRef = {
      name: 'brief.txt',
      toFile: async () => {
        if (stage === 'toFile') controller.abort();
        return file;
      },
    };
    await expect(
      uploadAgentAttachments({
        sessionId: 's-1',
        attachments: [
          { id: 'a', name: file.name, kind: 'file', file: fileRef },
        ],
        gateway: g,
        baseUrl: 'https://api.crystal.design',
        getAuthorization,
        upload,
        signal: controller.signal,
      }),
    ).rejects.toThrow();
    if (stage === 'toFile' || stage === 'bytes')
      expect(g.prepareAttachmentUpload).not.toHaveBeenCalled();
    if (stage === 'toFile' || stage === 'bytes' || stage === 'prepare')
      expect(upload).not.toHaveBeenCalled();
    if (stage !== 'complete')
      expect(g.completeAttachmentUpload).not.toHaveBeenCalled();
  },
);

it('rejects folder uploads before reading bytes or requesting a ticket', async () => {
  const g = gateway();
  const toFile = vi.fn(async () => new File(['not a folder'], 'brief.txt'));
  await expect(
    uploadAgentAttachments({
      sessionId: 's-1',
      attachments: [
        {
          id: 'folder',
          name: 'brief.txt',
          kind: 'folder',
          file: { name: 'brief.txt', toFile },
        },
      ],
      gateway: g,
      baseUrl: 'https://api.crystal.design',
      getAuthorization,
    }),
  ).rejects.toMatchObject({ code: 'unsupported' });
  expect(toFile).not.toHaveBeenCalled();
  expect(g.calls).toEqual([]);
});
