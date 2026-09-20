import { describe, expect, it, vi } from 'vitest';
import {
  EvidenceUploadError,
  createEvidenceUploader,
} from '../../../src/features/design-agent/transport/evidenceUpload';
import type { DesignRunGatewayV2 } from '../../../src/features/design-agent/transport/designRunGateway';

const digest = (hex: string): string => `sha256:${hex.repeat(64)}`;

describe('request evidence uploader', () => {
  it('prepares, uploads with exact required headers, then completes', async () => {
    const evidenceRef = { evidenceId: 'evidence-1' } as never;
    const gateway = {
      prepareEvidenceUpload: vi.fn(async () => ({
        schemaVersion: 1,
        requestId: 'request-1',
        workspaceId: 'workspace-1',
        claimedSha256: digest('a'),
        mediaType: 'image/png',
        byteLength: 3,
        displayName: 'ref.png',
        intendedUse: { kind: 'DIRECTION' },
        grantId: 'grant-1',
        uploadUrl: 'https://upload.invalid/grant-1',
        method: 'PUT',
        requiredHeaders: [{ name: 'x-bound', value: 'yes' }],
        expiresAt: '2026-08-31T21:00:00.000Z',
      })),
      completeEvidenceUpload: vi.fn(async () => evidenceRef),
    } as unknown as DesignRunGatewayV2;
    const put = vi.fn(async () => ({ ok: true, status: 200 }));
    const uploader = createEvidenceUploader({
      gateway,
      digest: vi.fn(async () => digest('a')),
      put,
    });
    const signal = new AbortController().signal;
    const bytes = new Uint8Array([1, 2, 3]);

    await expect(
      uploader.upload(
        {
          requestId: 'request-1',
          workspaceId: 'workspace-1',
          documentId: 'document-1',
          bytes,
          mediaType: 'image/png',
          displayName: 'ref.png',
          intendedUse: { kind: 'DIRECTION' },
        },
        signal,
      ),
    ).resolves.toBe(evidenceRef);
    expect(put).toHaveBeenCalledWith('https://upload.invalid/grant-1', {
      method: 'PUT',
      headers: { 'x-bound': 'yes' },
      body: bytes,
      signal,
    });
    expect(gateway.completeEvidenceUpload).toHaveBeenCalledWith(
      {
        schemaVersion: 1,
        grantId: 'grant-1',
        requestId: 'request-1',
        workspaceId: 'workspace-1',
        documentId: 'document-1',
      },
      signal,
    );
  });

  it('does not complete a failed direct upload', async () => {
    const gateway = {
      prepareEvidenceUpload: vi.fn(async () => ({
        grantId: 'grant-1',
        uploadUrl: 'https://upload.invalid/grant-1',
        method: 'PUT',
        requiredHeaders: [],
      })),
      completeEvidenceUpload: vi.fn(),
    } as unknown as DesignRunGatewayV2;
    const uploader = createEvidenceUploader({
      gateway,
      digest: vi.fn(async () => digest('a')),
      put: vi.fn(async () => ({ ok: false, status: 503 })),
    });

    const upload = uploader.upload(
      {
        requestId: 'request-1',
        workspaceId: 'workspace-1',
        documentId: 'document-1',
        bytes: new Uint8Array([1]),
        mediaType: 'image/png',
        displayName: 'ref.png',
        intendedUse: { kind: 'DIRECTION' },
      },
      new AbortController().signal,
    );
    await expect(upload).rejects.toBeInstanceOf(EvidenceUploadError);
    await expect(upload).rejects.toMatchObject({
      code: 'EVIDENCE_PUT_FAILED',
      status: 503,
    });
    expect(gateway.completeEvidenceUpload).not.toHaveBeenCalled();
  });

  it('deduplicates an in-flight identical file within one request', async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const evidenceRef = { evidenceId: 'evidence-1' } as never;
    const gateway = {
      prepareEvidenceUpload: vi.fn(async () => ({
        grantId: 'grant-1',
        uploadUrl: 'https://upload.invalid/grant-1',
        method: 'PUT',
        requiredHeaders: [],
      })),
      completeEvidenceUpload: vi.fn(async () => evidenceRef),
    } as unknown as DesignRunGatewayV2;
    const uploader = createEvidenceUploader({
      gateway,
      digest: vi.fn(async () => digest('a')),
      put: vi.fn(async () => {
        await held;
        return { ok: true, status: 200 };
      }),
    });
    const input = {
      requestId: 'request-1',
      workspaceId: 'workspace-1',
      documentId: 'document-1',
      bytes: new Uint8Array([1]),
      mediaType: 'image/png',
      displayName: 'ref.png',
      intendedUse: { kind: 'DIRECTION' as const },
    };
    const signal = new AbortController().signal;

    const first = uploader.upload(input, signal);
    const duplicate = uploader.upload(input, signal);
    release();

    await expect(Promise.all([first, duplicate])).resolves.toEqual([
      evidenceRef,
      evidenceRef,
    ]);
    expect(gateway.prepareEvidenceUpload).toHaveBeenCalledOnce();
    expect(gateway.completeEvidenceUpload).toHaveBeenCalledOnce();
  });
});
