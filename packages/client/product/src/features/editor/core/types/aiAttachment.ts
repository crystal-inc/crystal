export interface AiAttachmentRef {
  readonly id: string;
  readonly path: string;
  readonly name: string;
  readonly kind: 'image' | 'file';
  readonly previewUrl?: string;
}
