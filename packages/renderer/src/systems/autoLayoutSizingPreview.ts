import type { SceneTarget } from '@repo/engine/scene';
import type { FlexItemSizing } from '@repo/engine/layout';

export type AutoLayoutSizingPreview = {
  readonly target: SceneTarget;
} & (
  | { readonly kind: 'bounds' }
  | ({ readonly axis: 'horizontal' | 'vertical' } & (
      | { readonly kind: 'child-sizing'; readonly value: FlexItemSizing }
      | { readonly kind: 'container-sizing'; readonly value: 'fixed' | 'hug' }
      | { readonly kind: 'bound'; readonly bound: 'min' | 'max' }
    ))
);

export interface AutoLayoutSizingPreviewPort {
  setPreview(preview: AutoLayoutSizingPreview): void;
  clearPreview(): void;
}
