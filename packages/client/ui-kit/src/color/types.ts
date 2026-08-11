import type { Paint } from '@repo/paint';

export type EditablePaintType = Exclude<Paint['type'], 'image'>;
export type SolidOpacityMode = 'paint-opacity' | 'color-alpha' | 'none';
export type ColorPickerPlacement = 'inspector-sidecar' | 'anchor';

export interface ColorPickerCapabilities {
  readonly paintTypes: readonly EditablePaintType[];
  readonly solidOpacity: SolidOpacityMode;
  readonly documentColors: boolean;
  readonly advanced: boolean;
  readonly placement: ColorPickerPlacement;
}
