import type { CSSProperties } from 'react';
import bgUrl from '@/assets/img/bg.png';

/** Deterministic hue (0–359) from an id (workspace id, or any stable string). */
export function hueFor(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) % 360;
  return h;
}

/** Branded gradient photo (bg.png), hue-shifted per id for variety. */
export function previewStyle(id: string): CSSProperties {
  return {
    backgroundImage: `url(${bgUrl})`,
    backgroundSize: 'cover',
    backgroundPosition: 'center',
    filter: `hue-rotate(${hueFor(id)}deg)`,
  };
}
