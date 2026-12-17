import { env } from '@/env';
import { readAvatarImage } from '@/shared/images/readAvatarImage';
import { createAuthorizedFetch } from '@/features/auth/authorizedFetch';
import type { BrowserAuthSession } from '@/features/auth/authSession';

export async function fetchAvatarImage({
  session,
  owner,
  assetId,
  signal,
}: {
  session: BrowserAuthSession;
  owner: string | null;
  assetId: string;
  signal: AbortSignal;
}): Promise<Blob> {
  const guard = () => {
    signal.throwIfAborted();
    const current = session.getSnapshot();
    if (
      current.status !== 'authenticated' ||
      current.principal.userId !== owner
    )
      throw new DOMException('Account changed', 'AbortError');
  };
  const authorizedFetch = createAuthorizedFetch(session, { beforeSend: guard });
  const response = await authorizedFetch(
    `${env.VITE_API_URL}/rpc/profile/avatar/image/${encodeURIComponent(assetId)}`,
    { signal },
  );
  return readAvatarImage(response, guard);
}
