import { useState } from 'react';
import type { ImagePaint, ImageScaling } from '@repo/paint';
import { Button } from '../buttons/Button';
import { Upload } from '../icons';
import { CHECKERBOARD_STYLE } from './checkerboard';
import { ImageScalingControl } from './ImageScalingControl';

interface ImagePaintEditorProps {
  /** The edited image paint; `null` while there is none yet. */
  image: ImagePaint | null;
  imagePreviewSrc?: string;
  onPick?: () => Promise<ImagePaint | null>;
  onChange: (paint: ImagePaint) => void;
}

/** `paint` drawn with `scaling`; smooth is stored as absence. */
function withScaling(paint: ImagePaint, scaling: ImageScaling): ImagePaint {
  const { scaling: _previous, ...rest } = paint;
  return scaling === 'smooth' ? rest : { ...rest, scaling };
}

export function ImagePaintEditor({
  image,
  imagePreviewSrc,
  onPick,
  onChange,
}: ImagePaintEditorProps) {
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scaling = image?.scaling ?? 'smooth';

  const handlePick = async () => {
    if (!onPick) return;

    setUploading(true);
    setError(null);
    try {
      const paint = await onPick();
      // Replacing the picture keeps how it is drawn.
      if (paint) onChange(withScaling(paint, scaling));
    } catch {
      setError('Could not upload image');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className='flex flex-col gap-2'>
      <div
        className='relative flex min-h-36 flex-col items-center justify-center gap-2 overflow-hidden rounded-md ring-1 ring-inset ring-[var(--panel-border)]'
        style={CHECKERBOARD_STYLE}
      >
        {imagePreviewSrc && (
          <img
            src={imagePreviewSrc}
            alt='Image fill preview'
            className='absolute inset-0 h-full w-full object-contain'
            style={
              scaling === 'pixelated'
                ? { imageRendering: 'pixelated' }
                : undefined
            }
          />
        )}
        <Button
          variant='primary'
          className='relative z-10'
          icon={<Upload aria-hidden size={16} />}
          busy={uploading}
          disabled={onPick === undefined}
          onClick={() => void handlePick()}
        >
          {uploading ? 'Uploading…' : image ? 'Replace' : 'Upload'}
        </Button>
        {error && (
          <p role='alert' className='relative z-10 text-caption text-danger'>
            {error}
          </p>
        )}
      </div>
      {image && (
        <ImageScalingControl
          value={scaling}
          // The replacement takes the scaling chosen before its upload began.
          disabled={uploading}
          onChange={(next) => onChange(withScaling(image, next))}
        />
      )}
    </div>
  );
}
