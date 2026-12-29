import { useImage } from '../hooks/useImage';
import { Properties } from '../index';
import { PropertyInput } from '../inputs';
import { PropertySelect } from '../components/PropertySelect';
import { isMixed, valueOrFallback } from '@/features/editor/core/utils/mixed';
import type { ImageFit } from '@repo/engine/nodes';
import type { PropertyPanelSelection } from '../propertyPanelRegistry';
import { pickFilesWithFeedback } from '@/shared/pickFilesWithFeedback';
import { notifyFailure } from '@/shared/notifyFailure';
import { ImageConversionError } from '@/shared/images/convertImage';
import { stageImage } from '@/features/editor/core/images/stageImage';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { imagePickerFilter } from '@/shared/images/imageFileExtensions';

/** Fit options (matches the engine's `ImageFit` union). */
const IMAGE_FIT_OPTIONS: { value: string; label: string }[] = [
  { value: 'fill', label: 'Fill' },
  { value: 'contain', label: 'Contain' },
  { value: 'cover', label: 'Cover' },
  { value: 'crop', label: 'Crop' },
  { value: 'tile', label: 'Tile' },
];

export function ImageInputs({
  selection,
}: {
  selection: PropertyPanelSelection;
}) {
  const doc = useWorkspaceDoc();
  const {
    exists,
    src,
    fit,
    tileScale,
    setImage,
    removeImage,
    setFit,
    setTileScale,
  } = useImage(selection.targets);
  if (!exists) return null;
  // For multi-selection the "Replace image" button always shows, even when
  // the underlying srcs differ. The remove button hides when MIXED so we don't
  // wipe non-empty siblings unintentionally.
  const concreteSrc = valueOrFallback<string>(src, '');
  const concreteFit = valueOrFallback<ImageFit>(fit, 'fill');

  async function pickImage(): Promise<void> {
    const files = await pickFilesWithFeedback({
      selection: 'single',
      filters: [imagePickerFilter()],
    });
    if (!files) return;
    try {
      setImage(await stageImage(doc, await files[0].toFile()));
    } catch (error) {
      // The current image stays; a format the editor cannot take is named.
      if (error instanceof ImageConversionError)
        notifyFailure(error, 'Could not open this image.');
    }
  }

  return (
    <Properties.Section label='Image'>
      <Properties.Stack>
        <div className='flex flex-col gap-2'>
          <button
            type='button'
            onClick={() => void pickImage()}
            className='w-full text-label py-1.5 px-3 rounded-md border border-dashed border-current text-foreground-secondary hover:text-foreground hover:bg-surface-hover transition-colors cursor-pointer text-center'
          >
            {concreteSrc ? 'Replace image' : 'Upload image'}
          </button>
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
            <PropertySelect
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

      {/* TODO(image-tone-adjustments): the seven tone controls (exposure,
          contrast, saturation, temperature, tint, highlights, shadows) are
          not offered. They wrote values the canvas does not honour, so the
          panel showed seven sliders that moved a number and changed no pixel.
          That is worse than their absence: from the panel, an ineffective
          control and a broken image look the same.

          Only the WAY IN is gone. `ImageAdjustments`, `IMAGE_ADJUSTMENT_ORDER`,
          `useImage`'s `adjustment` / `setAdjustment`, the wire order and the
          engine's clamping all stand, so a document that already carries
          adjustments keeps them and round-trips them.

          TODO(image-in-the-picker): and when they come back, they should not
          come back HERE. An image is a FILL (the same fill a rectangle with a
          background image has) so it belongs in the colour picker's image
          tab, configured where it is chosen, alongside the solid and gradient
          tabs. A node whose image is a fill and a node whose image is a "node
          type" are the same thing to a designer, and today they are two
          surfaces with two vocabularies: one configures its image in the
          picker, the other in a properties section that only exists for it.
          Fit belongs in that move too, even though Fit works today: splitting
          image configuration across two places is the thing to fix, not which
          half of it currently functions. */}
    </Properties.Section>
  );
}
