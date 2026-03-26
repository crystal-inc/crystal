import { useRef } from 'react';
import { useImage } from '../hooks/useImage';
import { Properties } from '../index';
import { readFileAsDataURL } from '@/features/editor/shared/utils/image';

export function ImageInputs({ nodeId }: { nodeId: string }) {
  const { exists, src, setImage, removeImage } = useImage(nodeId);
  const inputRef = useRef<HTMLInputElement>(null);
  if (!exists) return null;

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    readFileAsDataURL(file)
      .then((newSrc) => setImage(newSrc))
      .catch(() => {});
    e.target.value = '';
  }

  return (
    <Properties.Section label="Image">
      <div className="flex flex-col gap-2">
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          className="w-full text-[11px] py-1.5 px-3 rounded-md border border-dashed border-current text-foreground-secondary hover:text-foreground hover:bg-surface-hover transition-colors cursor-pointer text-center"
        >
          {src ? 'Replace image' : 'Upload image'}
        </button>
        <input
          ref={inputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={handleFileChange}
        />
        {src && (
          <button
            type="button"
            onClick={removeImage}
            className="w-full text-[11px] py-1 px-3 text-foreground-muted hover:text-foreground transition-colors cursor-pointer text-center"
          >
            Remove image
          </button>
        )}
      </div>
    </Properties.Section>
  );
}
