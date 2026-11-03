import type { Paint, RGBA } from '@repo/paint';

export type PaintEdit =
  | { readonly kind: 'rgb'; readonly color: Pick<RGBA, 'r' | 'g' | 'b'> }
  | { readonly kind: 'paint'; readonly paint: Paint; readonly opacity: number };

/** The field owns interaction lifecycle; its domain owns source-aware writes. */
export interface PaintEditBinding {
  readonly paint: Paint;
  write(edit: PaintEdit): void;
}
