import { useQuery } from '@tanstack/react-query';
import type { PreviewRuntime } from '@/platform/ClientHost';
import { preparePreviewRuntime } from '../renderers/office/preparePreviewRuntime';

/**
 * A viewer's parser, prepared once per runtime URL before its first preview renders.
 * A failure is not kept: the next preview that mounts tries again.
 */
export function usePreviewRuntime(
  runtime: PreviewRuntime,
  configure: (source: WebAssembly.Module) => void,
) {
  return useQuery({
    queryKey: ['file-preview-runtime', runtime.url],
    queryFn: () => preparePreviewRuntime(runtime, configure).then(() => true),
    staleTime: Infinity,
    retry: false,
  });
}
