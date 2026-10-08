import type { PickedFile } from '@/platform';

export interface AiAttachmentRef {
  readonly id: string;
  readonly path?: string;
  readonly name: string;
  readonly kind: 'image' | 'file' | 'link';
  readonly previewUrl?: string;
  readonly file?: PickedFile;
  readonly url?: string;
}
