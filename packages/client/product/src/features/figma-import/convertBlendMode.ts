import { BLEND_MODES, type BlendMode } from '@repo/paint';
import { readFigmaBlendMode } from '@crystal/universal-plugin/vocabulary/figma';
import type { PushWarning } from './importWarnings';

/**
 * Which Figma blend mode means which is decided ONCE, in
 * `@crystal/universal-plugin/vocabulary/figma`, and read here and by the sync SDK's
 * figma converter. Before CRY-168 both sides carried their own copy and they
 * disagreed: this file mapped `PASS_THROUGH` to `normal` silently while the SDK
 * refused it, and nobody noticed until a real document went through.
 *
 * What is left here is this side's own policy, which the table deliberately does
 * not hold: WHICH canonical readings Crystal's engine can carry, and what to do
 * with the rest. The engine's set is the 16 CSS modes plus `linear-dodge` /
 * `linear-burn`, and `@repo/paint` owns it — so this asks `@repo/paint` rather
 * than re-listing it, and a mode the table reads but the engine has no member for
 * falls back to `normal` and is REPORTED, never dropped silently.
 */
const ENGINE_BLEND_MODES = new Set<string>(BLEND_MODES);

export function convertBlendMode(mode: string | undefined, push?: PushWarning): BlendMode {
  if (!mode) return 'normal';
  const reading = readFigmaBlendMode(mode);
  if (reading !== undefined && ENGINE_BLEND_MODES.has(reading)) return reading as BlendMode;
  // Either no row accounts for the spelling (a Figma mode added after the table
  // was written) or the engine has no member for what it reads as. Fell back to
  // Normal — surface it instead of dropping silently.
  push?.('Blend mode', `Blend mode "${mode}" isn't supported and was set to Normal`);
  return 'normal';
}
