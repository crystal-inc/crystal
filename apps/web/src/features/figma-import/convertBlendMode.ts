import type { BlendMode } from '@repo/paint';

export function convertBlendMode(mode: string | undefined): BlendMode {
  if (!mode || mode === 'PASS_THROUGH' || mode === 'NORMAL') return 'normal';
  return mode.toLowerCase().replace(/_/g, '-') as BlendMode;
}
