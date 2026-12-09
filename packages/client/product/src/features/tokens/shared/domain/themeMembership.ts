/**
 * How one Token Theme includes each Set, and what a Theme or Theme group may be
 * called. A Theme persists a status PER SET; a Set it never mentions is off.
 */
import {
  validateName,
  type TokenSetStatus,
  type TokenTheme,
  type TokenThemeSetConfig,
} from '@repo/engine/tokens';

export function membershipOf(theme: TokenTheme, setId: string): TokenSetStatus {
  return (
    theme.sets.find((config) => config.setId === setId)?.status ?? 'disabled'
  );
}

/**
 * The Theme's whole Set list with one Set changed, in cascade order. Sets the
 * document no longer holds are dropped — the engine refuses a Theme naming one.
 */
export function withMembership(
  theme: TokenTheme,
  orderedSetIds: readonly string[],
  setId: string,
  status: TokenSetStatus,
): readonly TokenThemeSetConfig[] {
  return orderedSetIds.map((id) => ({
    setId: id,
    status: id === setId ? status : membershipOf(theme, id),
  }));
}

/** Why `name` cannot name a Theme / group beside `siblingNames`, or `null`. */
export function themeEntityNameError(
  name: string,
  siblingNames: readonly string[],
): string | null {
  const valid = validateName(name);
  if (!valid.ok) return valid.reason;
  const trimmed = name.trim();
  return siblingNames.includes(trimmed) ? `“${trimmed}” already exists` : null;
}
