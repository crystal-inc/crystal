import type { Paint } from '@repo/paint';

export type EditablePaintType = Exclude<Paint['type'], 'image' | 'program'>;
export type SolidOpacityMode = 'paint-opacity' | 'color-alpha' | 'none';
export type ColorPickerPlacement = 'inspector-sidecar' | 'anchor';

export interface ColorPickerCapabilities {
  readonly paintTypes: readonly Paint['type'][];
  readonly solidOpacity: SolidOpacityMode;
  readonly documentColors: boolean;
  readonly advanced: boolean;
  readonly placement: ColorPickerPlacement;
}
