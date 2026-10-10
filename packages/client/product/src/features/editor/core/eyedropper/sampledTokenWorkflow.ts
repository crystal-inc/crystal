import { rgbaToHex, rgbaToHex8, type RGBA } from '@repo/paint';
import type { TokenType } from '@repo/engine/tokens';
import type { EyedropperSample } from '@repo/renderer';

/** A token dialog retains the original selection's authority, not its values. */
export interface SampledTokenRequest {
  readonly color: RGBA;
  readonly sample?: EyedropperSample;
  readonly isCurrent: () => boolean;
  readonly onCreated: (token: {
    readonly name: string;
    readonly type: TokenType;
  }) => void;
}

export async function copySampledColor(
  color: RGBA,
  sample?: EyedropperSample,
  bindingName?: string,
): Promise<void> {
  const value =
    sample?.formattedValue ??
    (color.a === 1 ? rgbaToHex(color) : rgbaToHex8(color)).toUpperCase();
  await navigator.clipboard.writeText(
    bindingName ? `${bindingName}: ${value}` : value,
  );
}
