import type { CSSProperties } from 'react';
import bgUrl from '@/assets/img/bg.png';

function hueFor(id: string): number {
  let hash = 0;
  for (let index = 0; index < id.length; index += 1) {
    hash = (hash * 31 + id.charCodeAt(index)) % 360;
  }
  return hash;
}

/** Branded gradient photo with a stable hue-derived grayscale tone per id. */
export function previewStyle(id: string): CSSProperties {
  return {
    backgroundImage: `url(${bgUrl})`,
    backgroundSize: 'cover',
    backgroundPosition: 'center',
    filter: `hue-rotate(${hueFor(id)}deg) grayscale(1) contrast(1.12)`,
  };
}
