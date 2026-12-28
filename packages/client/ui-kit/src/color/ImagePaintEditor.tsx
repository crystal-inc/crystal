import { useState } from 'react';
import type { ImagePaint } from '@repo/paint';
import { Button } from '../buttons/Button';
import { Upload } from '../icons';
import { CHECKERBOARD_STYLE } from './checkerboard';

interface ImagePaintEditorProps {
  hasImage: boolean;
  imagePreviewSrc?: string;
  onPick?: () => Promise<ImagePaint | null>;
  onChange: (paint: ImagePaint) => void;
}

export function ImagePaintEditor({
  hasImage,
  imagePreviewSrc,
  onPick,
  onChange,
}: ImagePaintEditorProps) {
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handlePick = async () => {
    if (!onPick) return;

    setUploading(true);
    setError(null);
    try {
      const paint = await onPick();
      if (paint) onChange(paint);
    } catch {
      setError('Could not upload image');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div
      className='relative flex min-h-36 flex-col items-center justify-center gap-2 overflow-hidden rounded-md ring-1 ring-inset ring-[var(--panel-border)]'
      style={CHECKERBOARD_STYLE}
    >
      {imagePreviewSrc && (
        <img
          src={imagePreviewSrc}
          alt='Image fill preview'
          className='absolute inset-0 h-full w-full object-contain'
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
        {uploading ? 'Uploading…' : hasImage ? 'Replace' : 'Upload'}
      </Button>
      {error && (
        <p role='alert' className='relative z-10 text-caption text-danger'>
          {error}
        </p>
      )}
    </div>
  );
}
