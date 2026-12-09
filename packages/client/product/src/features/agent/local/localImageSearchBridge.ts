import type {
  LocalAgentEditorRequest,
  LocalAgentImageSearchResult,
} from '@repo/api-contracts/local-ai/helper';
import type { ApiClient } from '@/shared/api/client';
import { orpcErrorCode } from '@/shared/api/orpcError';
import { LocalAgentEditorRequestError } from '@/platform/localAgentEditorRequestError';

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
    const result = await input.api.imageSearch
      .search({ query: request.query }, { signal })
      .catch((error: unknown) => {
        signal.throwIfAborted();
        const code = orpcErrorCode(error);
        if (
          code === 'IMAGE_SEARCH_UNAVAILABLE' ||
          code === 'UNAUTHORIZED' ||
          code === 'FORBIDDEN'
        )
          throw new LocalAgentEditorRequestError(
            'image-search-unavailable',
            'Photo search is unavailable; check the provider configuration or access.',
          );
        if (code === 'IMAGE_SEARCH_RATE_LIMITED')
          throw new LocalAgentEditorRequestError(
            'image-search-rate-limited',
            'The photo-search request limit was reached.',
          );
        throw new LocalAgentEditorRequestError(
          'image-search-failed',
          'Photo search could not complete.',
        );
      });
    assertRegistered();
    return { op: 'image-search', images: result.images };
  };
}
