export type ProductAsset = '/crystal-agent.png' | '/crystal-editor.png';

export type VisualCrop = Readonly<{
  src: ProductAsset;
  position: string;
  scale: number;
}>;

export type WorkflowVisual = Readonly<
  | { kind: 'single'; crop: VisualCrop }
  | { kind: 'connection'; editor: VisualCrop; agent: VisualCrop }
>;

export type PlatformMotif =
  | 'type'
  | 'grid'
  | 'radial'
  | 'contour'
  | 'timeline';

export type PlatformVisual = Readonly<
  | { kind: 'product'; crop: VisualCrop }
  | { kind: 'abstract'; motif: PlatformMotif }
>;

export type ProofVisual = Readonly<
  | { kind: 'process'; states: readonly [VisualCrop, VisualCrop, VisualCrop] }
  | { kind: 'professional'; crop: VisualCrop }
  | { kind: 'community'; fragments: readonly [VisualCrop, VisualCrop] }
>;

export type GalleryVisual = Readonly<
  | { kind: 'product'; src: ProductAsset; position: string; span: 'lead' | 'wide' | 'portrait' }
  | { kind: 'artwork'; motif: 'mark' | 'grid' | 'type' | 'contour'; span: 'wide' | 'portrait' }
>;
