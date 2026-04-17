/** Normalized 0-1 floats */
export interface RGBA {
  r: number;
  g: number;
  b: number;
  a: number;
}

export interface HSVA {
  h: number; // 0-360
  s: number; // 0-1
  v: number; // 0-1
  a: number; // 0-1
}

export interface HSLA {
  h: number; // 0-360
  s: number; // 0-1
  l: number; // 0-1
  a: number; // 0-1
}

/** Type guard for RGBA objects. */
export function isRGBA(val: unknown): val is RGBA {
  return typeof val === 'object' && val !== null && 'r' in val && 'g' in val && 'b' in val && 'a' in val;
}
