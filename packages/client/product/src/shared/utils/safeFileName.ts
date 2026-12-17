const MAX_FILE_NAME_BYTES = 128;

/**
 * A file name every desktop file system accepts, built from a user-chosen name: control and
 * path characters become `-`, `..` cannot climb, trailing dots and spaces (dropped by Windows) and
 * reserved device names (`con`, `lpt1`, …) are avoided, and the whole name stays within 128 UTF-8
 * bytes. `fallback` names the file when nothing usable is left.
 */
export function safeFileName(
  name: string,
  extension: `.${string}`,
  fallback: string,
): string {
  let stem = Array.from(name, (char) => {
    const code = char.codePointAt(0)!;
    return code <= 0x1f ||
      (code >= 0x7f && code <= 0x9f) ||
      /[\\/:*?"<>|]/.test(char)
      ? '-'
      : char;
  })
    .join('')
    .replace(/\.{2,}/g, '-')
    .replace(/[. ]+$/g, '')
    .trim();
  if (!stem || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(stem))
    stem = fallback;
  const encoder = new TextEncoder();
  const maxStemBytes = MAX_FILE_NAME_BYTES - encoder.encode(extension).length;
  let boundedStem = '';
  for (const char of stem) {
    if (encoder.encode(boundedStem + char).length > maxStemBytes) break;
    boundedStem += char;
  }
  return `${boundedStem.replace(/[. ]+$/g, '') || fallback}${extension}`;
}
