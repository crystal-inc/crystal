export type ProductAsset = '/crystal-agent.png' | '/crystal-editor.png';

export type VisualCrop = Readonly<{
  src: ProductAsset;
  position: string;
  scale: number;
}>;

export type GalleryVisual = Readonly<
  | { kind: 'product'; src: ProductAsset; position: string; span: 'lead' | 'wide' | 'portrait' }
  | { kind: 'artwork'; motif: 'mark' | 'grid' | 'type' | 'contour'; span: 'wide' | 'portrait' }
>;
