import { useRef, useState, type ChangeEvent } from 'react';
import type { ImagePaint } from '@repo/paint';
import { Button } from '../buttons/Button';
import { Upload } from '../icons';
import { CHECKERBOARD_STYLE } from './checkerboard';

interface ImagePaintEditorProps {
  hasImage: boolean;
  imagePreviewSrc?: string;
  onUpload?: (file: File) => Promise<ImagePaint>;
  onChange: (paint: ImagePaint) => void;
}

export function ImagePaintEditor({
  hasImage,
  imagePreviewSrc,
  onUpload,
  onChange,
}: ImagePaintEditorProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file || !onUpload) return;

    setUploading(true);
    setError(null);
    try {
      onChange(await onUpload(file));
    } catch {
      setError('Could not upload image');
    } finally {
      setUploading(false);
      input.value = '';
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
      <input
        ref={inputRef}
        type='file'
        accept='image/*'
        aria-label='Upload image'
        className='sr-only'
        onChange={handleFileChange}
      />
      <Button
        variant='primary'
        className='relative z-10'
        icon={<Upload aria-hidden size={16} />}
        disabled={uploading || onUpload === undefined}
        onClick={() => inputRef.current?.click()}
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
