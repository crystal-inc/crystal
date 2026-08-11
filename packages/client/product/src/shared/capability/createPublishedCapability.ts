export interface PublishedCapability<T> {
  read(): T | null;
  publish(value: T): () => void;
  subscribe(listener: () => void): () => void;
}

export function createPublishedCapability<T>(
  _name: string,
): PublishedCapability<T> {
  let current: T | null = null;
  let currentToken = 0;
  const listeners = new Set<() => void>();

  function notify(): void {
    for (const listener of listeners) listener();
  }

  return {
    read() {
      return current;
    },
    publish(value) {
      const token = ++currentToken;
      if (!Object.is(current, value)) {
        current = value;
        notify();
      }

      let released = false;
      return () => {
        if (released) return;
        released = true;
        if (token !== currentToken) return;
        const hadValue = current !== null;
        current = null;
        if (hadValue) notify();
      };
    },
    subscribe(listener) {
      listeners.add(listener);
      let subscribed = true;
      return () => {
        if (!subscribed) return;
        subscribed = false;
        listeners.delete(listener);
      };
    },
  };
}
