/** Fade overflowing content at either end without depending on its background. */
export function edgeFadeMask(
  direction: 'to right' | 'to bottom',
  leading: string,
  trailing: string,
): string {
  return `linear-gradient(${direction}, transparent, #000 ${leading}, #000 calc(100% - ${trailing}), transparent)`;
}
