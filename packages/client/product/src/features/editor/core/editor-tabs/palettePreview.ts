/** Keep a preview within three rows, including its expansion control. */
export function palettePreview<T>(items: readonly T[], expanded: boolean) {
  const visible = !expanded && items.length > 3 ? items.slice(0, 2) : items;
  return { items: visible, remaining: items.length - visible.length };
}
