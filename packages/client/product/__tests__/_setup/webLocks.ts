// jsdom does not implement the browser's Web Locks API. Model its shared named ownership at I/O.
const owners = new Map<string, Promise<unknown>>();
Object.defineProperty(navigator, 'locks', {
  configurable: true,
  value: {
    request<T>(
      name: string,
      optionsOrOperation: LockOptions | (() => Promise<T>),
      callback?: () => Promise<T>,
    ): Promise<T> {
      const operation =
        typeof optionsOrOperation === 'function'
          ? optionsOrOperation
          : callback;
      if (!operation) throw new TypeError('Web Locks callback is required.');
      const next = (owners.get(name) ?? Promise.resolve()).then(operation);
      const settled = next.catch(() => undefined);
      owners.set(name, settled);
      void settled.then(() => {
        if (owners.get(name) === settled) owners.delete(name);
      });
      return next;
    },
  },
});
