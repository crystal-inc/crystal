import { useQuery } from '@tanstack/react-query';
import { MAX_DOCUMENT_PREVIEW_BYTES } from './filePreviewKind';

/** Preview data lives only while opened; native grants and browser Files use the same URL seam. */
export function usePreviewBytes(src: string) {
  return useQuery({
    queryKey: ['file-preview-bytes', src],
    queryFn: async ({ signal }) => {
      const response = await fetch(src, { signal });
      if (!response.ok) throw new Error('File unavailable');
      const size = Number(response.headers.get('Content-Length'));
      if (size > MAX_DOCUMENT_PREVIEW_BYTES) throw new Error('File too large');
      const bytes = await response.arrayBuffer();
      if (bytes.byteLength > MAX_DOCUMENT_PREVIEW_BYTES)
        throw new Error('File too large');
      return bytes;
    },
    retry: false,
    gcTime: 0,
    staleTime: 0,
  });
}
