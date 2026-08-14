import { useRef } from 'react';
import { useImage } from '../hooks/useImage';
import { Properties } from '../index';
import { PropertyInput } from '../inputs';
import { Select } from '@repo/ui-kit/inputs/Select';
import { readFileAsDataURL } from '@repo/shared';
import { isMixed, valueOrFallback } from '@/features/editor/core/utils/mixed';
import { IMAGE_ADJUSTMENT_ORDER, type ImageAdjustments } from '@repo/paint';
import type { ImageFit } from '@repo/engine/nodes';
import type { PropertyPanelSelection } from '../propertyPanelRegistry';

/** Fit options (matches the engine's `ImageFit` union). */
const IMAGE_FIT_OPTIONS: { value: string; label: string }[] = [
  { value: 'fill', label: 'Fill' },
  { value: 'contain', label: 'Contain' },
  { value: 'cover', label: 'Cover' },
  { value: 'crop', label: 'Crop' },
  { value: 'tile', label: 'Tile' },
];

/** Designer-facing labels for the 7 tone adjustments (conventional names). */
const ADJUSTMENT_LABELS: Record<keyof ImageAdjustments, string> = {
  exposure: 'Exposure',
  contrast: 'Contrast',
  saturation: 'Saturation',
  temperature: 'Temperature',
  tint: 'Tint',
  highlights: 'Highlights',
  shadows: 'Shadows',
};

export function ImageInputs({
  selection,
}: {
  selection: PropertyPanelSelection;
}) {
  const {
    exists,
    src,
    fit,
    tileScale,
    adjustment,
    setImage,
    removeImage,
    setFit,
    setTileScale,
    setAdjustment,
  } = useImage(selection.targets);
  const inputRef = useRef<HTMLInputElement>(null);
  if (!exists) return null;
  // For multi-selection the "Replace image" button always shows — even when
  // the underlying srcs differ. The remove button hides when MIXED so we don't
  // wipe non-empty siblings unintentionally.
  const concreteSrc = valueOrFallback<string>(src, '');
  const concreteFit = valueOrFallback<ImageFit>(fit, 'fill');

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    readFileAsDataURL(file)
      .then((newSrc) => setImage(newSrc))
      .catch(() => {});
    e.target.value = '';
  }

  return (
    <Properties.Section label='Image'>
      <Properties.Stack gap='2'>
        <div className='flex flex-col gap-2'>
          <button
            type='button'
            onClick={() => inputRef.current?.click()}
            className='w-full text-label py-1.5 px-3 rounded-md border border-dashed border-current text-foreground-secondary hover:text-foreground hover:bg-surface-hover transition-colors cursor-pointer text-center'
          >
            {concreteSrc ? 'Replace image' : 'Upload image'}
          </button>
          <input
            ref={inputRef}
            type='file'
            accept='image/*'
            className='hidden'
            onChange={handleFileChange}
          />
          {concreteSrc && (
            <button
              type='button'
              onClick={removeImage}
              className='w-full text-label py-1 px-3 text-foreground-muted hover:text-foreground transition-colors cursor-pointer text-center'
            >
              Remove image
            </button>
          )}
        </div>

        <Properties.Field>
          <Properties.Row label='Fit'>
            <Select
              aria-label='Image fit'
              value={concreteFit}
              onChange={(v) => setFit(v as ImageFit)}
              options={IMAGE_FIT_OPTIONS}
            />
          </Properties.Row>
        </Properties.Field>

        {concreteFit === 'tile' && (
          <Properties.Field>
            <Properties.Row label='Tile scale'>
              <PropertyInput
                ariaLabel='Tile scale'
                value={valueOrFallback(tileScale, 1)}
                onChange={(v) => setTileScale(v > 0 ? v : 1)}
                min={0.1}
                step={0.1}
                precision={2}
                mixed={isMixed(tileScale)}
              />
            </Properties.Row>
          </Properties.Field>
        )}
      </Properties.Stack>

      {/* Tone adjustments — 7 controls, each -100..100 mapping the engine's
          -1..1 range. Applied to every fit mode. */}
      <Properties.Stack gap='1'>
        {IMAGE_ADJUSTMENT_ORDER.map((field) => {
          const val = adjustment(field);
          return (
            <Properties.Field key={field}>
              <Properties.Row label={ADJUSTMENT_LABELS[field]}>
                <PropertyInput
                  ariaLabel={ADJUSTMENT_LABELS[field]}
                  value={Math.round(valueOrFallback<number>(val, 0) * 100)}
                  onChange={(v) => setAdjustment(field, v / 100)}
                  min={-100}
                  max={100}
                  mixed={isMixed(val)}
                />
              </Properties.Row>
            </Properties.Field>
          );
        })}
      </Properties.Stack>
    </Properties.Section>
  );
}
