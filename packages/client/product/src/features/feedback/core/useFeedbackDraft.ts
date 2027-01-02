import { useRef, useState } from 'react';
import { FEEDBACK_LIMITS, type FeedbackKind } from '@repo/api-contracts';
import { generateId } from '@repo/shared';
import { useMountEffect } from '@repo/shared/react';

export interface FeedbackImage {
  readonly id: string;
  readonly file: File;
  readonly previewUrl: string;
}

export interface FeedbackDraft {
  /** Null until they say what it is about, which they may leave open. */
  readonly kind: FeedbackKind | null;
  readonly message: string;
  readonly images: readonly FeedbackImage[];
  setKind(kind: FeedbackKind): void;
  setMessage(message: string): void;
  /** Adds the pictures there is room for; false when that is not all of them. */
  addImages(files: readonly File[]): boolean;
  removeImage(id: string): void;
  clear(): void;
}

/** What is being written, kept by whoever opens the dialog so closing it loses nothing. */
export function useFeedbackDraft(): FeedbackDraft {
  const [kind, setKind] = useState<FeedbackKind | null>(null);
  const [message, setMessage] = useState('');
  const [images, setImages] = useState<readonly FeedbackImage[]>([]);
  // The previews this draft has to release, read when it goes away.
  const previews = useRef(new Set<string>());
  const release = (url: string) => {
    URL.revokeObjectURL(url);
    previews.current.delete(url);
  };
  useMountEffect(() => () => [...previews.current].forEach(release));

  return {
    kind,
    message,
    images,
    setKind,
    setMessage,
    addImages(files) {
      const added = files.slice(0, FEEDBACK_LIMITS.images - images.length);
      setImages([
        ...images,
        ...added.map((file) => {
          const previewUrl = URL.createObjectURL(file);
          previews.current.add(previewUrl);
          return { id: generateId(), file, previewUrl };
        }),
      ]);
      return added.length === files.length;
    },
    removeImage(id) {
      const removed = images.find((image) => image.id === id);
      if (removed) release(removed.previewUrl);
      setImages(images.filter((image) => image !== removed));
    },
    clear() {
      images.forEach((image) => release(image.previewUrl));
      setImages([]);
      setKind(null);
      setMessage('');
    },
  };
}
