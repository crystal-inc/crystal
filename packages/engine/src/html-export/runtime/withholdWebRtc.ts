/**
 * WebRTC constructors behavior code must not reach. The document CSP
 * (`default-src 'none'`) refuses fetch, XHR, WebSocket and EventSource, but no
 * CSP directive browsers ship governs a peer connection, so a STUN/TURN
 * request is closed here instead, before any entry runs.
 */
const WEBRTC_GLOBALS = [
  'RTCPeerConnection',
  'webkitRTCPeerConnection',
  'mozRTCPeerConnection',
  'RTCDataChannel',
] as const;

/**
 * Removes the WebRTC constructors from `win` and returns the restorer. A
 * global the browser does not define is left alone; one that cannot be
 * deleted (a non-configurable slot) is overwritten with `undefined` where it
 * is writable. Covers the page's own window only: a same-origin child frame
 * an entry creates carries its own globals.
 */
export function withholdWebRtc(win: Window): () => void {
  const slots = win as unknown as Record<string, unknown>;
  const restore: (() => void)[] = [];
  for (const name of WEBRTC_GLOBALS) {
    if (!(name in win)) continue;
    const descriptor = Object.getOwnPropertyDescriptor(win, name);
    try {
      if (!delete slots[name] || name in win) slots[name] = undefined;
    } catch {
      continue;
    }
    restore.push(
      descriptor
        ? () => Object.defineProperty(win, name, descriptor)
        : () => delete slots[name],
    );
  }
  return () => {
    for (const undo of restore) {
      try {
        undo();
      } catch {
        // A slot the page redefined as non-configurable stays as the page left it.
      }
    }
  };
}
