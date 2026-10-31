import { EFFECT_TYPES, type EffectType } from '@repo/paint';
import {
  Brightness,
  BrightnessWindow,
  Copy,
  Square3dFromCenter,
  type IconComponent,
} from '@repo/ui-kit/icons';

export const EFFECT_PRESENTATION: Record<
  EffectType,
  {
    readonly label: string;
    readonly Icon: IconComponent;
  }
> = {
  dropShadow: { label: 'Drop shadow', Icon: Copy },
  innerShadow: { label: 'Inner shadow', Icon: Square3dFromCenter },
  blur: { label: 'Blur', Icon: Brightness },
  backgroundBlur: { label: 'Background blur', Icon: BrightnessWindow },
};

export function isEffectType(value: string): value is EffectType {
  return EFFECT_TYPES.some((type) => type === value);
}

export const EFFECT_TYPE_OPTIONS = EFFECT_TYPES.map((value) => ({
  value,
  label: EFFECT_PRESENTATION[value].label,
}));
