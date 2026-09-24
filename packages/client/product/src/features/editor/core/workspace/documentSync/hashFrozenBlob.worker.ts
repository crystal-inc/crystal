// This worker owns the large WebCrypto input copy and hashing allocation.
addEventListener('message', (event: MessageEvent<Blob>) => {
  void (async () => {
    try {
      const digest = await crypto.subtle.digest(
        'SHA-256',
        await event.data.arrayBuffer(),
      );
      postMessage(
        Array.from(new Uint8Array(digest), (byte) =>
          byte.toString(16).padStart(2, '0'),
        ).join(''),
      );
    } catch {
      postMessage(null);
    }
  })();
});
