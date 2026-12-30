import { isLinkedImageSource } from '@repo/engine/nodes';
import type { ImagePaint } from '@repo/paint';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { ColorSwatch } from '@repo/ui-kit/color';
import { Minus, Upload } from '@repo/ui-kit/icons';
import { FIELD_BUTTON_CLASS } from '@repo/ui-kit/inputs/fieldSurface';
import { cn } from '@repo/ui-kit/utils/cn';
import { useImageKeyPreviewSrc } from '@/features/editor/core/hooks/useImagePaintPreviewSrc';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { Properties } from '../index';

interface ImageSourceRowProps {
  /** The layer's image source, empty while it has none; `null` when the selected layers differ. */
  source: string | null;
  onPick: () => void;
  onRemove: () => void;
}

/**
 * The picture an image layer shows, drawn as a fill's row: the field picks
 * another picture, the gutter clears it. Differing pictures offer no clearing,
 * so none is wiped unseen.
 */
export function ImageSourceRow({
  source,
  onPick,
  onRemove,
}: ImageSourceRowProps) {
  const label = source === '' ? 'Upload image' : 'Replace image';
  return (
    <Properties.Field
      gutter={
        source ? (
          <IconButton
            icon={Minus}
            variant='compact'
            ariaLabel='Remove image'
            onClick={onRemove}
          />
        ) : undefined
      }
    >
      <button
        type='button'
        aria-label={label}
        onClick={onPick}
        className={cn(FIELD_BUTTON_CLASS, 'gap-1.5 pr-2 pl-1')}
      >
        {source === '' ? (
          <span className='flex size-[18px] shrink-0 items-center justify-center'>
            <Upload aria-hidden='true' size={14} />
          </span>
        ) : (
          <ImageSourceSwatch source={source} />
        )}
        <span className='min-w-0 flex-1 truncate'>{label}</span>
      </button>
    </Properties.Field>
  );
}

function ImageSourceSwatch({ source }: { source: string | null }) {
  const doc = useWorkspaceDoc();
  const inline = source?.startsWith('data:') ? source : undefined;
  // A linked original is not fetched for a thumbnail.
  const key =
    source === null || inline || isLinkedImageSource(source) ? null : source;
  const held = useImageKeyPreviewSrc(doc, key);
  const paint: ImagePaint = {
    type: 'image',
    imageHash: source ?? '',
    scaleMode: 'fill',
  };
  return (
    <ColorSwatch
      paint={paint}
      imagePreviewSrc={inline ?? held}
      mixed={source === null}
      size={18}
      appearance='flat'
    />
  );
}
