/**
 * The avatar palette, as theme tokens (`--avatar-color-1` … in the product
 * stylesheet). A person keeps one colour everywhere their avatar appears.
 */
const AVATAR_COLOR_COUNT = 8;

/**
 * The fallback avatar colour for a person, chosen from the palette by a stable
 * hash of a key that identifies them (their email). The same key always gets
 * the same colour, in every session and on every device.
 */
export function avatarColor(key: string): string {
  let hash = 0;
  for (const char of key.trim().toLowerCase()) {
    hash = (hash * 31 + char.codePointAt(0)!) >>> 0;
  }
  return `var(--avatar-color-${(hash % AVATAR_COLOR_COUNT) + 1})`;
}
