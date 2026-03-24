import { useRef } from 'react';
import { useSceneStore } from '@/features/editor/scene/stores/scene';
import { Section } from '@repo/ui-kit/layout/Section';
import { readFileAsDataURL } from '@/features/editor/shared/utils/image';
import type { SectionProps } from './NodeProperties';

export default function ImageSection({ node }: SectionProps) {
  if (node.type !== 'image') return null;

  const updateComponent = useSceneStore((s) => s.updateComponent);
  const inputRef = useRef<HTMLInputElement>(null);
  const src = node.components.image?.src;

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    readFileAsDataURL(file)
      .then((newSrc) => updateComponent(node.id, 'image', { src: newSrc }))
      .catch(() => {});
    e.target.value = '';
  }

  return (
    <Section label="Image">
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
            onClick={() => updateComponent(node.id, 'image', { src: '' })}
            className="w-full text-[11px] py-1 px-3 text-foreground-muted hover:text-foreground transition-colors cursor-pointer text-center"
          >
            Remove image
          </button>
        )}
      </div>
    </Section>
  );
}
