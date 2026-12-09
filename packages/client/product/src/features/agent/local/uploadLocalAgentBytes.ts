import { AGENT_ATTACHMENT_MAX_BYTES } from '@repo/api-contracts';
import type { LocalAgentHost } from '@/platform';
import {
  StagedUploadError,
  type uploadStagedBytes,
} from '@/features/uploads/uploadStagedBytes';

const UPLOAD_PATH =
  /^\/rpc\/local-agent\/uploads\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Verified local grants travel through the captured helper, without network authorization. */
export function createLocalAgentUpload(
  host: Pick<LocalAgentHost, 'fetch'>,
): typeof uploadStagedBytes {
  return async (input) => {
    input.signal?.throwIfAborted();
    const url = new URL(input.url);
    if (
      url.origin !== 'http://local-agent' ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      !UPLOAD_PATH.test(url.pathname)
    )
      throw new StagedUploadError(null);
    if (
      input.bytes.byteLength === 0 ||
      input.bytes.byteLength > AGENT_ATTACHMENT_MAX_BYTES ||
      input.bytes.byteLength > input.maxBodyBytes
    )
      throw new StagedUploadError(413);
    const response = await host.fetch(
      new Request(url, {
        method: 'PUT',
        body: input.bytes.slice().buffer,
        ...(input.signal ? { signal: input.signal } : {}),
      }),
    );
    input.signal?.throwIfAborted();
    if (response.status !== 204) throw new StagedUploadError(response.status);
  };
}
