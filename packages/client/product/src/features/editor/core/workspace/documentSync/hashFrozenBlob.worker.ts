import { hexDigest } from './hexDigest';

// This worker owns the large WebCrypto input copy and hashing allocation.
addEventListener('message', (event: MessageEvent<Blob>) => {
  void (async () => {
    try {
      const digest = await crypto.subtle.digest(
        'SHA-256',
        await event.data.arrayBuffer(),
      );
      postMessage(hexDigest(digest));
    } catch {
      postMessage(null);
    }
  })();
});
