/** `<|` opens every Inception control marker; user text must never be able to spell one. */
const ESCAPED = '\\u003c|';

export function escapeMarkers(text: string): string {
  return text.replaceAll('<|', ESCAPED);
}

export function unescapeMarkers(text: string): string {
  return text.replaceAll(ESCAPED, '<|');
}
