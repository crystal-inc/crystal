import type { Paint } from '@repo/paint';

const PAINT_TYPE_LABELS: Record<Paint['type'], string> = {
  solid: 'Solid',
  'linear-gradient': 'Linear',
  'radial-gradient': 'Radial',
  'angular-gradient': 'Angular',
  'diamond-gradient': 'Diamond',
  image: 'Image',
  program: 'Program',
};

export function paintTypeLabel(type: Paint['type']): string {
  return PAINT_TYPE_LABELS[type];
}
