import { base64ToBytes } from '@repo/shared';

/** The bytes of a `data:` URL; throws when it is not a well-formed one. */
export function dataUrlBytes(dataUrl: string): Uint8Array {
  const comma = dataUrl.indexOf(',');
  if (!dataUrl.startsWith('data:') || comma < 0)
    throw new Error('not a data URL');
  const payload = dataUrl.slice(comma + 1);
  if (!/;base64$/i.test(dataUrl.slice(0, comma)))
    return new TextEncoder().encode(decodeURIComponent(payload));
  return base64ToBytes(payload);
}
