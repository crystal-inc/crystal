/** Untrusted OS links may only open the existing authenticated invitation screen. */
export function invitationTarget(link: string, scheme: string): string | null {
  if (!link.startsWith(`${scheme}://invitations#`) || [...link].some((character) => character.charCodeAt(0) <= 32 || character.charCodeAt(0) === 127)) return null;
  let url: URL;
  try {
    // URLSearchParams silently repairs invalid percent escapes; refuse them instead.
    decodeURIComponent(link);
    url = new URL(link);
  } catch {
    return null;
  }
  if (
    url.protocol !== `${scheme}:` || url.hostname !== 'invitations' ||
    url.username !== '' || url.password !== '' || url.port !== '' ||
    url.pathname !== '' || link.includes('?')
  ) return null;
  const fields = [...new URLSearchParams(url.hash.slice(1))];
  if (fields.length !== 1 || fields[0]?.[0] !== 'token') return null;
  const token = fields[0][1];
  if (!token || token.length > 256) return null;
  return `/invitations#${new URLSearchParams({ token })}`;
}

export interface NativeInvitationPorts {
  readonly scheme: string;
  getCurrent(): Promise<string[] | null>;
  onOpenUrl(listener: (urls: string[]) => void): Promise<() => void>;
  /** Replace the product address and publish an external navigation notification. */
  deliver(target: string): void;
}

/** Owns both OS delivery channels; disposal also covers in-flight registration/bootstrap. */
export function receiveNativeInvitations(ports: NativeInvitationPorts): {
  ready: Promise<void>;
  dispose(): void;
} {
  let disposed = false;
  let stop: (() => void) | undefined;
  let warmDelivered = false;
  const latestTarget = (urls: string[]) => {
    let latest: string | null = null;
    for (const link of urls) {
      const target = invitationTarget(link, ports.scheme);
      if (target !== null) latest = target;
    }
    return latest;
  };
  const ready = (async () => {
    try {
      const unsubscribe = await ports.onOpenUrl((urls) => {
        if (disposed) return;
        const target = latestTarget(urls);
        if (target === null) return;
        warmDelivered = true;
        ports.deliver(target);
      });
      if (disposed) { unsubscribe(); return; }
      stop = unsubscribe;
      const current = await ports.getCurrent();
      if (disposed || warmDelivered || current === null) return;
      const target = latestTarget(current);
      if (target !== null) ports.deliver(target);
    } catch {
      // The OS plugin may be unavailable in a browser preview. Never log raw links/errors.
    }
  })();
  return {
    ready,
    dispose() {
      if (disposed) return;
      disposed = true;
      stop?.();
      stop = undefined;
    },
  };
}
