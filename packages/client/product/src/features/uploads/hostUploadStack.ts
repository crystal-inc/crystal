import type { HttpStack } from 'tus-js-client';
import { resolveHostProductFetch } from '@/features/auth/sessionCarrier';

/**
 * Only a host with a dedicated bearer transport needs to replace tus's XHR.
 * Keep resume, retries and credential rotation in the existing upload flow.
 */
export function hostUploadStack(ticket: string): HttpStack | undefined {
  const fetchProduct = resolveHostProductFetch();
  if (!fetchProduct) return undefined;
  return {
    getName: () => 'HostFetch',
    createRequest(method, url) {
      const headers = new Headers();
      const controller = new AbortController();
      return {
        getMethod: () => method,
        getURL: () => url,
        getHeader: (name) => headers.get(name) ?? undefined,
        setHeader: (name, value) => headers.set(name, value),
        getUnderlyingObject: () => controller,
        // Fetch has no upload progress events. tus still reports each
        // acknowledged chunk using the server's Upload-Offset.
        setProgressHandler: () => undefined,
        async abort() {
          controller.abort();
        },
        async send(body: Blob | null = null) {
          // A Location response must not move this credential to another
          // origin or even a different upload on the same origin.
          if (url !== ticket) throw new Error('Upload ticket URL changed');
          const response = await fetchProduct(url, {
            method,
            headers,
            body,
            credentials: 'omit',
            redirect: 'error',
            signal: controller.signal,
          });
          const text = await response.text();
          return {
            getStatus: () => response.status,
            getHeader: (name) => response.headers.get(name) ?? undefined,
            getBody: () => text,
            getUnderlyingObject: () => response,
          };
        },
      };
    },
  };
}
