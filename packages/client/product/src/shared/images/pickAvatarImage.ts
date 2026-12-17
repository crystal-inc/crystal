import { AVATAR_IMAGE_POLICY } from '@repo/api-contracts';
import type { FileHost } from '@/platform/ClientHost';

export class AvatarImageSelectionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AvatarImageSelectionError';
  }
}

export async function pickAvatarImage(
  files: FileHost,
  signal: AbortSignal,
): Promise<File | null> {
  signal.throwIfAborted();
  const picked = await files.pickFiles({
    selection: 'single',
    filters: [
      {
        label: 'Photos',
        extensions: ['jpg', 'jpeg', 'png', 'webp'],
        mediaTypes: ['image/jpeg', 'image/png', 'image/webp'],
      },
    ],
  });
  signal.throwIfAborted();
  if (picked.status === 'cancelled') return null;
  if (picked.status === 'failed')
    throw new AvatarImageSelectionError(
      'Could not open this photo. Please try again.',
    );
  const candidate = picked.files[0];
  if (
    candidate.size !== undefined &&
    candidate.size > AVATAR_IMAGE_POLICY.maxSourceBytes
  )
    throw new AvatarImageSelectionError('Choose a photo smaller than 10 MB.');
  const file = await candidate.toFile();
  signal.throwIfAborted();
  if (file.size === 0 || file.size > AVATAR_IMAGE_POLICY.maxSourceBytes)
    throw new AvatarImageSelectionError('Choose a photo smaller than 10 MB.');
  if (
    !['image/jpeg', 'image/png', 'image/webp'].includes(file.type) &&
    (file.type !== '' || !/\.(jpe?g|png|webp)$/i.test(file.name))
  )
    throw new AvatarImageSelectionError('Choose a JPEG, PNG or WebP photo.');
  return file;
}
