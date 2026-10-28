type AuthFetch = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>;

export class RefreshTemporarilyUnavailableError extends Error {
  constructor() {
    super('AUTH_REFRESH_TEMPORARILY_UNAVAILABLE');
  }
}

export interface AuthRequests {
  fetch(url: string, init: RequestInit): Promise<Response>;
  json(response: Response): Promise<unknown>;
  cancel(): void;
}

function abortable<T>(
  signal: AbortSignal,
  operation: () => Promise<T>,
): Promise<T> {
  let removeListener = () => {};
  const result = new Promise<T>((resolve, reject) => {
    const aborted = () => reject(new RefreshTemporarilyUnavailableError());
    signal.addEventListener('abort', aborted, { once: true });
    removeListener = () => signal.removeEventListener('abort', aborted);
    if (signal.aborted) {
      aborted();
      return;
    }
    try {
      Promise.resolve(operation()).then(resolve, reject);
    } catch (error) {
      reject(error);
    }
  });
  return result.finally(() => removeListener());
}

/** Owns each request through its successful JSON body, including cancellation between phases. */
export function createAuthRequests(fetchRequest: AuthFetch): AuthRequests {
  // Canonical in-flight ownership, not cached response data. cancel() retires
  // every active operation; settled requests leave immediately.
  const active = new Set<AbortController>();
  const responses = new WeakMap<Response, AbortController>();
  const release = (controller: AbortController, response?: Response) => {
    active.delete(controller);
    if (response) responses.delete(response);
  };
  return {
    async fetch(url, init) {
      const controller = new AbortController();
      active.add(controller);
      try {
        const response = await abortable(controller.signal, () =>
          fetchRequest(url, { ...init, signal: controller.signal }),
        );
        if (
          controller.signal.aborted ||
          (response.status >= 500 && response.status < 600) ||
          response.status === 408 ||
          response.status === 429
        )
          throw new RefreshTemporarilyUnavailableError();
        if (response.ok && response.status !== 204) {
          responses.set(response, controller);
          // Keep cancelled responses weakly associated until json() or GC so a
          // cancellation between headers and body cannot start the retired body.
        } else {
          release(controller);
        }
        return response;
      } catch {
        release(controller);
        throw new RefreshTemporarilyUnavailableError();
      }
    },
    async json(response) {
      const controller = responses.get(response);
      if (!controller) throw new RefreshTemporarilyUnavailableError();
      // A body has one consumer; a second read must not retire the first one.
      responses.delete(response);
      try {
        return await abortable(controller.signal, () => response.json());
      } catch (error) {
        if (error instanceof SyntaxError)
          throw new Error('AUTH_SESSION_PAYLOAD_INVALID');
        throw new RefreshTemporarilyUnavailableError();
      } finally {
        release(controller, response);
      }
    },
    cancel() {
      for (const controller of active) controller.abort();
      active.clear();
    },
  };
}
