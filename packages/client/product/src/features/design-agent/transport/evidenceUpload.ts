import type {
  EvidenceIntendedUseV1,
  RequestEvidenceRefV1,
} from '@repo/api-contracts';
import type { DesignRunGatewayV2 } from './designRunGateway';

export type EvidenceUploadBytesInputV1 = Readonly<{
  requestId: string;
  workspaceId: string;
  /**
   * The document the upload belongs to. Membership authority is keyed by
   * document, so the server resolves tenant and workspace from this rather than
   * trusting the claimed workspace on its own.
   */
  documentId: string;
  bytes: Uint8Array;
  mediaType: string;
  displayName: string;
  intendedUse: EvidenceIntendedUseV1;
}>;

export class EvidenceUploadError extends Error {
  readonly code: 'EVIDENCE_PUT_FAILED' | 'EVIDENCE_HEADER_CONFLICT';
  readonly status: number | null;

  constructor(
    code: 'EVIDENCE_PUT_FAILED' | 'EVIDENCE_HEADER_CONFLICT',
    status: number | null,
  ) {
    super(code);
    this.name = 'EvidenceUploadError';
    this.code = code;
    this.status = status;
  }
}

export type EvidenceUploadPut = (
  url: string,
  init: Readonly<{
    method: 'PUT';
    headers: Readonly<Record<string, string>>;
    body: Uint8Array;
    signal: AbortSignal;
  }>,
) => Promise<Readonly<{ ok: boolean; status: number }>>;

export type EvidenceUploaderDeps = Readonly<{
  gateway: DesignRunGatewayV2;
  digest(bytes: Uint8Array): Promise<string>;
  put: EvidenceUploadPut;
}>;

async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest(
    'SHA-256',
    bytes.slice().buffer,
  );
  return `sha256:${Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('')}`;
}

async function putEvidence(
  url: string,
  init: Parameters<EvidenceUploadPut>[1],
): Promise<Readonly<{ ok: boolean; status: number }>> {
  const response = await fetch(url, {
    method: init.method,
    headers: init.headers,
    body: init.body.slice().buffer,
    signal: init.signal,
  });
  return Object.freeze({ ok: response.ok, status: response.status });
}

function requiredHeaders(
  entries: readonly Readonly<{ name: string; value: string }>[],
): Readonly<Record<string, string>> {
  const headers: Record<string, string> = {};
  for (const entry of entries) {
    const name = entry.name.toLowerCase();
    if (name in headers && headers[name] !== entry.value) {
      throw new EvidenceUploadError('EVIDENCE_HEADER_CONFLICT', null);
    }
    headers[name] = entry.value;
  }
  return Object.freeze(headers);
}

function deduplicationKey(
  input: EvidenceUploadBytesInputV1,
  contentHash: string,
): string {
  return JSON.stringify([
    input.requestId,
    input.workspaceId,
    contentHash,
    input.mediaType,
    input.displayName,
    input.intendedUse,
  ]);
}

export function createEvidenceUploader(deps: EvidenceUploaderDeps): Readonly<{
  upload(
    input: EvidenceUploadBytesInputV1,
    signal: AbortSignal,
  ): Promise<RequestEvidenceRefV1>;
}> {
  const inFlight = new Map<string, Promise<RequestEvidenceRefV1>>();

  return Object.freeze({
    async upload(input, signal) {
      signal.throwIfAborted();
      const contentHash = await deps.digest(input.bytes.slice());
      signal.throwIfAborted();
      const key = deduplicationKey(input, contentHash);
      const existing = inFlight.get(key);
      if (existing !== undefined) return existing;

      const operation = (async () => {
        const grant = await deps.gateway.prepareEvidenceUpload(
          {
            schemaVersion: 1,
            requestId: input.requestId,
            workspaceId: input.workspaceId,
            documentId: input.documentId,
            claimedSha256: contentHash,
            mediaType: input.mediaType,
            byteLength: input.bytes.byteLength,
            displayName: input.displayName,
            intendedUse: input.intendedUse,
          },
          signal,
        );
        const response = await deps.put(grant.uploadUrl, {
          method: 'PUT',
          headers: requiredHeaders(grant.requiredHeaders),
          body: input.bytes,
          signal,
        });
        if (!response.ok) {
          throw new EvidenceUploadError('EVIDENCE_PUT_FAILED', response.status);
        }
        return deps.gateway.completeEvidenceUpload(
          {
            schemaVersion: 1,
            grantId: grant.grantId,
            requestId: input.requestId,
            workspaceId: input.workspaceId,
            documentId: input.documentId,
          },
          signal,
        );
      })();
      inFlight.set(key, operation);
      operation.catch(() => inFlight.delete(key));
      return operation;
    },
  });
}

export function createDefaultEvidenceUploader(
  gateway: DesignRunGatewayV2,
): ReturnType<typeof createEvidenceUploader> {
  return createEvidenceUploader({ gateway, digest: sha256, put: putEvidence });
}
