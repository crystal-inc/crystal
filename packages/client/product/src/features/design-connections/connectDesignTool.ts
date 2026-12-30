/**
 * Connects the signed-in account to a design tool. The user agrees in their browser; the page the
 * tool returns to hands this app a one-time code, which only the verifier kept here can finish
 * with. The web app hears it from that page (same origin), the Mac app through its deep link.
 */
import {
  DESIGN_CONNECTION_CHANNEL,
  DesignConnectionMessageSchema,
  type DesignTool,
} from '@repo/api-contracts';
import { createPkcePair } from '@/features/auth/pkce';
import type { SessionCarrier } from '@/platform';
import type { ApiClient } from '@/shared/api/client';

/** As long as the server keeps an attempt. */
const ATTEMPT_MS = 10 * 60_000;

export type ConnectOutcome = 'connected' | 'given-up' | 'blocked';

export async function connectDesignTool(
  tool: DesignTool,
  {
    api,
    carrier,
    signal,
    open = () => window.open('', '_blank', 'popup,width=520,height=720'),
  }: {
    api: Pick<ApiClient['designConnections'], 'start' | 'finish'>;
    carrier: SessionCarrier;
    signal: AbortSignal;
    open?: () => Pick<Window, 'location' | 'close'> | null;
  },
): Promise<ConnectOutcome> {
  // A browser opens a window only for the click itself, so it opens before anything is asked.
  const popup = carrier.kind === 'cookie' ? open() : null;
  if (carrier.kind === 'cookie' && !popup) return 'blocked';
  const attempt = AbortSignal.any([signal, AbortSignal.timeout(ATTEMPT_MS)]);
  try {
    const { verifier, challenge } = await createPkcePair();
    const { url } = await api.start(
      {
        tool,
        client: carrier.kind === 'cookie' ? 'web' : 'native',
        codeChallenge: challenge,
      },
      { signal: attempt },
    );
    const code =
      carrier.kind === 'bearer'
        ? ((await carrier.openProviderSignIn(url, attempt))?.code ?? null)
        : await codeFromPage(url, popup!, attempt);
    if (code === null) return 'given-up';
    await api.finish({ code, codeVerifier: verifier }, { signal: attempt });
    return 'connected';
  } catch (error) {
    if (attempt.aborted) return 'given-up';
    throw error;
  } finally {
    popup?.close();
  }
}

/** The code for this attempt; another tab's own attempt is not ours to spend. */
function codeFromPage(
  url: string,
  popup: Pick<Window, 'location'>,
  signal: AbortSignal,
): Promise<string | null> {
  const attempt = new URL(url).searchParams.get('attempt');
  const channel = new BroadcastChannel(DESIGN_CONNECTION_CHANNEL);
  return new Promise<string | null>((resolve) => {
    channel.onmessage = ({ data }: MessageEvent<unknown>) => {
      const message = DesignConnectionMessageSchema.safeParse(data);
      if (message.success && message.data.attempt === attempt)
        resolve(message.data.code);
    };
    signal.addEventListener('abort', () => resolve(null), { once: true });
    if (signal.aborted) resolve(null);
    else popup.location.href = url;
  }).finally(() => channel.close());
}
