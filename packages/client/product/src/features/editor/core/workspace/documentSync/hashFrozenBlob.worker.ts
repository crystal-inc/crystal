import { sha256Async } from '@repo/shared';

// This worker owns the large WebCrypto input copy and hashing allocation.
addEventListener('message', (event: MessageEvent<Blob>) => {
  void (async () => {
    try {
      postMessage(await sha256Async(await event.data.arrayBuffer()));
    } catch {
      postMessage(null);
    }
  })();
});
