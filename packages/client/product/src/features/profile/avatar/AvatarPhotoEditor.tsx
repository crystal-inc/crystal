import type { ImageCrop } from '@repo/api-contracts';
import { ImageCropDialog } from '@/shared/images/ImageCropDialog';
import { useImageSource } from '@/shared/images/useImageSource';
import type { AvatarUiState } from '@/shared/images/useAvatarUploadSession';

export function AvatarPhotoEditor({
  state,
  confirm,
  cancel,
}: {
  state: Extract<AvatarUiState, { file: File }>;
  confirm(crop: ImageCrop): Promise<void>;
  cancel(): Promise<void>;
}) {
  const url = useImageSource(state.file);
  return url ? (
    <ImageCropDialog
      sourceUrl={url}
      onConfirm={(crop) => void confirm(crop)}
      onCancel={() => void cancel()}
      isSaving={!['cropping', 'error'].includes(state.stage)}
      error={state.error}
      locked={state.locked}
      canRetry={state.retryable}
    />
  ) : null;
}
