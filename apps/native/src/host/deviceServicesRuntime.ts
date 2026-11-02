/** One native integration owner shared by admitted product views; starts only after admission. */
export function createDeviceServicesRuntime(ports: {
  start(): Promise<void>;
  stop(): Promise<void>;
}) {
  type Owner = { opening: Promise<void>; borrowers: number };
  let active: Owner | undefined;
  let retiring = Promise.resolve();
  return {
    async acquire(signal: AbortSignal): Promise<() => Promise<void>> {
      signal.throwIfAborted();
      if (!active) {
        const owner: Owner = { opening: Promise.resolve(), borrowers: 0 };
        owner.opening = retiring.then(() => {
          if (owner.borrowers === 0)
            throw new DOMException('Aborted', 'AbortError');
          return ports.start();
        });
        active = owner;
      }
      const owner = active;
      owner.borrowers++;
      let released = false;
      const release = async () => {
        if (released) return;
        released = true;
        signal.removeEventListener('abort', abort);
        if (--owner.borrowers === 0) {
          if (active === owner) active = undefined;
          retiring = owner.opening.then(() => ports.stop()).catch(() => {});
          await retiring;
        }
      };
      const abort = () => {
        void release();
      };
      signal.addEventListener('abort', abort, { once: true });
      try {
        await owner.opening;
        signal.throwIfAborted();
        return release;
      } catch (error) {
        await release();
        throw error;
      }
    },
  };
}
