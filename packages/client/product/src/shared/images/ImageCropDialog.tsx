import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';
import { useId, useRef, useState } from 'react';
import Cropper from 'react-easy-crop';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
import { Button } from '@repo/ui-kit/buttons/Button';
import { ImageCropSchema, type ImageCrop } from '@repo/api-contracts';

export function ImageCropDialog({
  sourceUrl,
  title = 'Change profile photo',
  onConfirm,
  onCancel,
  isSaving,
  error,
  locked = false,
  canRetry = true,
}: {
  sourceUrl: string;
  title?: string;
  onConfirm(crop: ImageCrop): void;
  onCancel(): void;
  isSaving: boolean;
  error: string | null;
  locked?: boolean;
  canRetry?: boolean;
}) {
  const [position, setPosition] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [ready, setReady] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);
  const currentCrop = useRef<ImageCrop | null>(null);
  const zoomId = useId();
  const editingDisabled = isSaving || locked;
  return (
    <Dialog
      open
      onClose={onCancel}
      ariaLabel={title}
      className='w-[440px] max-w-[calc(100vw-32px)] p-5'
    >
      <h2 className='mb-4 text-title font-medium text-foreground'>{title}</h2>
      <div
        inert={editingDisabled}
        className={`relative h-72 overflow-hidden rounded-lg bg-app-control ${editingDisabled ? 'pointer-events-none' : ''}`}
      >
        <Cropper
          image={sourceUrl}
          crop={position}
          onCropChange={(position) => {
            if (!editingDisabled) setPosition(position);
          }}
          zoom={zoom}
          onZoomChange={(zoom) => {
            if (!editingDisabled) setZoom(zoom);
          }}
          aspect={1}
          cropShape='round'
          showGrid={false}
          minZoom={1}
          maxZoom={3}
          onCropAreaChange={(area) => {
            if (editingDisabled) return;
            // Clamp only floating-point overshoot at the displayed image boundary.
            const x = Math.max(0, Math.min(100, area.x)),
              y = Math.max(0, Math.min(100, area.y));
            const parsed = ImageCropSchema.safeParse({
              x,
              y,
              width: Math.min(area.width, 100 - x),
              height: Math.min(area.height, 100 - y),
            });
            currentCrop.current = parsed.success ? parsed.data : null;
            setReady(parsed.success);
          }}
          onMediaLoaded={() => setImageFailed(false)}
          mediaProps={{
            onError: () => {
              setImageFailed(true);
              setReady(false);
              currentCrop.current = null;
            },
          }}
        />
      </div>
      <div className='mt-4 flex items-center gap-3'>
        <label htmlFor={zoomId} className='text-label text-foreground-muted'>
          Zoom
        </label>
        <input
          id={zoomId}
          type='range'
          min={1}
          max={3}
          step={0.01}
          value={zoom}
          disabled={editingDisabled}
          onChange={(event) => setZoom(Number(event.target.value))}
          className='min-w-0 flex-1 accent-[var(--foreground)]'
        />
      </div>
      {error || imageFailed ? (
        <InlineNotice appearance='surface' severity='error' className='mt-3'>
          {error ?? 'Could not open this photo. Choose another image.'}
        </InlineNotice>
      ) : null}
      <div className='mt-5 flex justify-end gap-2'>
        <Button type='button' onClick={onCancel}>
          Cancel
        </Button>
        <Button
          type='button'
          variant='primary'
          disabled={isSaving || !ready || imageFailed || !canRetry}
          onClick={() => {
            if (currentCrop.current) onConfirm(currentCrop.current);
          }}
        >
          {isSaving ? 'Saving…' : locked ? 'Retry save' : 'Save photo'}
        </Button>
      </div>
    </Dialog>
  );
}
