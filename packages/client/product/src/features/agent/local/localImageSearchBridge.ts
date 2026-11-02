import type {
  LocalAgentEditorRequest,
  LocalAgentImageSearchResult,
} from '@repo/api-contracts/local-ai/helper';
import type { ApiClient } from '@/shared/api/client';

/** Account-scoped network boundary: the helper can transmit only a stock-image query. */
export function createLocalImageSearchBridge(input: {
  api: Pick<ApiClient, 'imageSearch'>;
  assertActive(): void;
  hasLocalDocument(documentId: string): boolean;
  signal: AbortSignal;
}): (
  request: Extract<LocalAgentEditorRequest, { op: 'image-search' }>,
  signal: AbortSignal,
) => Promise<LocalAgentImageSearchResult> {
  return async (request, requestSignal) => {
    const signal = AbortSignal.any([input.signal, requestSignal]);
    const assertRegistered = () => {
      signal.throwIfAborted();
      input.assertActive();
      if (!input.hasLocalDocument(request.documentId))
        throw new Error('local document is no longer open');
    };
    assertRegistered();
    const result = await input.api.imageSearch.search(
      { query: request.query },
      { signal },
    );
    assertRegistered();
    return { op: 'image-search', images: result.images };
  };
}
