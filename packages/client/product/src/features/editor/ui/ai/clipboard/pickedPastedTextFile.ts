import { hasAtMostCodePoints } from '@repo/api-contracts';
import type { PickedFile } from '@/platform';

const MAX_INLINE_PASTE_CHARACTERS = 10_000;

export function pickedPastedTextFile(
  text: string | undefined,
): PickedFile | null {
  if (
    text === undefined ||
    hasAtMostCodePoints(text, MAX_INLINE_PASTE_CHARACTERS)
  )
    return null;

  const file = new File([text], 'Pasted text.txt', { type: 'text/plain' });
  return {
    name: file.name,
    size: file.size,
    mediaType: file.type,
    toFile: async () => file,
  };
}
