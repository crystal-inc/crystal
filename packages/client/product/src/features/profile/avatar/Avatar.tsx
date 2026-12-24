import { useState } from 'react';
import type { Profile } from '@repo/api-contracts';
import { useImageSource } from '@/shared/images/useImageSource';
import { useAvatarImage } from './queries/useAvatarImage';
import { avatarColor } from './avatarColor';

function Image({ url, fallback }: { url: string; fallback: string }) {
  const [failed, setFailed] = useState(false);
  return failed ? (
    <>{fallback}</>
  ) : (
    <img
      src={url}
      alt=''
      className='size-full rounded-full object-cover'
      onError={() => setFailed(true)}
    />
  );
}
function BlobImage({ blob, fallback }: { blob: Blob; fallback: string }) {
  const url = useImageSource(blob);
  return url ? (
    <Image key={url} url={url} fallback={fallback} />
  ) : (
    <>{fallback}</>
  );
}
function ManagedImage({
  assetId,
  fallback,
}: {
  assetId: string;
  fallback: string;
}) {
  const query = useAvatarImage(assetId);
  return query.data ? (
    <BlobImage
      key={`${assetId}:${query.dataUpdatedAt}`}
      blob={query.data}
      fallback={fallback}
    />
  ) : (
    <>{fallback}</>
  );
}
export function Avatar({
  profile,
  size,
  className = '',
  quiet = false,
  alt = 'Profile picture',
}: {
  profile: Pick<
    Profile,
    'displayName' | 'email' | 'avatarUrl' | 'managedAvatarId'
  >;
  size: number;
  className?: string;
  /** Initials in the grey of the text beside them, not the account's own colour. */
  quiet?: boolean;
  alt?: string;
}) {
  const fallback = (profile.displayName || profile.email).slice(0, 2);
  return (
    <span
      role='img'
      aria-label={alt}
      style={{
        width: size,
        height: size,
        backgroundColor: quiet
          ? 'var(--app-menu-selected-bg)'
          : avatarColor(profile.email),
        // Below the label size's comfortable circle, the initials shrink with it.
        fontSize: size < 26 ? Math.round(size * 0.45) : undefined,
      }}
      className={`flex shrink-0 select-none items-center justify-center overflow-hidden rounded-full text-label font-medium uppercase ${quiet ? 'text-[var(--editor-list-text)]' : 'text-[var(--avatar-foreground)]'} ${className}`}
    >
      {profile.managedAvatarId ? (
        <ManagedImage
          key={profile.managedAvatarId}
          assetId={profile.managedAvatarId}
          fallback={fallback}
        />
      ) : profile.avatarUrl ? (
        <Image
          key={profile.avatarUrl}
          url={profile.avatarUrl}
          fallback={fallback}
        />
      ) : (
        fallback
      )}
    </span>
  );
}
