import { createTestWebLocks } from '@repo/workspace/testing';

// jsdom has no Web Locks. Reuse the workspace's shared/exclusive lease model
// and admit both browser overloads (auth uses two arguments, persistence three).
const locks = createTestWebLocks();
type Operation<T> = (
  lock: { name: string; mode: 'shared' | 'exclusive' } | null,
) => T | PromiseLike<T>;
Object.defineProperty(navigator, 'locks', {
  configurable: true,
  value: {
    request<T>(
      name: string,
      optionsOrOperation:
        | { mode?: 'shared' | 'exclusive'; ifAvailable?: boolean }
        | Operation<T>,
      operation?: Operation<T>,
    ): Promise<T> {
      if (typeof optionsOrOperation === 'function')
        return locks.request(name, {}, optionsOrOperation);
      if (!operation)
        return Promise.reject(new TypeError('Missing Web Locks callback'));
      return locks.request(name, optionsOrOperation, operation);
    },
  },
});
