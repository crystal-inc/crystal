import { AVATAR_IMAGE_POLICY } from '@repo/api-contracts';

/**
 * The bytes of a server-published avatar: a WebP within the avatar output limit, or an error.
 * The Blob is the cached value; each mounted image makes its own object URL from it
 * (`useImageSource`), so no viewer revokes a URL another one still shows.
 */
export async function readAvatarImage(
  response: Response,
  guard: () => void,
): Promise<Blob> {
  guard();
  if (
    !response.ok ||
    response.headers.get('content-type')?.split(';')[0] !== 'image/webp'
  )
    throw new Error('Could not load the photo');
  const blob = await response.blob();
  guard();
  if (blob.size === 0 || blob.size > AVATAR_IMAGE_POLICY.maxOutputBytes)
    throw new Error('Invalid photo');
  return blob;
}
